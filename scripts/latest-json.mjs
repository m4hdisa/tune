// Writes latest.json, the file installed Windows apps read to find updates
// (tauri.conf.json → plugins.updater.endpoints points at the newest release's copy).
// Usage (in the release workflow, after `tauri signer sign <setup.exe>`):
//   TAG=v0.2.0 node scripts/latest-json.mjs tune-0.2.0-setup.exe
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const file = process.argv[2];
const tag = process.env.TAG;
if (!file || !tag) throw new Error('usage: TAG=vX.Y.Z node scripts/latest-json.mjs <setup.exe>');

const entry = {
  // the signature of the very file at `url`; the app checks it with the public key it was built with
  signature: readFileSync(`${file}.sig`, 'utf8').trim(),
  url: `https://github.com/m4hdisa/tune/releases/download/${tag}/${basename(file)}`,
};

writeFileSync(
  'latest.json',
  JSON.stringify(
    {
      version: tag.replace(/^v/, ''),
      notes: `tune ${tag}`,
      pub_date: new Date().toISOString(),
      // the setup passes the updater's NSIS flags straight to the installer inside it
      platforms: { 'windows-x86_64': entry, 'windows-x86_64-nsis': entry },
    },
    null,
    2,
  ),
);
console.log('latest.json written for', tag);
