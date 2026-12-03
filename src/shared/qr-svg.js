'use strict';

/**
 * Pure-JS Offline ISO/IEC 18004 QR Code SVG Generator (Versions 1–10, EC Level M, Byte Mode).
 * Zero dependencies, zero external network calls (never leaks LAN IP / pairing token).
 */
(function initQrSvg(root) {
  // GF(256) log/exp tables with primitive polynomial 0x11d
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  }

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], EXP[i]);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const buf = new Uint8Array(data.length + ecLen);
    buf.set(data);
    for (let i = 0; i < data.length; i++) {
      const factor = buf[i];
      if (factor !== 0) {
        for (let j = 0; j < gen.length; j++) {
          buf[i + j] ^= gfMul(gen[j], factor);
        }
      }
    }
    return buf.slice(data.length);
  }

  // Versions 1..10, Error Correction Level M:
  // [totalCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, alignCoords]
  const VERSION_M = [
    null,
    [26, 10, 1, 16, 0, 0, []],
    [44, 16, 1, 28, 0, 0, [6, 18]],
    [70, 26, 1, 44, 0, 0, [6, 22]],
    [100, 18, 2, 32, 0, 0, [6, 26]],
    [134, 24, 2, 43, 0, 0, [6, 30]],
    [172, 16, 4, 27, 0, 0, [6, 34]],
    [196, 18, 4, 31, 0, 0, [6, 22, 38]],
    [242, 22, 2, 38, 2, 39, [6, 24, 42]],
    [292, 22, 3, 36, 2, 37, [6, 26, 46]],
    [346, 26, 4, 43, 1, 44, [6, 28, 50]]
  ];

  function toUtf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(String(str || '')));
    }
    if (typeof Buffer !== 'undefined') {
      return Array.from(Buffer.from(String(str || ''), 'utf8'));
    }
    const out = [];
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xff);
    return out;
  }

  function pickVersion(byteLen) {
    for (let v = 1; v <= 10; v++) {
      const cfg = VERSION_M[v];
      const dataCap = cfg[2] * cfg[3] + cfg[4] * cfg[5];
      const countBits = v <= 9 ? 8 : 16;
      const totalBits = 4 + countBits + byteLen * 8;
      if (Math.ceil(totalBits / 8) <= dataCap) return v;
    }
    throw new Error(`QR payload too long (${byteLen} bytes, max supported is 213 bytes)`);
  }

  function buildCodewords(bytes, version) {
    const cfg = VERSION_M[version];
    const ecPerBlock = cfg[1];
    const g1Blocks = cfg[2];
    const g1Data = cfg[3];
    const g2Blocks = cfg[4];
    const g2Data = cfg[5];
    const totalData = g1Blocks * g1Data + g2Blocks * g2Data;

    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    // Byte mode indicator 0100
    pushBits(0b0100, 4);
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);

    // Terminator up to 4 zero bits
    const maxBits = totalData * 8;
    const term = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataBytes = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      dataBytes.push(byte);
    }

    const pad = [0xec, 0x11];
    let pIdx = 0;
    while (dataBytes.length < totalData) {
      dataBytes.push(pad[pIdx++ & 1]);
    }

    // Split into RS blocks & interleave
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let b = 0; b < g1Blocks; b++) {
      const blk = dataBytes.slice(offset, offset + g1Data);
      offset += g1Data;
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecPerBlock));
    }
    for (let b = 0; b < g2Blocks; b++) {
      const blk = dataBytes.slice(offset, offset + g2Data);
      offset += g2Data;
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecPerBlock));
    }

    const out = [];
    const maxDataLen = Math.max(g1Data, g2Data);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of dataBlocks) {
        if (i < blk.length) out.push(blk[i]);
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (const blk of ecBlocks) {
        out.push(blk[i]);
      }
    }
    return out;
  }

  function formatInfoBits(mask) {
    // EC Level M = 00
    const data = (0b00 << 3) | (mask & 7);
    let rem = data << 10;
    for (let i = 4; i >= 0; i--) {
      if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function versionInfoBits(version) {
    let rem = version << 12;
    for (let i = 5; i >= 0; i--) {
      if (rem & (1 << (i + 12))) rem ^= 0x1f25 << i;
    }
    return (version << 12) | rem;
  }

  function maskBit(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function createBaseMatrix(version) {
    const size = version * 4 + 17;
    const mat = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    const setFunc = (r, c, dark) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      mat[r][c] = dark ? 1 : 0;
      isFunc[r][c] = 1;
    };

    // Finder patterns + separators
    const drawFinder = (top, left) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = top + dr;
          const c = left + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const dark = inOuter && (
            dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
          );
          setFunc(r, c, dark);
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns
    const coords = VERSION_M[version][6];
    for (const r0 of coords) {
      for (const c0 of coords) {
        if ((r0 <= 8 && c0 <= 8) || (r0 <= 8 && c0 >= size - 9) || (r0 >= size - 9 && c0 <= 8)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setFunc(r0 + dr, c0 + dc, dark);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0);
      if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0);
    }

    // Reserve format info areas first, then set fixed dark module at (size - 8, 8)
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        if (!isFunc[8][i]) setFunc(8, i, false);
        if (!isFunc[i][8]) setFunc(i, 8, false);
      }
    }
    for (let i = size - 8; i < size; i++) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
    setFunc(size - 8, 8, true);

    // Version info for Version >= 7
    if (version >= 7) {
      const vBits = versionInfoBits(version);
      for (let i = 0; i < 18; i++) {
        const bit = ((vBits >>> i) & 1) === 1;
        const a = Math.floor(i / 3);
        const b = size - 11 + (i % 3);
        setFunc(a, b, bit);
        setFunc(b, a, bit);
      }
    }

    return { size, mat, isFunc };
  }

  function applyFormat(mat, size, mask) {
    const bits = formatInfoBits(mask);
    // ISO/IEC 18004 Fig. 25: bit 14 (MSB) .. bit 0 (LSB)
    // Copy 1: top-left around finder (row 8 cols 0..5,7,8 then col 8 rows 7,5..0)
    const tlCoords = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    for (let idx = 0; idx < 15; idx++) {
      const bit = (bits >>> (14 - idx)) & 1;
      const [r, c] = tlCoords[idx];
      mat[r][c] = bit;
    }

    // Copy 2: bottom-left vertical (bits 14..8 at rows size-1..size-7, col 8)
    for (let i = 0; i < 7; i++) {
      mat[size - 1 - i][8] = (bits >>> (14 - i)) & 1;
    }
    // Fixed dark module
    mat[size - 8][8] = 1;
    // Top-right horizontal (bits 7..0 at row 8, cols size-8..size-1)
    for (let i = 0; i < 8; i++) {
      mat[8][size - 8 + i] = (bits >>> (7 - i)) & 1;
    }
  }

  function placeDataAndMask(base, codewords, mask) {
    const { size, isFunc } = base;
    const mat = base.mat.map((row) => new Uint8Array(row));
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let upward = true;

    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < size; step++) {
        const r = upward ? (size - 1 - step) : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = right - dx;
          if (isFunc[r][c]) continue;
          let dark = 0;
          if (bitIdx < totalBits) {
            dark = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          if (maskBit(mask, r, c)) dark ^= 1;
          mat[r][c] = dark;
        }
      }
      upward = !upward;
    }

    applyFormat(mat, size, mask);
    return mat;
  }

  function penaltyScore(mat, size) {
    let score = 0;
    // Rule 1: runs of >= 5 in rows & cols
    for (let r = 0; r < size; r++) {
      let runVal = mat[r][0], runLen = 1;
      for (let c = 1; c < size; c++) {
        if (mat[r][c] === runVal) runLen++;
        else { if (runLen >= 5) score += 3 + (runLen - 5); runVal = mat[r][c]; runLen = 1; }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
    }
    for (let c = 0; c < size; c++) {
      let runVal = mat[0][c], runLen = 1;
      for (let r = 1; r < size; r++) {
        if (mat[r][c] === runVal) runLen++;
        else { if (runLen >= 5) score += 3 + (runLen - 5); runVal = mat[r][c]; runLen = 1; }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
    }
    // Rule 2: 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = mat[r][c];
        if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) score += 3;
      }
    }
    // Rule 4: dark ratio balance
    let dark = 0;
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) dark += mat[r][c];
    const pct = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function generateQrMatrix(text) {
    const bytes = toUtf8Bytes(text);
    const version = pickVersion(bytes.length);
    const codewords = buildCodewords(bytes, version);
    const base = createBaseMatrix(version);

    let bestMat = null;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      const candidate = placeDataAndMask(base, codewords, m);
      const s = penaltyScore(candidate, base.size);
      if (s < bestScore) {
        bestScore = s;
        bestMat = candidate;
      }
    }
    return { version, size: base.size, matrix: bestMat };
  }

  function renderQrSvg(text, opts = {}) {
    const { size, matrix } = generateQrMatrix(text);
    const margin = Number.isFinite(opts.margin) ? opts.margin : 3;
    const darkColor = opts.darkColor || '#111115';
    const lightColor = opts.lightColor || '#ffffff';
    const viewSize = size + margin * 2;
    let pathD = '';
    for (let r = 0; r < size; r++) {
      let c = 0;
      while (c < size) {
        if (!matrix[r][c]) { c++; continue; }
        let run = 1;
        while (c + run < size && matrix[r][c + run]) run++;
        pathD += `M${c + margin},${r + margin}h${run}v1h-${run}z`;
        c += run;
      }
    }
    const px = Number(opts.pixelSize) || 180;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" width="${px}" height="${px}" shape-rendering="crispEdges" role="img" aria-label="QR Code NESS Connect"><rect width="${viewSize}" height="${viewSize}" fill="${lightColor}" rx="2"/><path d="${pathD}" fill="${darkColor}"/></svg>`;
  }

  const api = { generateQrMatrix, renderQrSvg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NessQrSvg = api;
})(typeof window !== 'undefined' ? window : globalThis);
