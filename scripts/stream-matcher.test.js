'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const streamMatcher = require('../src/server/stream-matcher');
const castManager = require('../src/server/cast-manager');
const btManager = require('../src/server/bt-manager');

test('hasExplicitPlayableSource isolates YT Music, YouTube, SoundCloud vs catalog-only Spotify', () => {
  assert.equal(streamMatcher.hasExplicitPlayableSource({ platform: 'ytmusic', cleanId: 'Rbgw_rduQpM' }), true);
  assert.equal(streamMatcher.hasExplicitPlayableSource({ platform: 'youtube', cleanId: 'KvMY1uzSC1E' }), true);
  assert.equal(streamMatcher.hasExplicitPlayableSource({ platform: 'soundcloud', cleanId: '1348461556', trackUrl: 'https://soundcloud.com/senya-moro/i-really-want-to-stay-at-your' }), true);
  assert.equal(streamMatcher.hasExplicitPlayableSource({ platform: 'spotify', cleanId: 'sp_7mykoq6R3BArsSpNDjFQTm', trackUrl: '' }), false);
  assert.equal(streamMatcher.hasExplicitPlayableSource({ platform: 'deezer', cleanId: 'dz-123456', trackUrl: '' }), false);
});

test('buildIsolatedStreamCacheKey never collides across Spotify, YT Music, SoundCloud, or quality tiers', () => {
  const sp = streamMatcher.buildIsolatedStreamCacheKey({
    platform: 'spotify',
    cleanId: 'sp_7mykoq6R3BArsSpNDjFQTm',
    title: 'I Really Want to Stay at Your House',
    artist: 'Rosa Walton, Hallie Coggins',
    quality: 'high'
  });
  const ytm = streamMatcher.buildIsolatedStreamCacheKey({
    platform: 'ytmusic',
    cleanId: 'Rbgw_rduQpM',
    title: 'I Really Want to Stay at Your House',
    artist: 'Rosa Walton & Hallie Coggins',
    quality: 'high'
  });
  const sc = streamMatcher.buildIsolatedStreamCacheKey({
    platform: 'soundcloud',
    cleanId: '1348461556',
    trackUrl: 'https://soundcloud.com/senya-moro/i-really-want-to-stay-at-your',
    title: 'I Really Want to Stay at Your House',
    artist: 'Senya Moro',
    quality: 'high'
  });
  const ytmLow = streamMatcher.buildIsolatedStreamCacheKey({
    platform: 'ytmusic',
    cleanId: 'Rbgw_rduQpM',
    title: 'I Really Want to Stay at Your House',
    artist: 'Rosa Walton & Hallie Coggins',
    quality: 'low'
  });
  assert.notEqual(sp, ytm);
  assert.notEqual(ytm, sc);
  assert.notEqual(sp, sc);
  assert.notEqual(ytm, ytmLow);
});

test('verifyCandidateMatchesTarget blocks Aftertone cover for Rosa Walton and The Adventures for One Step From Heaven', () => {
  const aftertoneCheck = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'Really Want to Stay at Your House',
    candArtist: 'Aftertone',
    candDuration: 282,
    reqTitle: 'I Really Want to Stay at Your House',
    reqArtist: 'Rosa Walton, Hallie Coggins',
    reqDuration: 247
  });
  assert.equal(aftertoneCheck.ok, false);
  assert.equal(aftertoneCheck.reason, 'artist_mismatch');

  const adventuresCheck = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'One Step from Heaven',
    candArtist: 'The Adventures',
    candDuration: 230,
    reqTitle: 'I Really Want To Stay At Your House (One Step From Heaven)',
    reqArtist: 'One Step From Heaven, EDWAN, SHION',
    reqDuration: 216
  });
  assert.equal(adventuresCheck.ok, false);
  assert.equal(adventuresCheck.reason, 'title_stem_mismatch');

  const officialTopicCheck = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'I Really Want to Stay at Your House',
    candArtist: 'Rosa Walton & Hallie Coggins',
    candDuration: 247,
    reqTitle: 'I Really Want to Stay at Your House',
    reqArtist: 'Rosa Walton, Hallie Coggins',
    reqDuration: 247
  });
  assert.equal(officialTopicCheck.ok, true);

  const lakeshoreCheck = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'CYBERPUNK 2077 SOUNDTRACK - I REALLY WANT TO STAY AT YOUR HOUSE by Rosa Walton & Hallie Coggins',
    candArtist: 'Lakeshore Records',
    candDuration: 247,
    reqTitle: 'I Really Want to Stay at Your House',
    reqArtist: 'Rosa Walton, Hallie Coggins',
    reqDuration: 247
  });
  assert.equal(lakeshoreCheck.ok, true);

  const cityPopUnwanted = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'I Really Want to Stay at Your House - City Pop Version',
    candArtist: 'Rosa Walton',
    candDuration: 241,
    reqTitle: 'I Really Want to Stay at Your House',
    reqArtist: 'Rosa Walton',
    reqDuration: 247
  });
  assert.equal(cityPopUnwanted.ok, false);
});

test('isCachedQualityCompatible keeps low/medium/high tiers isolated while allowing true local FLAC everywhere', () => {
  assert.equal(streamMatcher.isCachedQualityCompatible('low', 'high', 'abc.m4a'), false);
  assert.equal(streamMatcher.isCachedQualityCompatible('medium', 'lossless', 'abc.m4a'), false);
  assert.equal(streamMatcher.isCachedQualityCompatible('high', 'low', 'abc.webm'), false);
  assert.equal(streamMatcher.isCachedQualityCompatible('high', 'high', 'abc.webm'), true);
  assert.equal(streamMatcher.isCachedQualityCompatible('high', 'lossless', 'abc.webm'), true);
  assert.equal(streamMatcher.isCachedQualityCompatible('low', 'lossless', 'track.flac'), true);
});

test('purgeMismatchedMetadataEntries cleans poisoned legacy Aftertone and The Adventures mappings', () => {
  const idx = {
    __sources: {
      'various artists::i really want to stay at your house': {
        resolvedId: 'p_qUuhQnMNo',
        title: 'I Really Want to Stay at Your House',
        artist: 'Various Artists',
        sourceMeta: { id: 'p_qUuhQnMNo', title: 'Really Want to Stay at Your House', artist: 'Aftertone' }
      },
      'one step from heaven::i really want to stay at your house one step from heaven': {
        resolvedId: 'J-YFfgM7eZA',
        title: 'I Really Want To Stay At Your House (One Step From Heaven)',
        artist: 'One Step From Heaven',
        sourceMeta: { id: 'J-YFfgM7eZA', title: 'One Step from Heaven', artist: 'The Adventures' }
      },
      'id::sp_7mykoq6R3BArsSpNDjFQTm': {
        resolvedId: 'Rbgw_rduQpM',
        title: 'I Really Want to Stay at Your House',
        artist: 'Rosa Walton, Hallie Coggins',
        sourceMeta: { id: 'Rbgw_rduQpM', title: 'I Really Want to Stay at Your House', artist: 'Rosa Walton & Hallie Coggins' }
      }
    }
  };
  const res = streamMatcher.purgeMismatchedMetadataEntries(idx, '');
  assert.equal(res.removed, 2);
  assert.equal(Object.keys(idx.__sources).length, 1);
  assert.ok(idx.__sources['id::sp_7mykoq6R3BArsSpNDjFQTm']);
});

test('btManager filters internal Windows Bluetooth enumerator noise and preserves audio devices', () => {
  const cleaned = btManager.filterAndNormalizeDevices([
    { id: 'BTH\\MS_BTHBRB\\1', name: 'Microsoft Bluetooth Enumerator', paired: true, connected: true },
    { id: 'BTHENUM\\{0000110C}\\1', name: 'TOZO AeroSound3 Avrcp Transport', paired: true, connected: true },
    { id: 'BTHENUM\\DEV_944BF83160B9\\1', name: 'TOZO AeroSound3', paired: true, connected: true },
    { id: 'BTHENUM\\DEV_DC2D045C65F0\\1', name: 'iQOO 12', paired: true, connected: false }
  ]);
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0].name, 'TOZO AeroSound3');
  assert.equal(cleaned[0].isAudio, true);
  assert.equal(cleaned[1].name, 'iQOO 12');
});

test('castManager detects LAN IP and guesses audio MIME types accurately', () => {
  const ip = castManager.getLanIpAddress();
  assert.match(ip, /^\d{1,3}(\.\d{1,3}){3}$/);
  assert.equal(castManager.guessContentType('https://rr1.googlevideo.com/videoplayback?itag=251&mime=audio%2Fwebm'), 'audio/webm');
  assert.equal(castManager.guessContentType('http://127.0.0.1:38472/api/downloaded-track?name=test.flac'), 'audio/flac');
  assert.equal(castManager.guessContentType('https://cf-media.sndcdn.com/foo.mp3'), 'audio/mpeg');
});

test('streamMatcher neutralizes dummy 228s duration, blocks unverified trk_* cache, and enforces short-artist word boundaries', () => {
  assert.equal(streamMatcher.isLikelyPlaceholderDuration(228, { hasExplicitSource: false, cleanId: '' }), true);
  assert.equal(streamMatcher.isLikelyPlaceholderDuration(228, { hasExplicitSource: true, cleanId: 'Rbgw_rduQpM' }), false);
  assert.equal(streamMatcher.isLikelyPlaceholderDuration(162, { hasExplicitSource: false, cleanId: '' }), false);

  assert.equal(streamMatcher.isUnverifiedLegacyTrackCache('trk_ebdaca7acf2f', null), true);
  assert.equal(streamMatcher.isUnverifiedLegacyTrackCache('trk_ebdaca7acf2f', { title: 'Kings & Queens', artist: 'Ava Max' }), true);
  assert.equal(streamMatcher.isUnverifiedLegacyTrackCache('trk_ebdaca7acf2f', { resolvedId: 'Gy_ExjhjA-4' }), false);
  assert.equal(streamMatcher.isUnverifiedLegacyTrackCache('Gy_ExjhjA-4', {}), false);

  assert.equal(streamMatcher.isGenericArtist('Various Artists'), true);
  assert.equal(streamMatcher.isGenericArtist('Rosa Walton'), false);

  const falseSubstr = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'sammy rash - someone to everyone (official audio)',
    candArtist: 'sammyrash',
    candDuration: 180,
    reqTitle: 'Someone to you',
    reqArtist: 'rash, canyiz',
    reqDuration: 0
  });
  assert.equal(falseSubstr.ok, false);
});

test('verifyCandidateMatchesTarget blocks third-party impostors, producer beats, keyboard/backing covers, and keeps legit songs', () => {
  // Real bugs reported: ASTIYAN uploading "My Chemical Romance Helena", Renzo Mongrut uploading "Tame Impala - Let It Happen"
  const astiyanCheck = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'My Chemical Romance Helena',
    candArtist: 'ASTIYAN',
    candDuration: 128,
    reqTitle: 'Helena',
    reqArtist: 'My Chemical Romance',
    reqDuration: 204
  });
  assert.equal(astiyanCheck.ok, false);

  const renzoCheck = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'Tame Impala - Let It Happen',
    candArtist: 'Renzo Mongrut',
    candDuration: 467,
    reqTitle: 'Let It Happen',
    reqArtist: 'Tame Impala',
    reqDuration: 467
  });
  assert.equal(renzoCheck.ok, false);

  // Producer beats channel for Vacation
  const sakiyoCheck = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'Vacation',
    candArtist: 'SAKIYO Beats',
    candDuration: 143,
    reqTitle: 'Vacation',
    reqArtist: 'Various Artists',
    reqDuration: 143
  });
  assert.equal(sakiyoCheck.ok, false);
  assert.equal(sakiyoCheck.reason, 'unwanted_producer_beat');

  // Keyboard cover & backing version
  const korgCheck = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'Koplo gala-gala korg Pa800',
    candArtist: 'Rudi iswandi',
    candDuration: 210,
    reqTitle: 'Gala Gala',
    reqArtist: 'Rere Amora',
    reqDuration: 0
  });
  assert.equal(korgCheck.ok, false);

  const backingCheck = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'Godzilla (made popular by Eminem ft. JuiceWRLD) [backing version]',
    candArtist: 'Party Tyme',
    candDuration: 210,
    reqTitle: 'Godzilla',
    reqArtist: 'Eminem',
    reqDuration: 210
  });
  assert.equal(backingCheck.ok, false);

  // Legitimate tracks containing "Beat" or soundtrack labels MUST still pass!
  const bieberCheck = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'Beauty And A Beat',
    candArtist: 'Justin Bieber',
    candDuration: 228,
    reqTitle: 'Beauty And A Beat (feat. Nicki Minaj)',
    reqArtist: 'Justin Bieber',
    reqDuration: 228
  });
  assert.equal(bieberCheck.ok, true);

  const djLaBeatCheck = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'SENTA PRA BANDIDÃO Vs SÓ SOLDADO PERIGOSO (Slowed)',
    candArtist: 'DJ LA BEAT',
    candDuration: 140,
    reqTitle: 'SENTA PRA BANDIDÃO Vs SÓ SOLDADO PERIGOSO (Slowed)',
    reqArtist: 'DJ LA Beat',
    reqDuration: 140
  });
  assert.equal(djLaBeatCheck.ok, true);
});

test('foldStylizedWords and verifyCandidateMatchesTarget prevent stylized, substring, extra-word, and trailer mismatches', () => {
  assert.equal(streamMatcher.foldStylizedWords('L!!!!ght'), 'Light');
  assert.equal(streamMatcher.foldStylizedWords('P!nk'), 'Pink');
  assert.equal(streamMatcher.foldStylizedWords('Ke$ha'), 'Kesha');
  assert.equal(streamMatcher.foldStylizedWords('$uicideboy$'), 'suicideboys');
  assert.equal(streamMatcher.foldStylizedWords('NXGHT!'), 'NXGHT!');

  // Stylized L!!!!ght MUST reject SAVING LIGHT trailer & accept real Art Track
  const savingLightTrailer = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'SAVING LIGHT - Wuthering Waves 3.0 Cinematic Trailer',
    candArtist: 'Wuthering Waves',
    candDuration: 282,
    reqTitle: 'L!!!!ght',
    reqArtist: 'Wuthering Waves, Meredith Bull',
    reqDuration: 189
  });
  assert.equal(savingLightTrailer.ok, false);

  const realLightTrack = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'L!!!!ght',
    candArtist: 'Wuthering Waves - Topic',
    candDuration: 189,
    reqTitle: 'L!!!!ght',
    reqArtist: 'Wuthering Waves, Meredith Bull',
    reqDuration: 189
  });
  assert.equal(realLightTrack.ok, true);

  // Word-boundary & extra-word checks
  const partyAllNight = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'Party All Night',
    candArtist: 'Some Artist',
    candDuration: 200,
    reqTitle: 'All Night',
    reqArtist: 'Some Artist',
    reqDuration: 200
  });
  assert.equal(partyAllNight.ok, false);
  assert.equal(partyAllNight.reason, 'extra_title_words');

  const vacationWrong = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'Vacation Bible School',
    candArtist: 'Ayesha Erotica',
    candDuration: 175,
    reqTitle: 'Vacation',
    reqArtist: 'Damon Empero, Veronica',
    reqDuration: 187
  });
  assert.equal(vacationWrong.ok, false);

  const vacationRight = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: 'Vacation (feat. Veronica)',
    candArtist: 'Damon Empero',
    candDuration: 187,
    reqTitle: 'Vacation',
    reqArtist: 'Damon Empero, Veronica',
    reqDuration: 187
  });
  assert.equal(vacationRight.ok, true);
});
