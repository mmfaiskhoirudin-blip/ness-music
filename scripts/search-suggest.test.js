'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Suggest = require('../src/server/search-suggest');

test('parseYtmSearchSuggestions extracts kata penyambung queries, artists, and playable songs with upgraded thumbs', () => {
  const sampleYtm = {
    contents: [
      {
        searchSuggestionsSectionRenderer: {
          contents: [
            {
              searchSuggestionRenderer: {
                suggestion: { runs: [{ text: 'lo', bold: false }, { text: 've story', bold: true }] },
                navigationEndpoint: { searchEndpoint: { query: 'love story' } }
              }
            },
            {
              searchSuggestionRenderer: {
                suggestion: { runs: [{ text: 'lo' }, { text: 's dol' }] }
              }
            },
            {
              musicResponsiveListItemRenderer: {
                flexColumns: [
                  { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Love Story' }] } } },
                  { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Song • Taylor Swift • 1.2B plays' }] } } }
                ],
                playlistItemData: { videoId: 'aZ1hziFhj1o' },
                thumbnail: {
                  musicThumbnailRenderer: {
                    thumbnail: { thumbnails: [{ url: 'https://lh3.googleusercontent.com/abc=w60-h60-l90-rj' }] }
                  }
                }
              }
            },
            {
              musicResponsiveListItemRenderer: {
                flexColumns: [
                  { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Lorde' }] } } },
                  { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: '22M monthly audience' }] } } }
                ],
                navigationEndpoint: { browseEndpoint: { browseId: 'UCabc12345' } },
                thumbnail: {
                  musicThumbnailRenderer: {
                    thumbnail: { thumbnails: [{ url: 'https://lh3.googleusercontent.com/lorde=w60-h60-l90-rj' }] }
                  }
                }
              }
            }
          ]
        }
      }
    ]
  };

  const parsed = Suggest.parseYtmSearchSuggestions(sampleYtm);
  assert.deepEqual(parsed.queries, ['love story', 'los dol']);
  assert.equal(parsed.artists.length, 1);
  assert.equal(parsed.artists[0].name, 'Lorde');
  assert.ok(parsed.artists[0].cover.includes('=w300-h300'));
  assert.equal(parsed.tracks.length, 1);
  assert.equal(parsed.tracks[0].id, 'aZ1hziFhj1o');
  assert.equal(parsed.tracks[0].artist, 'Taylor Swift');
  assert.equal(parsed.tracks[0].plays, '1.2B plays');
  assert.ok(parsed.tracks[0].cover.includes('=w300-h300'));
});

test('rankAndMergeSuggestions deduplicates YTMusic vs Deezer preferring direct videoId and filters spam', () => {
  const ytm = {
    queries: ['love story', 'Love Story', 'love me not'],
    artists: [{ name: 'Lorde', subtitle: 'Artis', cover: 'a.jpg', browseId: 'UC1' }],
    tracks: [
      { id: 'aZ1hziFhj1o', title: 'Love Story', artist: 'Taylor Swift', cover: 'yt.jpg', platform: 'ytmusic', source: 'ytmusic', url: 'https://www.youtube.com/watch?v=aZ1hziFhj1o' }
    ]
  };
  const extra = [
    { id: 'dz-1', title: 'Love Story (Official Audio)', artist: 'Taylor Swift', cover: 'dz.jpg', duration: 235, platform: 'ytmusic', source: 'deezer' },
    { id: 'dz-feat', title: 'Love Story (feat. Guest)', artist: 'Taylor Swift', cover: 'dzf.jpg', duration: 235, platform: 'ytmusic', source: 'deezer' },
    { id: 'dz-2', title: 'Locked Out of Heaven', artist: 'Bruno Mars', cover: 'dz2.jpg', duration: 233, platform: 'ytmusic', source: 'deezer' },
    { id: 'dz-spam', title: 'Love AI Cover Suno Type Beat', artist: 'Bot', cover: 's.jpg', duration: 180, platform: 'ytmusic', source: 'deezer' }
  ];

  const merged = Suggest.rankAndMergeSuggestions('lo', ytm, extra, { maxQueries: 5, maxTracks: 5 });
  assert.deepEqual(merged.queries, ['love story', 'love me not']);
  assert.equal(merged.tracks.length, 2, 'duplicate Taylor Swift and AI spam must be removed');
  assert.equal(merged.tracks[0].id, 'aZ1hziFhj1o', 'direct YTMusic videoId must win over Deezer duplicate');
  assert.equal(merged.tracks[1].title, 'Locked Out of Heaven');
});

test('fetchSearchSuggestions skips pasted URLs cleanly without throwing', async () => {
  const res = await Suggest.fetchSearchSuggestions('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT');
  assert.equal(res.success, true);
  assert.deepEqual(res.queries, []);
  assert.deepEqual(res.tracks, []);
});
