'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const aligner = require('../src/server/lyrics-aligner');
const logic = require('../src/shared/bento-logic');

function makeSyntheticPcm({ durationSec = 100, intervals = [], shiftSec = 0, scale = 1.0, mono = false }) {
  const sr = 8000;
  const totalSamples = Math.floor(durationSec * sr);
  const buf = Buffer.alloc(totalSamples * 8); // 4 ch * 2 bytes (mid, side, bass, full)

  // Precompute active vocal mask at 10Hz
  const frames = Math.floor(durationSec * 10);
  const active = new Uint8Array(frames);
  for (const [s, e] of intervals) {
    const aStart = s / scale + shiftSec;
    const aEnd = e / scale + shiftSec;
    const f0 = Math.max(0, Math.floor(aStart * 10));
    const f1 = Math.min(frames, Math.ceil(aEnd * 10));
    for (let f = f0; f < f1; f++) active[f] = 1;
  }

  for (let i = 0; i < totalSamples; i++) {
    const f = Math.min(frames - 1, Math.floor(i / 800));
    const isVocal = active[f] === 1;
    const t = i / sr;
    const wave = Math.sin(2 * Math.PI * 440 * t);
    const bassWave = Math.sin(2 * Math.PI * 90 * t);

    // During instrumental: strong stereo side + bass, weak center mid
    // During vocal: strong center mid (0.45), moderate side (0.12)
    const midVal = isVocal ? 0.45 * wave : 0.08 * wave;
    const sideVal = mono ? 0 : (isVocal ? 0.12 * wave : 0.22 * wave);
    const bassVal = 0.25 * bassWave;
    const fullVal = Math.max(-0.95, Math.min(0.95, midVal + bassVal * 0.5));

    const off = i * 8;
    buf.writeInt16LE(Math.round(midVal * 32767), off);
    buf.writeInt16LE(Math.round(sideVal * 32767), off + 2);
    buf.writeInt16LE(Math.round(bassVal * 32767), off + 4);
    buf.writeInt16LE(Math.round(fullVal * 32767), off + 6);
  }
  return buf;
}

test('parseTtmlLyrics parses Apple Music word-level TTML with exact begin/end and preserves gaps in LRC', () => {
  const xml = `
    <tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="Word">
      <body>
        <div>
          <p begin="00:12.400" end="00:16.200">
            <span begin="00:12.400" end="00:13.200">I&apos;m </span>
            <span begin="00:13.200" end="00:16.200">going back</span>
          </p>
          <p begin="00:36.800" end="00:40.500">
            <span begin="00:36.800" end="00:40.500">After twenty second solo</span>
          </p>
        </div>
      </body>
    </tt>
  `;
  const parsed = aligner.parseTtmlLyrics(xml);
  assert.ok(parsed);
  assert.equal(parsed.timingMode, 'word');
  assert.equal(parsed.hasWordSync, true);
  assert.equal(parsed.lines.length, 2);
  assert.equal(parsed.lines[0].time, 12.4);
  assert.equal(parsed.lines[0].endTime, 16.2);
  assert.equal(parsed.lines[0].text, "I'm going back");
  assert.equal(parsed.lines[0].words.length, 2);
  // Serialized LRC must include empty closing tag [00:16.20] before the 20.6s solo!
  assert.match(parsed.lrc, /\[00:16\.20\]\n\[00:36\.80\]After twenty second solo/);
});

test('parseLrcLyrics applies [offset:±ms] and preserves empty-tag endTimes for instrumental breaks', () => {
  const lrc = [
    '[offset:+1000]',
    '[00:15.00] First sung line',
    '[00:19.00]',
    '[00:38.00] After nineteen second solo',
    '[00:42.00] ♪'
  ].join('\n');
  const parsed = logic.parseLrcLyrics(lrc, 90);
  assert.equal(parsed.length, 2);
  // +1000ms offset makes lyrics appear 1.0s earlier -> 15.00 - 1.00 = 14.00s
  assert.equal(parsed[0].time, 14.0);
  assert.equal(parsed[0].endTime, 18.0);
  assert.equal(parsed[0].hasExplicitEnd, true);
  assert.equal(parsed[1].time, 37.0);
  assert.equal(parsed[1].endTime, 41.0);

  const timeline = logic.buildLyricsTimeline(parsed, { trackDuration: 90 });
  // Expect: Intro (0-14), Vocal 1 (14-18), Interlude (18-37), Vocal 2 (37-41), Outro (41-90)
  assert.equal(timeline.length, 5);
  assert.equal(timeline[0].kind, 'intro');
  assert.equal(timeline[0].isInstrumental, true);
  assert.equal(timeline[1].kind, 'vocal');
  assert.equal(timeline[2].kind, 'interlude');
  assert.equal(timeline[2].time, 18.0);
  assert.equal(timeline[2].endTime, 37.0);
  assert.equal(timeline[3].kind, 'vocal');
  assert.equal(timeline[4].kind, 'outro');

  // Active timeline lookup cleanly switches between intro -> vocal -> interlude -> vocal -> outro!
  assert.equal(timeline[logic.findActiveTimelineIndex(timeline, 5.0)].kind, 'intro');
  assert.equal(timeline[logic.findActiveTimelineIndex(timeline, 15.5)].kind, 'vocal');
  assert.equal(timeline[logic.findActiveTimelineIndex(timeline, 25.0)].kind, 'interlude');
  assert.equal(timeline[logic.findActiveTimelineIndex(timeline, 39.0)].kind, 'vocal');
  assert.equal(timeline[logic.findActiveTimelineIndex(timeline, 60.0)].kind, 'outro');
});

test('refineTimelineWithVocalBins detects mid-song instrumental break on plain LRC without end tags', () => {
  // LRC without explicit end tags, with a 20s gap between line 0 (10s) and line 1 (30s)
  const raw = logic.buildLyricsTimeline('[00:10.00] Short line\n[00:30.00] Next verse\n[00:34.00] Keep singing', { trackDuration: 60 });
  // Simulate 2Hz vocalBins: singing at 10-13s (bins 20..26), instrumental 13-30s (bins 26..60), singing 30-38s
  const bins = new Array(120).fill(10);
  for (let b = 20; b < 26; b++) bins[b] = 85;
  for (let b = 60; b < 78; b++) bins[b] = 85;

  const refined = logic.refineTimelineWithVocalBins(raw, bins, { trackDuration: 60 });
  const interlude = refined.find((item) => item.kind === 'interlude');
  assert.ok(interlude, 'Expected an acoustically detected interlude');
  assert.ok(interlude.time >= 12.5 && interlude.time <= 14.5, `Interlude start ${interlude.time}s should snap near 13s vocal end`);
  assert.equal(interlude.endTime, 30.0);
});

test('DSP acoustic aligner recovers +14s MV intro, -3.5s trimmed intro, 0s synced track, and slowed tempo', () => {
  const vocalIntervals = [
    [5, 9], [10, 15], [16, 20],
    // 14s instrumental break!
    [34, 39], [40, 46], [47, 52],
    // 10s instrumental break!
    [62, 68], [69, 75]
  ];
  const lines = vocalIntervals.map(([s, e], i) => ({
    time: s, endTime: e, text: `Sample vocal phrase number ${i + 1}`, synced: true
  }));

  // Case 1: Already synced (0s shift) -> MUST NOT trigger false shift!
  const pcmSynced = makeSyntheticPcm({ durationSec: 95, intervals: vocalIntervals, shiftSec: 0 });
  const profSynced = aligner.computeVocalProfileFromPcm(pcmSynced);
  const resSynced = aligner.alignLyricsToVocalProfile(profSynced, lines);
  assert.equal(resSynced.ok, true);
  assert.equal(resSynced.autoApplied, false);
  assert.equal(resSynced.autoOffsetSec, 0);

  // Case 2: Music Video with +14.0s cinematic intro -> autoOffsetSec should be -14.0s!
  const pcmMv = makeSyntheticPcm({ durationSec: 110, intervals: vocalIntervals, shiftSec: 14.0 });
  const profMv = aligner.computeVocalProfileFromPcm(pcmMv);
  const resMv = aligner.alignLyricsToVocalProfile(profMv, lines);
  assert.equal(resMv.ok, true);
  assert.equal(resMv.autoApplied, true);
  assert.ok(Math.abs(resMv.autoOffsetSec - (-14.0)) <= 0.3, `Expected ~-14.0s, got ${resMv.autoOffsetSec}s`);

  // Case 3: Trimmed audio (-3.5s faster) on MONO audio -> autoOffsetSec should be +3.5s!
  const pcmTrim = makeSyntheticPcm({ durationSec: 95, intervals: vocalIntervals, shiftSec: -3.5, mono: true });
  const profTrim = aligner.computeVocalProfileFromPcm(pcmTrim);
  assert.equal(profTrim.isMono, true);
  const resTrim = aligner.alignLyricsToVocalProfile(profTrim, lines);
  assert.equal(resTrim.ok, true);
  assert.equal(resTrim.autoApplied, true);
  assert.ok(Math.abs(resTrim.autoOffsetSec - 3.5) <= 0.3, `Expected ~+3.5s, got ${resTrim.autoOffsetSec}s`);

  // Case 4: Slowed (0.82x tempo) + 15s reverb outro tail -> 2D aligner recovers ~0.82x scale!
  const pcmSlowed = makeSyntheticPcm({ durationSec: 120, intervals: vocalIntervals, shiftSec: 2.0, scale: 0.82 });
  const profSlowed = aligner.computeVocalProfileFromPcm(pcmSlowed);
  const resSlowed = aligner.alignLyricsToVocalProfile(profSlowed, lines, { variantKind: 'slowed', initialScale: 1.0 });
  assert.equal(resSlowed.ok, true);
  assert.equal(resSlowed.autoApplied, true);
  assert.ok(Math.abs(resSlowed.autoScale - 0.82) <= 0.02, `Expected ~0.82 scale, got ${resSlowed.autoScale}`);
});

test('DSP acoustic aligner prevents false -45s chorus-aliasing shift on soft-verse ballad & trusts 1:1 ytmusic lyrics', () => {
  // Simulate a ballad (like Tulus - Hati-Hati di Jalan): soft Verse 1 (12..38s) + belted loud Chorus 45s later (57..92s)
  const sr = 8000;
  const durSec = 130;
  const buf = Buffer.alloc(durSec * sr * 8);
  for (let i = 0; i < durSec * sr; i++) {
    const t = i / sr;
    const wave = Math.sin(2 * Math.PI * 440 * t);
    let midAmp = 0.05;
    if (t >= 12 && t <= 38) midAmp = 0.14; // soft verse 1
    else if (t >= 57 && t <= 92) midAmp = 0.82; // loud belted chorus (+45s later)
    else if (t >= 100 && t <= 122) midAmp = 0.65;
    const off = i * 8;
    buf.writeInt16LE(Math.round(midAmp * wave * 32767), off);
    buf.writeInt16LE(Math.round(0.08 * wave * 32767), off + 2);
    buf.writeInt16LE(0, off + 4);
    buf.writeInt16LE(Math.round(midAmp * wave * 32767), off + 6);
  }
  const prof = aligner.computeVocalProfileFromPcm(buf);
  const lines = [
    { time: 12.1, endTime: 17.2, text: 'Verse line 1', synced: true },
    { time: 17.2, endTime: 22.0, text: 'Verse line 2', synced: true },
    { time: 24.5, endTime: 30.0, text: 'Verse line 3', synced: true },
    { time: 30.0, endTime: 38.0, text: 'Verse line 4', synced: true },
    { time: 57.0, endTime: 64.0, text: 'Chorus line 1', synced: true },
    { time: 65.0, endTime: 73.0, text: 'Chorus line 2', synced: true }
  ];

  // Even without ytmusic guard, ballad gating must NOT jump +45s onto the chorus!
  const resGeneric = aligner.alignLyricsToVocalProfile(prof, lines, {
    audioDuration: 242,
    lyricsDuration: 246
  });
  assert.equal(resGeneric.ok, true);
  assert.equal(resGeneric.autoApplied, false);
  assert.equal(resGeneric.autoOffsetSec, 0);

  // First-party 1:1 ytmusic timed lyrics must also preserve vocalBins with zero offset
  const resYtm = aligner.alignLyricsToVocalProfile(prof, lines, {
    lyricsSource: 'ytmusic',
    audioDuration: 242,
    lyricsDuration: 246
  });
  assert.equal(resYtm.ok, true);
  assert.equal(resYtm.autoApplied, false);
  assert.equal(resYtm.autoOffsetSec, 0);
  assert.ok(Array.isArray(resYtm.vocalBins) && resYtm.vocalBins.length > 0);
});

