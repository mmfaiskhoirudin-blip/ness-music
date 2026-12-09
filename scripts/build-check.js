'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { buildRendererBundles } = require('./build-renderer-bundle');

const root = path.resolve(__dirname, '..');

// Always regenerate minified esbuild renderer bundles before validating assets
const bundleStats = buildRendererBundles();

const requiredFiles = [
  'web-server.js',
  'src/main/main.js',
  'src/main/preload.js',
  'src/server/server.js',
  'src/server/context.js',
  'src/server/routes/lastfm-translate.js',
  'src/server/routes/spotify-oauth.js',
  'src/server/routes/download-encode.js',
  'src/server/routes/discovery.js',
  'src/server/routes/importers.js',
  'src/server/routes/lyrics-service.js',
  'src/server/stream-matcher.js',
  'src/server/lyrics-aligner.js',
  'src/server/search-suggest.js',
  'src/server/cast-manager.js',
  'src/server/connect-hub.js',
  'src/server/bt-manager.js',
  'src/server/tools.js',
  'src/shared/platform.js',
  'src/shared/stream-guard.js',
  'src/shared/web-url-rewrite.js',
  'src/shared/bento-logic.js',
  'src/shared/canonical-track.js',
  'src/shared/qr-svg.js',
  'src/shared/taste-engine.js',
  'src/renderer/index.html',
  'src/renderer/island.html',
  'src/renderer/remote.html',
  'src/renderer/tv.html',
  'src/renderer/styles.css',
  'src/renderer/bento.css',
  'src/renderer/app.js',
  'src/renderer/stats.js',
  'src/renderer/liquid-bg.js',
  'src/renderer/modules/bento-theme-bridge.js',
  'src/renderer/modules/bento-devices.js',
  'src/renderer/modules/bento-connect.js',
  'src/renderer/modules/bento-command-palette.js',
  'src/renderer/modules/bento-media-pickers.js',
  'src/renderer/modules/bento-sing-mode.js',
  'src/renderer/modules/bento-offline.js',
  'src/renderer/modules/bento-island-bridge.js',
  'src/renderer/modules/bento-lyrics.js',
  'src/renderer/modules/bento-marquee.js',
  'src/renderer/modules/bento-discovery.js',
  'src/renderer/bento-app.js',
  'src/renderer/web-shim.js',
  'assets/riff.svg',
  'assets/hls.min.js',
  'assets/icon.ico',
  'assets/icon-1024.png'
];

function collectJsFiles(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      collectJsFiles(full, out);
    } else if (ent.name.endsWith('.js') && !ent.name.endsWith('.test.js')) {
      out.push(path.relative(root, full).replace(/\\/g, '/'));
    }
  }
  return out;
}

function validateHtmlLocalAssets(htmlRelPath) {
  const fullHtml = path.join(root, htmlRelPath);
  const htmlDir = path.dirname(fullHtml);
  const content = fs.readFileSync(fullHtml, 'utf8');
  const tagRe = /<(?:script\b[^>]*\bsrc|link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref)=["']([^"']+)["']/gi;
  let checked = 0;
  let match;
  while ((match = tagRe.exec(content)) !== null) {
    const rawRef = match[1].trim();
    if (!rawRef || /^(?:https?:|data:|blob:|file:|\/\/)/i.test(rawRef)) continue;
    const cleanRef = rawRef.split(/[?#]/)[0];
    const resolved = path.resolve(htmlDir, cleanRef);
    if (!fs.existsSync(resolved)) {
      console.error(`Missing asset referenced by ${htmlRelPath}: ${rawRef} (resolved: ${resolved})`);
      process.exit(1);
    }
    checked++;
  }
  return checked;
}

for (const rel of requiredFiles) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) {
    console.error(`Missing required file: ${rel}`);
    process.exit(1);
  }
}

const rootJsEntrypoints = ['web-server.js', 'library-tools.js', 'search-text.js'];
const allSrcJs = collectJsFiles(path.join(root, 'src')).sort();
const jsFilesToCheck = [...new Set([...rootJsEntrypoints, ...allSrcJs])];

for (const rel of jsFilesToCheck) {
  const full = path.join(root, rel);
  execFileSync(process.execPath, ['--check', full], { stdio: 'inherit' });
}

const htmlAssetsChecked =
  validateHtmlLocalAssets('src/renderer/index.html') +
  validateHtmlLocalAssets('src/renderer/island.html');

console.log(
  `NESS build check passed (${jsFilesToCheck.length} JS modules validated, ${htmlAssetsChecked} HTML local assets verified, ` +
  `esbuild ${bundleStats.elapsedMs}ms: CSS ${bundleStats.css.rawKB}KB->${bundleStats.css.minKB}KB, ` +
  `CoreJS ${bundleStats.legacyJs.rawKB}KB->${bundleStats.legacyJs.minKB}KB, ` +
  `BentoJS ${bundleStats.bentoJs.rawKB}KB->${bundleStats.bentoJs.minKB}KB).`
);
