'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createNessIslandBridge } = require('../src/renderer/modules/bento-island-bridge');
const { createNessLyrics } = require('../src/renderer/modules/bento-lyrics');
const { createNessMarquee } = require('../src/renderer/modules/bento-marquee');
const { createNessDiscovery } = require('../src/renderer/modules/bento-discovery');

test('all 4 extracted bento controller modules instantiate cleanly and expose expected APIs', () => {
  const mockCtx = {
    Logic: require('../src/shared/bento-logic'),
    Taste: require('../src/shared/taste-engine'),
    ICONS: {},
    FEED_CACHE_PREFIX: 'test_feed_',
    LYRICS_OFFSETS_KEY: 'test_lyr_off',
    ADAPTIVE_RECS_KEY: 'test_recs',
    ADAPTIVE_ONLINE_PL_KEY: 'test_pl',
    DEFAULT_ART: '',
    SOURCE_BADGE_META: {},
    bentoState: {
      activeTrack: null,
      lyricsLines: [],
      lyricsHasSync: false,
      lyricsOffsets: {},
      lyricsTimeScale: 1,
      lyricsAutoOffsetSec: 0,
      lyricsDurationSec: 0,
      lyricsIsVariantFallback: false,
      lyricsReqSeq: 0,
      islandWidthPx: 256,
      likedIds: new Set(),
      catalogTracks: []
    },
    dom: {},
    apiUrl: (p) => `http://127.0.0.1:38479${p}`,
    trackKey: (t) => String((t && (t.id || t.title)) || ''),
    isTrackLiked: () => false,
    getTrackArt: () => '',
    getTrackThumb: () => '',
    getAudioEl: () => null,
    isDemoMode: () => false
  };

  const island = createNessIslandBridge(mockCtx);
  for (const fn of [
    'setPrismAngle', 'pulseInAppIslandRefraction', 'measureIslandLyricWidth',
    'updateIslandDynamicWidth', 'pushOsIslandState', 'setIslandPassthrough',
    'isIslandSessionActive', 'updateDynamicIslandVisibility',
    'openAlwaysOnTopIsland', 'syncPiPContent'
  ]) {
    assert.equal(typeof island[fn], 'function', `bento-island-bridge missing ${fn}`);
  }
  assert.doesNotThrow(() => island.setPrismAngle(180));

  const lyrics = createNessLyrics(Object.assign({}, mockCtx, island));
  for (const fn of [
    'hasManualLyricsOffset', 'getEffectiveLyricsOffsetSec', 'getEffectiveLyricsTimeScale',
    'syncSharedLyricsTimingGlobals', 'saveLyricsOffset', 'updateLyricsOffsetUI',
    'recomputeLyricsTimeScale', 'startLyricSyncLoop', 'stopLyricSyncLoop',
    'requestAcousticLyricsAlignment', 'loadLiveLyrics', 'renderLyricsPanel',
    'syncActiveLyricLine'
  ]) {
    assert.equal(typeof lyrics[fn], 'function', `bento-lyrics missing ${fn}`);
  }
  // Regular track time scale invariant MUST stay 1.0
  assert.equal(lyrics.getEffectiveLyricsTimeScale(), 1);

  const marquee = createNessMarquee(mockCtx);
  for (const fn of [
    'scheduleAdaptiveWallRefresh', 'refreshAdaptiveWallOnline',
    'cleanHistoryEntryDisplay', 'getMergedPlayHistory',
    'renderWeeklyStatsCard', 'renderAlbumMarquee'
  ]) {
    assert.equal(typeof marquee[fn], 'function', `bento-marquee missing ${fn}`);
  }

  const discovery = createNessDiscovery(mockCtx);
  for (const fn of [
    'renderDailyMixes', 'renderSpotifyQuickPicks', 'savePlaylistToUserLibrary',
    'renderLocalPlaylistMatches', 'openSearchPlaylistPreview', 'openSpotifyEntityPreview',
    'ensureSpotifyConnectAction', 'syncRegionButtons', 'renderNewReleases',
    'renderOnlineAlbums', 'renderOnlinePlaylists', 'openOnlineCollection',
    'applyHomeFeedData', 'loadHomeFeed'
  ]) {
    assert.equal(typeof discovery[fn], 'function', `bento-discovery missing ${fn}`);
  }
});

test('index.html loads minified esbuild bundle containing all 4 extracted bento controller scripts before bento-app.js', () => {
  const { BENTO_JS_FILES } = require('./build-renderer-bundle');
  const expectedOrder = [
    'src/renderer/modules/bento-island-bridge.js',
    'src/renderer/modules/bento-lyrics.js',
    'src/renderer/modules/bento-marquee.js',
    'src/renderer/modules/bento-discovery.js',
    'src/renderer/bento-app.js'
  ];
  let prevIdx = -1;
  for (const src of expectedOrder) {
    const idx = BENTO_JS_FILES.indexOf(src);
    assert.ok(idx > prevIdx, `Expected ${src} to appear after previous script in BENTO_JS_FILES`);
    prevIdx = idx;
  }
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
  assert.ok(html.includes('<link rel="stylesheet" href="dist/ness-styles.min.css">'));
  assert.ok(html.includes('<script src="dist/ness-core-base.min.js"></script>'));
  assert.ok(html.includes('<script src="dist/ness-core-modules.min.js"></script>'));
  assert.ok(html.includes('<script src="dist/ness-bento-bundle.min.js"></script>'));
  assert.ok(!html.includes('Material+Symbols'), 'External Material Symbols font link must be removed');
});
