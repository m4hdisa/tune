import LiquidGlass from 'liquid-glass-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { settingsStore } from '../lib/settings';
import { useStore } from '../lib/store';

/**
 * The "Liquid Glass" theme: wraps a floating control in liquid-glass-react's
 * refracting glass (https://github.com/rdev/liquid-glass-react, MIT).
 *
 * That component is made for one element centred on the page: it places
 * itself at top/left 50% with translate(-50%, -50%) and sizes to its content.
 * So the host here takes the control's normal place and size (from CSS), and
 * the glass is centred inside it at exactly that size.
 *
 * With the Classic glass theme the children render as they are.
 * Refraction shows in Chromium (Chrome, Android, the Windows app); Safari and
 * Firefox get the frosted glass without the bending.
 */
/**
 * The SVG refraction only renders well in Chromium with a mouse: Safari (every iOS browser) cannot combine
 * an SVG filter with a backdrop-filter and draws broken glass, and phones re-run the filter on every scroll
 * frame, which stutters. `userAgentData` exists only in Chromium.
 */
const canRefract = (() => {
  try {
    return 'userAgentData' in navigator && matchMedia('(hover: hover) and (pointer: fine)').matches;
  } catch {
    return false;
  }
})();

export function LiquidSurface({ children, radius, className }: { children: ReactNode; radius: number; className: string }) {
  const liquid = useStore(settingsStore, (s) => s.glassStyle === 'liquid');
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const refract = liquid && canRefract;

  useLayoutEffect(() => {
    const el = host.current;
    if (!refract || !el) return;
    const measure = () =>
      setSize((old) => (old && old.w === el.clientWidth && old.h === el.clientHeight ? old : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [refract]);

  if (!liquid) return <>{children}</>;
  // phones and Safari: the same look made of CSS alone (thin blur, strong colour, a bright lens rim)
  if (!refract) {
    return (
      <div className={`lg-host lg-lite ${className}`} style={{ ['--lg-r' as string]: `${radius}px` }}>
        {children}
      </div>
    );
  }
  return (
    <div ref={host} className={`lg-host ${className}`}>
      {size && size.w > 0 && (
        <LiquidGlass
          // the library measures itself once, on mount: remount when the control changes size so the rim lines up
          key={`${size.w}x${size.h}`}
          cornerRadius={radius}
          padding="0"
          displacementScale={56}
          blurAmount={0.16}
          saturation={170}
          aberrationIntensity={0.6}
          // no mouse-follow stretching: a tab bar should sit still
          elasticity={0}
          style={{ position: 'absolute', top: '50%', left: '50%' }}
        >
          <div className="lg-content" style={{ width: size.w, height: size.h }}>
            {children}
          </div>
        </LiquidGlass>
      )}
    </div>
  );
}
