'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');

const { generateQrMatrix, renderQrSvg } = require('../src/shared/qr-svg');
const { createConnectHub, encodeWsText, parseWsFrames, isPrivateOrBlockedIp } = require('../src/server/connect-hub');
const { upgradeCastArtworkUrl } = require('../src/server/cast-manager');

function makeMaskedClientFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const mask = crypto.randomBytes(4);
  let header;
  if (payload.length < 126) {
    header = Buffer.from([0x81, 0x80 | payload.length]);
  } else {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(payload.length, 2);
  }
  const masked = Buffer.allocUnsafe(payload.length);
  for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

function httpJson(port, method, p, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: p,
      method,
      headers: Object.assign(
        payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
        headers
      )
    }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(raw || '{}') }); }
        catch (_) { resolve({ status: res.statusCode, raw }); }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('offline QR encoder produces valid ISO/IEC 18004 matrix and crisp SVG', () => {
  const url = 'http://192.168.1.79:38480/remote?pair=a1b2c3d4e5f6789012345678';
  const qr = generateQrMatrix(url);
  assert.ok(qr.version >= 3 && qr.version <= 6);
  assert.equal(qr.size, qr.version * 4 + 17);
  // Check top-left, top-right, bottom-left 7x7 finder corners are dark
  assert.equal(qr.matrix[0][0], 1);
  assert.equal(qr.matrix[3][3], 1);
  assert.equal(qr.matrix[0][qr.size - 1], 1);
  assert.equal(qr.matrix[qr.size - 1][0], 1);
  // Dark module invariant at (size - 8, 8)
  assert.equal(qr.matrix[qr.size - 8][8], 1);

  const svg = renderQrSvg(url, { pixelSize: 180 });
  assert.ok(svg.startsWith('<svg '));
  assert.ok(svg.includes('<path d="M'));
  assert.ok(svg.includes('width="180"'));
});

test('RFC 6455 WebSocket encoder and masked frame parser roundtrip short and medium messages', () => {
  const shortMsg = JSON.stringify({ type: 'CMD', action: 'toggle' });
  const mediumMsg = JSON.stringify({ type: 'LONG', text: 'x'.repeat(400) });

  const combined = Buffer.concat([makeMaskedClientFrame(shortMsg), makeMaskedClientFrame(mediumMsg)]);
  const parsed = parseWsFrames(combined);
  assert.equal(parsed.error, null);
  assert.equal(parsed.frames.length, 2);
  assert.equal(parsed.frames[0].payload.toString('utf8'), shortMsg);
  assert.equal(parsed.frames[1].payload.toString('utf8'), mediumMsg);
  assert.equal(parsed.remaining.length, 0);

  const serverFrame = encodeWsText(mediumMsg);
  const parsedSrv = parseWsFrames(serverFrame);
  assert.equal(parsedSrv.frames.length, 1);
  assert.equal(parsedSrv.frames[0].payload.toString('utf8'), mediumMsg);
});

test('NESS Connect Hub enforces pairing auth, syncs WebSocket commands, delegates Smart TV cast, and resets sessions', async () => {
  const castCalls = [];
  let castActive = false;
  const mockCastManager = {
    getStatus: () => ({
      activeCast: castActive ? { device: { id: 'tv1', name: 'Ruang Tamu TV' }, protocol: 'chromecast' } : null
    }),
    discoverDevices: async () => ({ ok: true, devices: [{ id: 'tv1', name: 'Ruang Tamu TV', protocol: 'chromecast' }] }),
    controlCast: async (payload) => {
      castCalls.push(payload);
      return { ok: true, payload };
    }
  };

  const hub = createConnectHub({
    getInternalPort: () => 38479,
    getServerToken: () => 'internal-secret',
    castManager: mockCastManager
  });

  const info = await hub.start(0);
  assert.equal(info.enabled, true);
  assert.ok(info.port > 0);
  assert.match(info.pin, /^\d{6}$/);

  try {
    // 1. Unauthenticated requests MUST be rejected with 401
    const unauthState = await httpJson(info.port, 'GET', '/connect/state');
    assert.equal(unauthState.status, 401);
    const badPin = await httpJson(info.port, 'POST', '/connect/pair', { pin: '000000' });
    assert.equal(badPin.status, 401);

    // 2. Pair via 6-digit PIN succeeds
    const paired = await httpJson(info.port, 'POST', '/connect/pair', { pin: info.pin, deviceName: 'Pixel Test' });
    assert.equal(paired.status, 200);
    assert.equal(paired.body.ok, true);
    const sessionToken = paired.body.sessionToken;
    assert.ok(sessionToken && sessionToken.length >= 32);

    // Push a track from Desktop side
    hub.updateDesktopState({
      track: { id: 'sp_1', title: 'Hati-Hati di Jalan', artist: 'Tulus', duration: 242, platform: 'spotify' },
      isPlaying: true,
      positionMs: 12000,
      durationMs: 242000,
      volume: 0.75
    });

    // Attach fake Desktop SSE listener to verify remote commands reach Desktop
    const desktopCommands = [];
    const fakeRes = {
      writeHead: () => {},
      write: (chunk) => {
        const line = String(chunk || '').replace(/^data:\s*/, '').trim();
        if (line) {
          try { desktopCommands.push(JSON.parse(line)); } catch (_) {}
        }
      }
    };
    const fakeReq = { on: () => {} };
    hub.attachDesktopEventStream(fakeReq, fakeRes);

    // 3. Connect real raw TCP WebSocket client using RFC 6455 Section 1.3 test vector key
    const rfcTestKey = 'dGhlIHNhbXBsZSBub25jZQ==';
    const rfcExpectedAccept = 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=';
    const wsMessages = [];
    const sock = await new Promise((resolve, reject) => {
      const s = net.connect(info.port, '127.0.0.1', () => {
        s.write(
          `GET /ws/connect?token=${sessionToken} HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${info.port}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${rfcTestKey}\r\n` +
          `Sec-WebSocket-Version: 13\r\n\r\n`
        );
      });
      let handshakeDone = false;
      let buf = Buffer.alloc(0);
      s.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        if (!handshakeDone) {
          const sep = buf.indexOf('\r\n\r\n');
          if (sep === -1) return;
          const hdr = buf.slice(0, sep).toString('utf8');
          if (!hdr.includes('101 Switching Protocols')) return reject(new Error('WS upgrade failed: ' + hdr));
          if (!hdr.includes(`Sec-WebSocket-Accept: ${rfcExpectedAccept}`)) {
            return reject(new Error('Invalid RFC 6455 Sec-WebSocket-Accept: ' + hdr));
          }
          handshakeDone = true;
          buf = buf.slice(sep + 4);
          resolve(s);
        }
        if (buf.length > 0) {
          const res = parseWsFrames(buf);
          buf = res.remaining;
          for (const f of res.frames) {
            if (f.opcode === 0x1) wsMessages.push(JSON.parse(f.payload.toString('utf8')));
          }
        }
      });
      s.on('error', reject);
    });

    // Wait briefly for initial STATE_SNAPSHOT
    await new Promise((r) => setTimeout(r, 60));
    assert.ok(wsMessages.some((m) => m.type === 'STATE_SNAPSHOT' && m.payload.track.title === 'Hati-Hati di Jalan'));

    // Send SEEK command over WebSocket from mobile -> must reach Desktop SSE
    sock.write(makeMaskedClientFrame(JSON.stringify({ type: 'CMD', reqId: 'r1', payload: { action: 'seek', positionSec: 42 } })));
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(wsMessages.some((m) => m.type === 'CMD_ACK' && m.reqId === 'r1' && m.payload.ok === true));
    assert.ok(desktopCommands.some((c) => c.type === 'remoteCommand' && c.action === 'seek' && c.payload.positionSec === 42));

    // 4. Smart TV Cast delegation: when castActive = true, pause/seek/volume route to castManager.controlCast with exact value contract
    castActive = true;
    const castCmd = await httpJson(info.port, 'POST', '/connect/command', { action: 'pause' }, { 'x-ness-connect-token': sessionToken });
    assert.equal(castCmd.status, 200);
    assert.equal(castCmd.body.ok, true);
    assert.equal(castCalls.length, 1);
    assert.equal(castCalls[0].action, 'pause');

    const castSeek = await httpJson(info.port, 'POST', '/connect/command', { action: 'seek', positionSec: 45 }, { 'x-ness-connect-token': sessionToken });
    assert.equal(castSeek.status, 200);
    assert.equal(castSeek.body.ok, true);
    assert.equal(castCalls[1].action, 'seek');
    assert.equal(castCalls[1].value, 45);

    const castVol = await httpJson(info.port, 'POST', '/connect/command', { action: 'volume', value: 0.6 }, { 'x-ness-connect-token': sessionToken });
    assert.equal(castVol.status, 200);
    assert.equal(castVol.body.ok, true);
    assert.equal(castCalls[2].action, 'volume');
    assert.equal(castCalls[2].value, 0.6);

    // 5. /connect/art blocks SSRF against IPv4/IPv6 loopback & cloud metadata with 403
    for (const badUrl of [
      'http://127.0.0.1:38479/api/health',
      'http://[::1]:38479/api/health',
      'http://169.254.169.254/latest/meta-data/'
    ]) {
      const ssrf = await httpJson(info.port, 'GET', `/connect/art?token=${encodeURIComponent(sessionToken)}&url=${encodeURIComponent(badUrl)}`);
      assert.equal(ssrf.status, 403, `Expected 403 for SSRF target ${badUrl}`);
    }

    // 6. Unmasked client WebSocket frame MUST be rejected (RFC 6455 close 1002) and NOT executed
    const unmaskedCmdCountBefore = desktopCommands.length;
    await new Promise((resolve, reject) => {
      const s2 = net.connect(info.port, '127.0.0.1', () => {
        s2.write(
          `GET /ws/connect?token=${sessionToken} HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${info.port}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${rfcTestKey}\r\n` +
          `Sec-WebSocket-Version: 13\r\n\r\n`
        );
      });
      let upgraded = false;
      let buf2 = Buffer.alloc(0);
      let sawClose1002 = false;
      const timer = setTimeout(() => { s2.destroy(); reject(new Error('Unmasked WS frame did not close')); }, 2500);
      s2.on('data', (chunk) => {
        buf2 = Buffer.concat([buf2, chunk]);
        if (!upgraded) {
          const sep = buf2.indexOf('\r\n\r\n');
          if (sep === -1) return;
          upgraded = true;
          buf2 = buf2.slice(sep + 4);
          // Send unmasked server-style text frame from client -> violates RFC 6455
          s2.write(encodeWsText(JSON.stringify({ type: 'CMD', reqId: 'bad', payload: { action: 'next' } })));
        }
        if (buf2.length > 0) {
          const parsed = parseWsFrames(buf2);
          buf2 = parsed.remaining;
          for (const f of parsed.frames) {
            if (f.opcode === 0x8 && f.payload.length >= 2 && f.payload.readUInt16BE(0) === 1002) {
              sawClose1002 = true;
            }
          }
        }
      });
      s2.on('close', () => {
        clearTimeout(timer);
        assert.equal(sawClose1002, true, 'Expected RFC 6455 close code 1002 on unmasked client frame');
        resolve();
      });
      s2.on('error', (err) => { clearTimeout(timer); reject(err); });
    });
    const executedUnmaskedNext = desktopCommands.slice(unmaskedCmdCountBefore).some((c) => c.type === 'remoteCommand' && c.action === 'next');
    assert.equal(executedUnmaskedNext, false, 'Unmasked WS command must not reach Desktop');

    // 7. POST /connect/unpair revokes individual session cleanly
    const paired2 = await httpJson(info.port, 'POST', '/connect/pair', { pin: info.pin, deviceName: 'Temp Phone' });
    assert.equal(paired2.status, 200);
    const tempToken = paired2.body.sessionToken;
    const unpairRes = await httpJson(info.port, 'POST', '/connect/unpair', null, { 'x-ness-connect-token': tempToken });
    assert.equal(unpairRes.status, 200);
    assert.equal(unpairRes.body.ok, true);
    const afterUnpair = await httpJson(info.port, 'GET', '/connect/state', null, { 'x-ness-connect-token': tempToken });
    assert.equal(afterUnpair.status, 401);
    // Original sessionToken must still be valid before resetPairing()
    const stillValid = await httpJson(info.port, 'GET', '/connect/state', null, { 'x-ness-connect-token': sessionToken });
    assert.equal(stillValid.status, 200);

    // 8. resetPairing() invalidates remaining sessionToken and rotates PIN
    const afterReset = hub.resetPairing();
    assert.notEqual(afterReset.pairToken, info.pairToken);
    const revokedRes = await httpJson(info.port, 'GET', '/connect/state', null, { 'x-ness-connect-token': sessionToken });
    assert.equal(revokedRes.status, 401);
    sock.destroy();
  } finally {
    await hub.stop();
  }
});

test('isPrivateOrBlockedIp blocks IPv4 private, loopback, CGNAT, and IPv6 loopback/ULA/link-local/mapped-v4', () => {
  const blocked = [
    '127.0.0.1', '10.0.0.1', '172.16.5.1', '172.31.255.254', '192.168.1.79',
    '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.251',
    '::1', '[::1]', '::', '::ffff:127.0.0.1', '::ffff:192.168.1.1', '::ffff:7f00:1',
    'fe80::1', 'fc00::1', 'fd12:3456:789a::1', 'ff02::1', ''
  ];
  for (const ip of blocked) {
    assert.equal(isPrivateOrBlockedIp(ip), true, `Expected ${ip} to be blocked`);
  }
  const allowed = ['8.8.8.8', '1.1.1.1', '142.250.190.78', '2606:4700:4700::1111'];
  for (const ip of allowed) {
    assert.equal(isPrivateOrBlockedIp(ip), false, `Expected ${ip} to be allowed`);
  }
});

test('NESS Connect v1.2 exclusive single-output switcher, LAN playlists API, /tv display, and Cast Hi-Res artwork', async () => {
  assert.match(upgradeCastArtworkUrl('https://lh3.googleusercontent.com/abc=w120-h120-l90-rj'), /=w1000-h1000/);
  assert.match(upgradeCastArtworkUrl('https://i.ytimg.com/vi/xyz12345678/hqdefault.jpg'), /sddefault\.jpg$/);
  assert.match(upgradeCastArtworkUrl('https://i1.sndcdn.com/artworks-1-large.jpg'), /-t500x500\.jpg$/);

  let castActive = true;
  let stopCount = 0;
  const mockCastManager = {
    getStatus: () => ({
      activeCast: castActive ? { device: { id: 'tv1', name: 'TV Ruang Tamu' }, protocol: 'chromecast' } : null
    }),
    controlCast: async ({ action }) => {
      if (action === 'stop') { castActive = false; stopCount += 1; }
      return { ok: true };
    },
    setStatusListener: () => {}
  };

  const hub = createConnectHub({
    getInternalPort: () => 38479,
    getServerToken: () => 'tok-test',
    castManager: mockCastManager
  });

  const info = await hub.start(0);
  try {
    assert.ok(info.tvUrl && info.tvUrl.endsWith('/tv'));
    const tvHtmlRes = await httpJson(info.port, 'GET', '/tv');
    assert.equal(tvHtmlRes.status, 200);
    assert.ok(String(tvHtmlRes.raw || '').includes('NESS TV Display'));

    const paired = await httpJson(info.port, 'POST', '/connect/pair', { pin: info.pin, deviceName: 'Pixel 8' });
    assert.equal(paired.status, 200);
    const tok = paired.body.sessionToken;
    const clientId = paired.body.clientId;

    // Push playlists + streamUrl from Desktop
    hub.updateDesktopState({
      streamUrl: 'http://127.0.0.1:38479/api/local-track?id=abc',
      playlists: [
        {
          id: 'pl_intermood',
          name: 'InterMood',
          tracks: [
            { id: 't1', title: 'Hati-Hati di Jalan', artist: 'Tulus', duration: 242, platform: 'ytmusic' },
            { id: 't2', title: 'Yellow', artist: 'Coldplay', duration: 267, platform: 'spotify' }
          ]
        }
      ]
    });

    // 1. LAN playlists list & detail work cleanly
    const plsRes = await httpJson(info.port, 'GET', '/connect/playlists', null, { 'x-ness-connect-token': tok });
    assert.equal(plsRes.status, 200);
    assert.equal(plsRes.body.playlists.length, 1);
    assert.equal(plsRes.body.playlists[0].name, 'InterMood');
    assert.equal(plsRes.body.playlists[0].trackCount, 2);

    const detailRes = await httpJson(info.port, 'GET', '/connect/playlists/pl_intermood', null, { 'x-ness-connect-token': tok });
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.playlist.tracks.length, 2);
    assert.equal(detailRes.body.playlist.tracks[1].title, 'Yellow');

    // 2. Exclusive Single-Output: switching to 'phone' stops Smart TV Cast & assigns audioOwnerClientId
    const desktopEvts = [];
    hub.attachDesktopEventStream({ on: () => {} }, {
      writeHead: () => {},
      write: (c) => {
        const s = String(c || '').replace(/^data:\s*/, '').trim();
        if (s) { try { desktopEvts.push(JSON.parse(s)); } catch (_) {} }
      }
    });

    const toPhone = await httpJson(info.port, 'POST', '/connect/command', { action: 'setOutputTarget', target: 'phone' }, { 'x-ness-connect-token': tok });
    assert.equal(toPhone.status, 200);
    assert.equal(toPhone.body.activeTarget, 'phone');
    assert.equal(stopCount, 1, 'Switching to phone must stop active Smart TV Cast');
    const stPhone = await httpJson(info.port, 'GET', '/connect/state', null, { 'x-ness-connect-token': tok });
    assert.equal(stPhone.body.selfClientId, clientId);
    assert.equal(stPhone.body.state.activeTarget, 'phone');
    assert.equal(stPhone.body.state.audioOwnerClientId, clientId);
    assert.ok(desktopEvts.some((e) => e.type === 'outputTargetChanged' && e.target === 'phone' && e.clientId === clientId));

    // 3. Switching back to 'desktop' releases phone audio cleanly
    const toPc = await httpJson(info.port, 'POST', '/connect/command', { action: 'setOutputTarget', target: 'desktop' }, { 'x-ness-connect-token': tok });
    assert.equal(toPc.status, 200);
    assert.equal(toPc.body.activeTarget, 'desktop');
    const stPc = await httpJson(info.port, 'GET', '/connect/state', null, { 'x-ness-connect-token': tok });
    assert.equal(stPc.body.state.activeTarget, 'desktop');
    assert.equal(stPc.body.state.audioOwnerClientId, null);
    assert.ok(desktopEvts.some((e) => e.type === 'outputTargetChanged' && e.target === 'desktop'));
  } finally {
    await hub.stop();
  }
});
