'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');

const requiredFiles = [
  'web-server.js',
  'src/server/server.js',
  'src/server/stream-matcher.js',
  'src/server/lyrics-aligner.js',
  'src/server/search-suggest.js',
  'src/server/cast-manager.js',
  'src/server/bt-manager.js',
  'src/server/tools.js',
  'src/shared/platform.js',
  'src/shared/web-url-rewrite.js',
  'src/shared/bento-logic.js',
  'src/shared/taste-engine.js',
  'src/renderer/index.html',
  'src/renderer/styles.css',
  'src/renderer/bento.css',
  'src/renderer/app.js',
  'src/renderer/stats.js',
  'src/renderer/liquid-bg.js',
  'src/renderer/modules/bento-theme-bridge.js',
  'src/renderer/modules/bento-devices.js',
  'src/renderer/modules/bento-media-pickers.js',
  'src/renderer/modules/bento-sing-mode.js',
  'src/renderer/modules/bento-offline.js',
  'src/renderer/bento-app.js',
  'src/renderer/web-shim.js',
  'assets/riff.svg',
  'assets/hls.min.js',
  'assets/icon.ico',
  'assets/icon-1024.png'
];

const jsFilesToCheck = [
  'web-server.js',
  'src/server/server.js',
  'src/server/stream-matcher.js',
  'src/server/lyrics-aligner.js',
  'src/server/search-suggest.js',
  'src/server/cast-manager.js',
  'src/server/bt-manager.js',
  'src/server/tools.js',
  'src/shared/platform.js',
  'src/shared/web-url-rewrite.js',
  'src/shared/bento-logic.js',
  'src/shared/taste-engine.js',
  'src/renderer/web-shim.js',
  'src/renderer/audio.js',
  'src/renderer/app.js',
  'src/renderer/stats.js',
  'src/renderer/liquid-bg.js',
  'src/renderer/modules/bento-theme-bridge.js',
  'src/renderer/modules/bento-devices.js',
  'src/renderer/modules/bento-media-pickers.js',
  'src/renderer/modules/bento-sing-mode.js',
  'src/renderer/modules/bento-offline.js',
  'src/renderer/bento-app.js',
  'library-tools.js',
  'search-text.js'
];

for (const rel of requiredFiles) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) {
    console.error(`Missing required file: ${rel}`);
    process.exit(1);
  }
}

for (const rel of jsFilesToCheck) {
  const full = path.join(root, rel);
  execFileSync(process.execPath, ['--check', full], { stdio: 'inherit' });
}

console.log(`NESS build check passed (${jsFilesToCheck.length} JS modules validated).`);
