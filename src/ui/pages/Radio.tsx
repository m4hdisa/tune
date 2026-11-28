import { useEffect, useState } from 'react';
import { kvGet, kvSet } from '../../lib/db';
import { useStore } from '../../lib/store';
import type { Track } from '../../lib/types';
import { player, playerStore } from '../../player/player';
import { getSources } from '../../sources/registry';
import { Cover, EmptyState, PageHeader } from '../components';
import { useOnline } from '../hooks';
import { IconPause, IconPlay, IconRadio } from '../icons';

interface Shelf {
  title: string;
  tracks: Track[];
}

const CACHE_KEY = 'radio:shelves:v2';

/** Religious / sermon stations are not music; the country part ("Islamic Republic Of Iran") is not checked. */
const NOT_MUSIC = /\b(quran|qur'?an|islam\w*|sermons?|bible|church|gospel|koran)\b|قرآن/i;
const isMusicStation = (t: Track) => !NOT_MUSIC.test(`${t.title} ${t.artist.split(' · ').slice(1).join(' ')}`);
let memo: Shelf[] | null = null;

/** Radio shelves from the radio source, Persian first; cached so the page opens instantly and offline. */
function useRadioShelves() {
  const [shelves, setShelves] = useState<Shelf[] | null>(memo);
  const online = useOnline();
  useEffect(() => {
    let alive = true;
    void (async () => {
      if (!memo) {
        const saved = await kvGet<Shelf[]>(CACHE_KEY);
        if (saved?.length && alive) setShelves(saved);
      }
      const radio = getSources().find((s) => s.kind === 'radio');
      if (!radio?.browse || !online) {
        if (alive) setShelves((s) => s ?? []);
        return;
      }
      const fresh = (await radio.browse().catch(() => []))
        .map((s) => ({ ...s, tracks: s.tracks.filter(isMusicStation) }))
        .filter((s) => s.tracks.length);
      fresh.sort((a, b) => Number(/persian/i.test(b.title)) - Number(/persian/i.test(a.title)));
      if (!fresh.length) {
        if (alive) setShelves((s) => s ?? []);
        return;
      }
      memo = fresh;
      void kvSet(CACHE_KEY, fresh);
      if (alive) setShelves(fresh);
    })();
    return () => {
      alive = false;
    };
  }, [online]);
  return shelves;
}

const stationName = (t: Track) => t.title.replace(/\s*\((?:https? stream|[^)]*stream)\)\s*/i, '');

function StationTile({ station, onPlay }: { station: Track; onPlay: () => void }) {
  const current = useStore(playerStore, (s) => s.queue[s.index]?.id === station.id);
  const playing = useStore(playerStore, (s) => s.playing);
  const live = current && playing;
  return (
    <button
      className={`station ${current ? 'current' : ''}`}
      aria-pressed={live}
      onClick={() => (current ? player.toggle() : onPlay())}
    >
      <span className="station-art">
        <Cover track={station} size="100%" radius={999} />
        <span className="station-play" aria-hidden>
          {live ? <IconPause size={18} /> : <IconPlay size={18} />}
        </span>
      </span>
      <span className="station-text">
        <span className="station-name" dir="auto">
          {stationName(station)}
        </span>
        <span className="station-sub" dir="auto">
          {live ? <span className="station-live">Live now</span> : station.artist}
        </span>
      </span>
    </button>
  );
}

export function RadioPage() {
  const shelves = useRadioShelves();

  return (
    <div className="page">
      <PageHeader title="Radio" />
      {shelves === null ? (
        <div className="station-grid">
          {Array.from({ length: 12 }, (_, i) => (
            <div key={i} className="station skeleton" style={{ ['--i' as string]: i }}>
              <span className="station-art" />
              <span className="station-text">
                <span className="skeleton-line" />
                <span className="skeleton-line short" />
              </span>
            </div>
          ))}
        </div>
      ) : !shelves.length ? (
        <EmptyState
          icon={<IconRadio size={40} />}
          title="No stations right now"
          text="Radio needs a connection the first time. Stations you have loaded before show up here offline."
        />
      ) : (
        shelves.map((shelf) => (
          <section key={shelf.title}>
            <div className="section-row">
              <h2 className="section-title">{shelf.title}</h2>
              <span className="dim small">{shelf.tracks.length} stations</span>
            </div>
            <div className="station-grid">
              {shelf.tracks.map((st, i) => (
                <StationTile key={st.id} station={st} onPlay={() => player.playTracks(shelf.tracks, i, shelf.title)} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
