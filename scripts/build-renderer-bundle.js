'use strict';

/**
 * NESS Renderer Diet & Minification Pipeline (esbuild)
 * - Combines & minifies styles.css + bento.css -> src/renderer/dist/ness-styles.min.css
 * - Combines & minifies legacy base scripts -> src/renderer/dist/ness-core-base.min.js
 * - Combines & minifies legacy UI/audio modules -> src/renderer/dist/ness-core-modules.min.js
 *   (Split into 2 chunks to preserve exact classic <script> hoisting boundaries with 0 duplicate functions!)
 * - Combines & minifies shared + Bento controllers -> src/renderer/dist/ness-bento-bundle.min.js
 */
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'src', 'renderer');
const OUT_DIR = path.join(RENDERER_DIR, 'dist');

const CSS_FILES = [
  'src/renderer/styles.css',
  'src/renderer/bento.css'
];

const CORE_BASE_JS_FILES = [
  'src/renderer/audio.js',
  'src/renderer/shapes.js',
  'src/renderer/lyrics-rtl.js',
  'src/renderer/track-sort.js',
  'src/renderer/modules/state.js',
  'src/renderer/modules/utils.js',
  'src/renderer/modules/theme.js'
];

const CORE_MODULES_JS_FILES = [
  'src/renderer/modules/audio.js',
  'src/renderer/modules/visualizer.js',
  'src/renderer/modules/eq.js',
  'src/renderer/modules/audioeditor.js',
  'src/renderer/modules/lyrics.js',
  'src/renderer/modules/library.js',
  'src/renderer/modules/import.js',
  'src/renderer/modules/artist.js',
  'src/renderer/modules/ui.js',
  'src/renderer/app.js'
];

const BENTO_JS_FILES = [
  'src/shared/bento-logic.js',
  'src/shared/canonical-track.js',
  'src/shared/qr-svg.js',
  'src/shared/taste-engine.js',
  'src/renderer/stats.js',
  'src/renderer/liquid-bg.js',
  'src/renderer/modules/bento-theme-bridge.js',
  'src/renderer/modules/bento-devices.js',
  'src/renderer/modules/bento-connect.js',
  'src/renderer/modules/bento-cloud.js',
  'src/renderer/modules/bento-command-palette.js',
  'src/renderer/modules/bento-media-pickers.js',
  'src/renderer/modules/bento-sing-mode.js',
  'src/renderer/modules/bento-offline.js',
  'src/renderer/modules/bento-island-bridge.js',
  'src/renderer/modules/bento-lyrics.js',
  'src/renderer/modules/bento-marquee.js',
  'src/renderer/modules/bento-discovery.js',
  'src/renderer/bento-app.js'
];

function assertNoDuplicateTopLevelFunctions(relPaths, chunkName) {
  const seen = new Map();
  for (const rel of relPaths) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const m of code.matchAll(/^[ \t]{0,2}function\s+([A-Za-z0-9_$]+)\s*\(/gm)) {
      const fn = m[1];
      if (seen.has(fn) && seen.get(fn) !== rel) {
        throw new Error(`Hoisting collision in ${chunkName}: function "${fn}" declared in both ${seen.get(fn)} and ${rel}`);
      }
      seen.set(fn, rel);
    }
  }
}

function concatSources(relPaths, sep = '\n') {
  let rawBytes = 0;
  const parts = relPaths.map((rel) => {
    const full = path.join(ROOT, rel);
    const code = fs.readFileSync(full, 'utf8');
    rawBytes += Buffer.byteLength(code, 'utf8');
    return code;
  });
  return { code: parts.join(sep), rawBytes };
}

function minifyJsChunk(relPaths, outFileName, chunkName, { checkHoisting = true } = {}) {
  if (checkHoisting) assertNoDuplicateTopLevelFunctions(relPaths, chunkName);
  const input = concatSources(relPaths, '\n;\n');
  const out = esbuild.transformSync(input.code, {
    loader: 'js',
    minifyWhitespace: true,
    minifySyntax: true,
    minifyIdentifiers: false,
    legalComments: 'none',
    target: ['chrome126']
  });
  const outPath = path.join(OUT_DIR, outFileName);
  fs.writeFileSync(outPath, out.code, 'utf8');
  return {
    rawKB: +(input.rawBytes / 1024).toFixed(1),
    minKB: +(Buffer.byteLength(out.code, 'utf8') / 1024).toFixed(1)
  };
}

function buildRendererBundles() {
  const t0 = Date.now();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  // Remove obsolete single-file legacy bundle if present
  const oldLegacy = path.join(OUT_DIR, 'ness-legacy-core.min.js');
  if (fs.existsSync(oldLegacy)) {
    try { fs.unlinkSync(oldLegacy); } catch (_) {}
  }

  const cssIn = concatSources(CSS_FILES, '\n');
  const cssOut = esbuild.transformSync(cssIn.code, {
    loader: 'css',
    minify: true,
    target: ['chrome126']
  });
  fs.writeFileSync(path.join(OUT_DIR, 'ness-styles.min.css'), cssOut.code, 'utf8');
  const cssStats = {
    rawKB: +(cssIn.rawBytes / 1024).toFixed(1),
    minKB: +(Buffer.byteLength(cssOut.code, 'utf8') / 1024).toFixed(1)
  };

  const baseStats = minifyJsChunk(CORE_BASE_JS_FILES, 'ness-core-base.min.js', 'ness-core-base', { checkHoisting: true });
  const modStats = minifyJsChunk(CORE_MODULES_JS_FILES, 'ness-core-modules.min.js', 'ness-core-modules', { checkHoisting: true });
  const bentoStats = minifyJsChunk(BENTO_JS_FILES, 'ness-bento-bundle.min.js', 'ness-bento-bundle', { checkHoisting: false });

  return {
    elapsedMs: Date.now() - t0,
    css: cssStats,
    legacyJs: {
      rawKB: +(baseStats.rawKB + modStats.rawKB).toFixed(1),
      minKB: +(baseStats.minKB + modStats.minKB).toFixed(1)
    },
    bentoJs: bentoStats
  };
}

if (require.main === module) {
  const stats = buildRendererBundles();
  console.log(
    `NESS esbuild diet bundle ready in ${stats.elapsedMs}ms | ` +
    `CSS ${stats.css.rawKB}KB -> ${stats.css.minKB}KB | ` +
    `Core JS ${stats.legacyJs.rawKB}KB -> ${stats.legacyJs.minKB}KB | ` +
    `Bento JS ${stats.bentoJs.rawKB}KB -> ${stats.bentoJs.minKB}KB`
  );
}

module.exports = {
  buildRendererBundles,
  CSS_FILES,
  CORE_BASE_JS_FILES,
  CORE_MODULES_JS_FILES,
  BENTO_JS_FILES
};
