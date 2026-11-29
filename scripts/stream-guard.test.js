'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isYoutubeBotBlockError,
  isYoutubeUrl,
  shouldSkipYoutubeYtDlp,
  shouldFallbackToYtDiskDownload,
  buildSoundCloudFallbackQueries
} = require('../src/shared/stream-guard');

test('isYoutubeBotBlockError identifies YouTube bot verification and login messages', () => {
  assert.equal(
    isYoutubeBotBlockError("ERROR: [youtube] 6Oy1s7PJKdI: Sign in to confirm you're not a bot."),
    true
  );
  assert.equal(isYoutubeBotBlockError('playability: LOGIN_REQUIRED'), true);
  assert.equal(isYoutubeBotBlockError('network timeout'), false);
});

test('shouldSkipYoutubeYtDlp blocks YouTube yt-dlp spawns during bot cooldown without cookies', () => {
  const now = 1_000_000;
  assert.equal(
    shouldSkipYoutubeYtDlp({
      url: 'https://www.youtube.com/watch?v=6Oy1s7PJKdI',
      hasCookies: false,
      botBlockedUntil: now + 60_000,
      now
    }),
    true
  );
  assert.equal(
    shouldSkipYoutubeYtDlp({
      url: 'https://www.youtube.com/watch?v=6Oy1s7PJKdI',
      hasCookies: true,
      botBlockedUntil: now + 60_000,
      now
    }),
    false
  );
  assert.equal(
    shouldSkipYoutubeYtDlp({
      url: 'https://soundcloud.com/artist/track',
      hasCookies: false,
      botBlockedUntil: now + 60_000,
      now
    }),
    false
  );
});

test('shouldFallbackToYtDiskDownload never triggers yt-dlp for SoundCloud, HLS, or bot-blocked streams', () => {
  const now = 1_000_000;
  assert.equal(
    shouldFallbackToYtDiskDownload({
      rawStreamUrl: 'https://playback.media-streaming.soundcloud.cloud/abc/playlist.m3u8',
      platform: 'soundcloud',
      isHls: true,
      hasFfmpeg: false,
      hasCookies: false,
      botBlockedUntil: 0,
      now
    }),
    false
  );
  assert.equal(
    shouldFallbackToYtDiskDownload({
      rawStreamUrl: 'https://rr1---sn.googlevideo.com/videoplayback',
      platform: 'ytmusic',
      isHls: false,
      hasFfmpeg: false,
      hasCookies: false,
      botBlockedUntil: now + 60_000,
      now
    }),
    false
  );
  assert.equal(
    shouldFallbackToYtDiskDownload({
      rawStreamUrl: 'https://rr1---sn.googlevideo.com/videoplayback',
      platform: 'ytmusic',
      isHls: false,
      hasFfmpeg: true,
      hasCookies: true,
      botBlockedUntil: now + 60_000,
      now
    }),
    true
  );
});

test('buildSoundCloudFallbackQueries cleans noise and produces title-only fallback', () => {
  const queries = buildSoundCloudFallbackQueries(
    'Tame Impala, Kevin Parker',
    'Let It Happen (Official Audio) [HQ]',
    'Tame Impala - Let It Happen'
  );
  assert.ok(queries.includes('Tame Impala, Kevin Parker Let It Happen'));
  assert.ok(queries.includes('Tame Impala Let It Happen'));
  assert.ok(queries.includes('Let It Happen'));
});
