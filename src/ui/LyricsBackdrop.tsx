import type { CSSProperties } from 'react';
import { useCoverPalette } from '../lib/color';
import type { LyricsBackground } from '../lib/types';

export const LYRICS_BACKGROUNDS: { value: LyricsBackground; label: string }[] = [
  { value: 'fluid', label: 'Fluid' },
  { value: 'mesh', label: 'Mesh' },
  { value: 'aurora', label: 'Aurora' },
  { value: 'waves', label: 'Waves' },
  { value: 'cover', label: 'Cover' },
];

/**
 * The lyrics page background: an abstract gradient made of the cover's own colours, moving slowly.
 * The colours are registered CSS properties, so when the song changes they glide to the new cover.
 * "cover" draws nothing here: the blurred artwork behind the player shows instead.
 */
export function LyricsBackdrop({ art, style }: { art: string | null; style: LyricsBackground }) {
  const colors = useCoverPalette(art);
  if (style === 'cover' || !colors) return null;
  const vars = Object.fromEntries(colors.map((c, i) => [`--c${i + 1}`, c])) as CSSProperties;
  return (
    <div className={`lyrics-bg lbg-${style}`} style={vars} aria-hidden="true">
      {style === 'fluid' && (
        <>
          <i className="lbg-blob b1" />
          <i className="lbg-blob b2" />
          <i className="lbg-blob b3" />
          <i className="lbg-blob b4" />
          <i className="lbg-blob b5" />
        </>
      )}
      {style === 'mesh' && (
        <>
          <i className="lbg-mesh m1" />
          <i className="lbg-mesh m2" />
        </>
      )}
      {style === 'aurora' && (
        <>
          <i className="lbg-aurora a1" />
          <i className="lbg-aurora a2" />
        </>
      )}
      {style === 'waves' && (
        <>
          <i className="lbg-wave w1" />
          <i className="lbg-wave w2" />
          <i className="lbg-wave w3" />
        </>
      )}
      <i className="lbg-shade" />
    </div>
  );
}
