'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  toCanonicalTrack,
  sanitizeRemoteQueue,
  serializeRemoteLyrics
} = require('../src/shared/canonical-track');

test('toCanonicalTrack strips ephemeral audio fields and preserves resolvedSource pin', () => {
  const raw = {
    id: 'CoH2Qhu2YoQ',
    _origId: 'sp_3f5vttdTVIkfBwhv9tbnd2',
    _origPlatform: 'spotify',
    title: 'Vacation',
    artist: 'Damon Empero',
    duration: 220.4,
    thumbnail: 'https://i.scdn.co/image/abc',
    streamUrl: 'https://rr1---sn-ip-locked.googlevideo.com/videoplayback?expire=123',
    _sourceMeta: {
      platform: 'soundcloud',
      id: '286898155',
      title: 'Vacation SC',
      userSelected: true
    }
  };
  const c = toCanonicalTrack(raw);
  assert.equal(c.canonicalId, 'sp_3f5vttdTVIkfBwhv9tbnd2');
  assert.equal(c.platform, 'spotify');
  assert.equal(c.duration, 220);
  assert.equal('streamUrl' in c, false, 'ephemeral googlevideo streamUrl must never leak into canonical track');
  assert.deepEqual(c.resolvedSource, {
    platform: 'soundcloud',
    id: '286898155',
    title: 'Vacation SC',
    userSelected: true
  });
});

test('sanitizeRemoteQueue windows around active index with original queueIndex preserved', () => {
  const q = Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, title: `Song ${i}`, artist: 'Artist' }));
  const out = sanitizeRemoteQueue(q, 20, 10);
  assert.equal(out.length, 10);
  assert.equal(out[0].queueIndex, 17);
  assert.equal(out[3].queueIndex, 20);
  assert.equal(out[3].title, 'Song 20');
});

test('serializeRemoteLyrics trims fields cleanly and caps line count', () => {
  const lines = [
    { time: 12.3456, endTime: 15.1, text: 'Halo dunia', synced: true, isInstrumental: false },
    { time: 15.2, endTime: 22.0, text: '', synced: true, isInstrumental: true, kind: 'interlude' }
  ];
  const out = serializeRemoteLyrics(lines, 10);
  assert.equal(out.length, 2);
  assert.equal(out[0].time, 12.346);
  assert.equal(out[1].isInstrumental, true);
  assert.equal(out[1].kind, 'interlude');
});
