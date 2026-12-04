import { useEffect, useMemo, useState } from 'react';
import { libraryStore } from '../../lib/library';
import { mixesFor, mixTracks, playlistsFor, type Mix, type PlaylistShelf } from '../../lib/mixes';
import { useStore } from '../../lib/store';
import type { Taste } from '../../lib/taste';
import { useTaste } from '../../lib/tasteStore';
import { errorText, toast } from '../../lib/toast';
import { player, playerStore } from '../../player/player';
import { Cover, EmptyState, PageHeader } from '../components';
import { EntityCard, ShelfSkeleton } from './Browse';
import { IconPause, IconPlay, IconRadio } from '../icons';

/* ───────────────────────── mixes: made from this person's taste ───────────────────────── */

const mixTitle = (m: Mix) => (m.kind === 'daily' ? 'Your Mix' : m.kind === 'now' ? 'Right Now Mix' : `${m.name} Mix`);

function MixCard({ mix, taste }: { mix: Mix; taste: Taste }) {
  const title = mixTitle(mix);
  const [busy, setBusy] = useState(false);
  const current = useStore(playerStore, (s) => s.context === title && s.index >= 0);
  const playing = useStore(playerStore, (s) => s.playing);
  const play = async () => {
    if (current) return player.toggle();
    if (busy) return;
    setBusy(true);
    try {
      player.playTracks(await mixTracks(mix, taste), 0, title);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button className={`mix-card ${busy ? 'busy' : ''} ${current ? 'current' : ''}`} onClick={() => void play()} aria-label={`Play ${title}`}>
      <span className="mix-art">
        {mix.cover.length >= 4 ? (
          <span className="mix-mosaic">
            {mix.cover.slice(0, 4).map((t) => (
              <Cover key={t.id} track={t} size="100%" radius={0} />
            ))}
          </span>
        ) : (
          <Cover track={mix.cover[0]} size="100%" radius={0} className="mix-img" />
        )}
        <span className="blur-veil" aria-hidden />
        <span className="mix-badge" aria-hidden>
          MIX
        </span>
        <span className="mix-title" aria-hidden>
          <span dir="auto">{mix.kind === 'daily' ? 'Your' : mix.name}</span>
          <b>Mix</b>
        </span>
        <span className="mix-play" aria-hidden>
          {busy ? <span className="spinner" /> : current && playing ? <IconPause size={16} /> : <IconPlay size={16} />}
        </span>
      </span>
      <span className="mix-sub" dir="auto">
        {mix.subtitle}
      </span>
    </button>
  );
}

/** YouTube playlists for this taste, in two shelves: for you, and moods. */
function TastePlaylists({ taste }: { taste: Taste }) {
  const [shelves, setShelves] = useState<PlaylistShelf[] | null>(null);
  useEffect(() => {
    if (taste.empty) return;
    let alive = true;
    void playlistsFor(taste).then((s) => alive && setShelves(s));
    return () => {
      alive = false;
    };
  }, [taste.signature]);
  if (taste.empty) return null;
  if (!shelves) {
    return (
      <>
        <ShelfSkeleton kind="cards" />
        <ShelfSkeleton kind="cards" />
      </>
    );
  }
  return (
    <>
      {shelves.map((sh) => (
        <section key={sh.title}>
          <h2 className="section-title">{sh.title}</h2>
          <div className="h-scroll">
            {sh.playlists.map((e) => (
              <EntityCard key={e.path} e={e} />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

function Mixes({ taste }: { taste: Taste | null }) {
  const all = useStore(libraryStore, (s) => s.tracks);
  const mixes = useMemo(() => (taste ? mixesFor(taste, Object.values(all)) : null), [taste, all]);
  return (
    <section>
      <div className="section-row">
        <h2 className="section-title">Mixes For You</h2>
        <span className="dim small">Follows what you play</span>
      </div>
      {!mixes || !taste ? (
        <div className="mix-grid" aria-hidden>
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="skeleton-tile cards" style={{ ['--i' as string]: i }}>
              <span className="skeleton-art" />
              <span className="skeleton-line" />
            </div>
          ))}
        </div>
      ) : !mixes.length ? (
        <EmptyState icon={<IconRadio size={40} />} title="No mixes yet" text="Play or like a few songs and mixes made from your taste show up here." />
      ) : (
        <div className="mix-grid">
          {mixes.map((m) => (
            <MixCard key={m.id} mix={m} taste={taste} />
          ))}
        </div>
      )}
    </section>
  );
}

/** Remix: mixes made from this person's taste, and playlists that fit it. */
export function RadioPage() {
  const taste = useTaste();
  return (
    <div className="page">
      <PageHeader title="Remix" />
      <Mixes taste={taste} />
      {taste && <TastePlaylists taste={taste} />}
    </div>
  );
}
