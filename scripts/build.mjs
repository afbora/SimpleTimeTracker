// Copies the extension into dist/extension and packs dist/simple-time-tracker-<version>.zip
// for the Chrome Web Store. No bundling: the extension runs the source as is.

import fs from 'node:fs';
import path from 'node:path';
import { zipSync } from 'fflate';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');
const TARGET = path.join(DIST, 'extension');
const ENTRIES = ['manifest.json', 'popup.html', 'options.html', 'stt32x32.png', 'stt128x128.png', 'css', 'js', '_locales'];

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

if (manifest.version !== pkg.version) {
  console.error(`manifest.json version ${manifest.version} does not match package.json version ${pkg.version}`);
  process.exit(1);
}

fs.rmSync(TARGET, { recursive: true, force: true });

const files = {};

for (const entry of ENTRIES) {
  fs.cpSync(path.join(ROOT, entry), path.join(TARGET, entry), { recursive: true });
}

for (const file of fs.readdirSync(TARGET, { recursive: true })) {
  const full = path.join(TARGET, file);
  if (fs.statSync(full).isFile()) {
    files[file.split(path.sep).join('/')] = fs.readFileSync(full);
  }
}

const zipName = `simple-time-tracker-${manifest.version}.zip`;
fs.writeFileSync(path.join(DIST, zipName), zipSync(files, { level: 9 }));

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
const total = Object.values(files).reduce((sum, data) => sum + data.length, 0);
console.log(`Built ${Object.keys(files).length} files (${kb(total)}) into dist/extension and dist/${zipName} (${kb(fs.statSync(path.join(DIST, zipName)).size)})`);
