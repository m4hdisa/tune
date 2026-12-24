// Writes latest.json, the file installed desktop apps read to find updates
// (tauri.conf.json → plugins.updater.endpoints points at the newest release's copy).
// Each argument is <platform>[,<platform>…]=<signed file>; <file>.sig must be next to it.
// Usage (in the release workflow, after signing):
//   TAG=v0.2.0 node scripts/latest-json.mjs windows-x86_64,windows-x86_64-nsis=tune-0.2.0-setup.exe
// A latest.json for the same version in the current folder is added to, not replaced, so the
// Windows and Linux jobs can each put in their own part.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const args = process.argv.slice(2);
const tag = process.env.TAG;
if (!args.length || !tag) throw new Error('usage: TAG=vX.Y.Z node scripts/latest-json.mjs <platform>[,…]=<file> …');

const version = tag.replace(/^v/, '');
const old = existsSync('latest.json') ? JSON.parse(readFileSync('latest.json', 'utf8')) : null;
const platforms = old?.version === version ? { ...old.platforms } : {};

for (const arg of args) {
  const [names, file] = arg.split('=');
  if (!names || !file) throw new Error(`expected <platform>=<file>, got "${arg}"`);
  const entry = {
    // the signature of the very file at `url`; the app checks it with the public key it was built with
    signature: readFileSync(`${file}.sig`, 'utf8').trim(),
    url: `https://github.com/m4hdisa/tune/releases/download/${tag}/${basename(file)}`,
  };
  for (const name of names.split(',')) platforms[name] = entry;
}

writeFileSync('latest.json', JSON.stringify({ version, notes: `tune ${tag}`, pub_date: new Date().toISOString(), platforms }, null, 2));
console.log('latest.json written for', tag, '-', Object.keys(platforms).join(', '));
