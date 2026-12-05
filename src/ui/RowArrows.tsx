import { useEffect, useRef, useState } from 'react';
import { useMediaQuery } from './hooks';
import { IconChevronLeftBold, IconChevronRightBold } from './icons';

/**
 * ‹ › buttons over the sideways rows (every `.h-scroll`: Your Top Songs, artists, shelves…) while the
 * mouse is over one. A mouse wheel only scrolls the page and the rows hide their scrollbar, so with a
 * mouse they could not be scrolled at all. One overlay for the whole app, placed over whichever row the
 * pointer is on, so no row component needs to know about it. Touch screens swipe as before (not shown there).
 */
export function RowArrows() {
  const mouse = useMediaQuery('(hover: hover) and (pointer: fine)');
  const [row, setRow] = useState<HTMLElement | null>(null);
  const [box, setBox] = useState<{ top: number; left: number; right: number; start: boolean; end: boolean } | null>(null);
  const hide = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!mouse) return;
    const onOver = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      window.clearTimeout(hide.current);
      if (el?.closest('.row-arrow')) return;
      const r = el?.closest<HTMLElement>('.h-scroll') ?? null;
      if (r) setRow(r);
      else hide.current = window.setTimeout(() => setRow(null), 120);
    };
    document.addEventListener('mouseover', onOver);
    return () => {
      document.removeEventListener('mouseover', onOver);
      window.clearTimeout(hide.current);
    };
  }, [mouse]);

  useEffect(() => {
    if (!row) {
      setBox(null);
      return;
    }
    const update = () => {
      if (!row.isConnected) return setRow(null);
      const max = row.scrollWidth - row.clientWidth;
      if (max < 4) return setBox(null);
      const r = row.getBoundingClientRect();
      // a little above the middle: on the covers rather than on their captions
      const x = Math.abs(row.scrollLeft);
      setBox({ top: r.top + r.height * 0.42, left: r.left, right: r.right, start: x > 4, end: x < max - 4 });
    };
    update();
    window.addEventListener('scroll', update, true); // the row's own scroll and the page's
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [row]);

  if (!mouse || !row || !box) return null;
  const go = (dir: 1 | -1) => row.scrollBy({ left: dir * row.clientWidth * 0.85, behavior: 'smooth' });
  return (
    <>
      {box.start && (
        <button className="row-arrow" style={{ top: box.top, left: box.left + 12 }} aria-label="Scroll left" onClick={() => go(-1)}>
          <IconChevronLeftBold size={18} />
        </button>
      )}
      {box.end && (
        <button className="row-arrow" style={{ top: box.top, left: box.right - 12 - 38 }} aria-label="Scroll right" onClick={() => go(1)}>
          <IconChevronRightBold size={18} />
        </button>
      )}
    </>
  );
}
