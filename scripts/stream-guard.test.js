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
const {
  verifyCandidateMatchesTarget,
  isUnverifiedLegacyTrackCache,
  purgeMismatchedMetadataEntries
} = require('../src/server/stream-matcher');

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

test('verifyCandidateMatchesTarget blocks Featured Cinematics / cutscene videos', () => {
  const resMismatch = verifyCandidateMatchesTarget({
    candTitle: 'Wuthering Waves Featured Cinematics | SAVING LIGHT',
    candArtist: 'Wuthering Waves',
    reqTitle: 'L!!!!ght',
    reqArtist: 'Takanori Nishikawa'
  });
  assert.equal(resMismatch.ok, false);

  const resCinematicSameTitle = verifyCandidateMatchesTarget({
    candTitle: 'Wuthering Waves Featured Cinematics | SAVING LIGHT',
    candArtist: 'Wuthering Waves',
    reqTitle: 'SAVING LIGHT',
    reqArtist: 'Wuthering Waves'
  });
  assert.equal(resCinematicSameTitle.ok, false);
  assert.equal(resCinematicSameTitle.reason, 'unwanted_non_music_media');
});

test('isUnverifiedLegacyTrackCache flags orphan catalog files and accepts verified YT/SoundCloud meta', () => {
  assert.equal(isUnverifiedLegacyTrackCache('sp_3f5vttdTVIkfBwhv9tbnd2', undefined), true);
  assert.equal(isUnverifiedLegacyTrackCache('sp_3f5vttdTVIkfBwhv9tbnd2', {}), true);
  assert.equal(
    isUnverifiedLegacyTrackCache('sp_3f5vttdTVIkfBwhv9tbnd2', { title: 'Vacation', sourceMeta: {} }),
    true
  );
  assert.equal(
    isUnverifiedLegacyTrackCache('sp_3f5vttdTVIkfBwhv9tbnd2', {
      title: 'Vacation',
      sourceMeta: { id: 'CoH2Qhu2YoQ', platform: 'ytmusic' }
    }),
    false
  );
  assert.equal(
    isUnverifiedLegacyTrackCache('sp_3f5vttdTVIkfBwhv9tbnd2', {
      title: 'Vacation',
      sourceMeta: { id: '286898155', platform: 'soundcloud', userSelected: true }
    }),
    false
  );
});

test('purgeMismatchedMetadataEntries preserves userSelected manual overrides while purging unpinned mismatches', () => {
  const index = {
    __sources: {
      'id::sp_3f5vttdTVIkfBwhv9tbnd2': {
        resolvedId: 'ALzvSPXmeh8',
        title: 'Vacation',
        artist: 'Damon Empero, Veronica',
        userSelected: true,
        sourceMeta: {
          id: 'ALzvSPXmeh8',
          platform: 'youtube',
          title: 'Damon Empero ft. Veronica - Vacation | Tropical House |',
          artist: 'House Nation',
          userSelected: true
        }
      },
      'id::sp_26vjtQbQHqyN4c7tniGsUN': {
        resolvedId: '4i1IRQ6SGTM',
        title: 'L!!!!ght',
        artist: 'AmPm',
        userSelected: false,
        sourceMeta: {
          id: '4i1IRQ6SGTM',
          platform: 'youtube',
          title: 'Wuthering Waves Featured Cinematics | SAVING LIGHT',
          artist: 'Wuthering Waves'
        }
      }
    }
  };
  const out = purgeMismatchedMetadataEntries(index, null);
  assert.ok(index.__sources['id::sp_3f5vttdTVIkfBwhv9tbnd2']);
  assert.equal(index.__sources['id::sp_26vjtQbQHqyN4c7tniGsUN'], undefined);
  assert.equal(out.removed, 1);
  assert.equal(out.dirty, true);
});
