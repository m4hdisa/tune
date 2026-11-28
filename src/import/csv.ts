import type { TrackMeta } from '../lib/types';

/**
 * Reads playlists exported as CSV (Exportify, TuneMyMusic, Soundiiz, …) or
 * plain text with one "Artist - Title" per line. Column names are detected
 * loosely, so most exporters work without configuration.
 */

function detectDelimiter(text: string) {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const counts = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length] as const);
  return counts.sort((a, b) => b[1] - a[1])[0][0];
}

/** RFC 4180 parser (quoted fields, escaped quotes, newlines inside quotes). */
export function parseCsv(text: string, delimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

const COLUMN_PATTERNS: Record<keyof Omit<TrackMeta, 'artwork'>, RegExp[]> = {
  title: [/^track ?name$/i, /^song ?name$/i, /^title$/i, /^track$/i, /^song$/i, /^name$/i],
  artist: [/^artist ?name\(?s?\)?$/i, /^artists?$/i, /^artist ?names?$/i, /^performer$/i],
  album: [/^album ?name$/i, /^album$/i],
  duration: [/^duration ?\(ms\)$/i, /^duration_?ms$/i, /^duration$/i, /^length$/i, /^time$/i],
  isrc: [/^isrc$/i],
};

function findColumn(header: string[], patterns: RegExp[]) {
  for (const p of patterns) {
    const i = header.findIndex((h) => p.test(h.trim()));
    if (i >= 0) return i;
  }
  return -1;
}

function parseDuration(value: string, header: string): number | undefined {
  const v = value.trim();
  if (!v) return undefined;
  if (/^\d+:\d{1,2}(:\d{1,2})?$/.test(v)) {
    return v.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  // milliseconds if the header says so, or the number is too large to be seconds
  return /ms/i.test(header) || n > 10_000 ? n / 1000 : n;
}

/** "Artist - Title" per line (also accepts "Title by Artist"). */
export function parseTextList(text: string): TrackMeta[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*\d+[.)]\s*/, '').trim())
    .filter(Boolean)
    .map((line) => {
      const dash = line.split(/\s+[-–—]\s+/);
      if (dash.length >= 2) return { artist: dash[0].trim(), title: dash.slice(1).join(' - ').trim() };
      const by = /^(.*)\s+by\s+(.*)$/i.exec(line);
      if (by) return { title: by[1].trim(), artist: by[2].trim() };
      return { title: line, artist: '' };
    });
}

export function parsePlaylistFile(text: string): { tracks: TrackMeta[]; format: string } {
  const clean = text.replace(/^﻿/, '');
  const rows = parseCsv(clean);
  if (rows.length >= 2 && rows[0].length >= 2) {
    const header = rows[0];
    const col = {
      title: findColumn(header, COLUMN_PATTERNS.title),
      artist: findColumn(header, COLUMN_PATTERNS.artist),
      album: findColumn(header, COLUMN_PATTERNS.album),
      duration: findColumn(header, COLUMN_PATTERNS.duration),
      isrc: findColumn(header, COLUMN_PATTERNS.isrc),
    };
    if (col.title >= 0) {
      const tracks = rows
        .slice(1)
        .map((r) => ({
          title: (r[col.title] ?? '').trim(),
          artist: col.artist >= 0 ? (r[col.artist] ?? '').trim() : '',
          album: col.album >= 0 ? (r[col.album] ?? '').trim() || undefined : undefined,
          duration: col.duration >= 0 ? parseDuration(r[col.duration] ?? '', header[col.duration]) : undefined,
          isrc: col.isrc >= 0 ? (r[col.isrc] ?? '').trim() || undefined : undefined,
        }))
        .filter((t) => t.title);
      return { tracks, format: 'CSV' };
    }
  }
  return { tracks: parseTextList(clean), format: 'Text list' };
}
