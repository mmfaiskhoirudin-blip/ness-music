const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('renderer UI copy contains zero user-facing Riff brand leaks (About, Update, Toasts, Modals)', () => {
  const checkedFiles = [
    'src/renderer/index.html',
    'src/renderer/modules/utils.js',
    'src/renderer/modules/ui.js',
    'src/renderer/modules/audio.js',
    'src/renderer/modules/import.js',
    'src/renderer/modules/lyrics.js',
    'src/renderer/web-shim.js',
  ];

  const forbiddenPatterns = [
    /latest version of Riff/i,
    /Welcome to Riff/i,
    /Restart(?:ing)? Riff/i,
    /Remove from Riff/i,
    /Riff needs yt-dlp/i,
    /Riff Web Mode/i,
    /Riff logo on Home/i,
    /Import Riff account/i,
    /Export Riff account/i,
    /current\.album\s*\|\|\s*'Riff'/,
  ];

  for (const rel of checkedFiles) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const pat of forbiddenPatterns) {
      assert.equal(
        pat.test(content),
        false,
        `Found forbidden visible Riff brand string matching ${pat} in ${rel}`,
      );
    }
  }
});

test('showToast enforces runtime brand sanitization against residual Riff strings', () => {
  const utilsSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/modules/utils.js'), 'utf8');
  assert.match(utilsSrc, /onUpdateNotAvailable[\s\S]{0,260}Anda menggunakan NESS versi terbaru/);
  assert.match(utilsSrc, /function showToast[\s\S]{0,600}replace\(\/\\bRiff\\b\/g,\s*'NESS'\)/);
});
