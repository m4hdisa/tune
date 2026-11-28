// Generates a small demo catalog (synthesized tunes + SVG covers) in public/demo/
// so the "Remote catalog" source and offline downloads can be tested without
// real music. Usage: npm run demo
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const outDir = fileURLToPath(new URL('../public/demo/', import.meta.url));
mkdirSync(outDir, { recursive: true });

const RATE = 22050;
const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12); // MIDI -> Hz

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(Math.max(-1, Math.min(1, s)) * 32767 | 0, i * 2));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** Simple arpeggio over a chord progression with a soft pluck envelope. */
function tune({ chords, bpm, seconds, wave }) {
  const out = new Float32Array(RATE * seconds);
  const step = 60 / bpm / 2; // eighth notes
  const stepsPerChord = 8;
  let t = 0, i = 0;
  while (t < seconds) {
    const chord = chords[Math.floor(i / stepsPerChord) % chords.length];
    const note = chord[[0, 1, 2, 1, 3, 1, 2, 1][i % 8] % chord.length];
    const f = NOTE(note);
    const start = Math.floor(t * RATE);
    const len = Math.floor(step * 1.8 * RATE);
    for (let k = 0; k < len && start + k < out.length; k++) {
      const tt = k / RATE;
      const env = Math.exp(-tt * 5) * Math.min(1, tt * 200);
      const ph = 2 * Math.PI * f * tt;
      const s = wave === 'square' ? Math.sign(Math.sin(ph)) * 0.35 : wave === 'tri' ? (2 / Math.PI) * Math.asin(Math.sin(ph)) : Math.sin(ph);
      out[start + k] += s * env * 0.28;
    }
    // bass on chord change
    if (i % stepsPerChord === 0) {
      const bf = NOTE(chord[0] - 12);
      const blen = Math.floor(step * stepsPerChord * RATE);
      for (let k = 0; k < blen && start + k < out.length; k++) {
        const tt = k / RATE;
        out[start + k] += Math.sin(2 * Math.PI * bf * tt) * Math.exp(-tt * 1.2) * 0.3;
      }
    }
    t += step;
    i++;
  }
  // fade out
  for (let k = 0; k < RATE; k++) out[out.length - 1 - k] *= k / RATE;
  return out;
}

const tracks = [
  { id: 'demo-1', title: 'Glass Harbor', artist: 'Demo Ensemble', album: 'Evon Demos', bpm: 96, wave: 'sine', hue: 340,
    chords: [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 65]] },
  { id: 'demo-2', title: 'Night Bus', artist: 'Demo Ensemble', album: 'Evon Demos', bpm: 112, wave: 'tri', hue: 210,
    chords: [[62, 65, 69, 72], [58, 62, 65, 69], [60, 64, 67, 70], [57, 61, 64, 67]] },
  { id: 'demo-3', title: 'Paper Planes', artist: 'Synth Club', album: 'Evon Demos', bpm: 128, wave: 'square', hue: 150,
    chords: [[64, 67, 71, 74], [60, 64, 67, 71], [62, 66, 69, 72], [59, 62, 66, 69]] },
];

const SECONDS = 24;
const manifest = { name: 'Demo catalog', description: 'Synthesized demo tracks for testing.', tracks: [] };

for (const t of tracks) {
  writeFileSync(outDir + `${t.id}.wav`, wav(tune({ chords: t.chords, bpm: t.bpm, seconds: SECONDS, wave: t.wave })));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="hsl(${t.hue} 80% 62%)"/><stop offset="1" stop-color="hsl(${(t.hue + 60) % 360} 70% 30%)"/></linearGradient></defs>
<rect width="400" height="400" fill="url(#g)"/>
<circle cx="200" cy="200" r="120" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="2"/>
<circle cx="200" cy="200" r="80" fill="none" stroke="rgba(255,255,255,.25)" stroke-width="2"/>
<text x="30" y="360" font-family="Helvetica, Arial, sans-serif" font-size="34" font-weight="700" fill="#fff">${t.title}</text>
</svg>`;
  writeFileSync(outDir + `${t.id}.svg`, svg);
  manifest.tracks.push({
    id: t.id, title: t.title, artist: t.artist, album: t.album, duration: SECONDS,
    url: `${t.id}.wav`, artwork: `${t.id}.svg`,
  });
}

writeFileSync(outDir + 'manifest.json', JSON.stringify(manifest, null, 2));
console.log('Demo catalog written to', outDir);
