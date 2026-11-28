/**
 * Updates from GitHub Releases (github.com/m4hdisa/tune), no server of our own.
 *
 * - Desktop (Tauri): the official updater plugin reads latest.json from the newest
 *   release, checks the update's signature against the public key built into the
 *   app, installs it and restarts.
 * - Android (Capacitor): apps outside Play cannot replace themselves silently, so
 *   the app compares its version with the newest release and offers the APK.
 * - Web / PWA: the service worker already updates itself (see main.tsx).
 */
import { isCapacitorApp, isTauriApp } from './platform';
import { errorText, toast } from './toast';

const REPO = 'm4hdisa/tune';
/** Set by the release workflow from the git tag; "dev" in local builds. */
export const APP_VERSION: string = String(import.meta.env.VITE_APP_VERSION || 'dev').replace(/^v/, '');

/** 1 when a > b, -1 when a < b, 0 when equal ("0.1.10" > "0.1.9"). */
export function compareVersions(a: string, b: string) {
  const pa = a.replace(/^v/, '').split('.').map(Number);
  const pb = b.replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

async function desktopUpdate(manual: boolean) {
  const { check } = await import('@tauri-apps/plugin-updater');
  const update = await check();
  if (!update) {
    if (manual) toast('tune is up to date');
    return;
  }
  toast(
    `Version ${update.version} is ready`,
    {
      label: 'Update',
      run: async () => {
        try {
          toast('Downloading the update…', undefined, 8000);
          await update.downloadAndInstall();
          const { relaunch } = await import('@tauri-apps/plugin-process');
          await relaunch();
        } catch (err) {
          toast(`Update failed: ${errorText(err)}`);
        }
      },
    },
    12000,
  );
}

async function androidUpdate(manual: boolean) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  const release = (await res.json()) as { tag_name: string; assets?: { name: string; browser_download_url: string }[] };
  const apk = release.assets?.find((a) => a.name.endsWith('.apk'));
  if (APP_VERSION === 'dev' || !apk || compareVersions(release.tag_name, APP_VERSION) <= 0) {
    if (manual) toast('tune is up to date');
    return;
  }
  toast(
    `Version ${release.tag_name.replace(/^v/, '')} is available`,
    // opens in the system browser, which downloads the APK; Android then installs it over this one
    { label: 'Download', run: () => window.open(apk.browser_download_url, '_blank') },
    12000,
  );
}

/** Checks once per launch (and on demand from Settings). Silent unless there is something to say. */
export async function checkForUpdates(manual = false) {
  if (!navigator.onLine) {
    if (manual) toast('You are offline');
    return;
  }
  try {
    if (isTauriApp()) await desktopUpdate(manual);
    else if (isCapacitorApp()) await androidUpdate(manual);
    else if (manual) toast('The web app updates itself when you reload');
  } catch (err) {
    if (manual) toast(`Could not check for updates: ${errorText(err)}`);
  }
}
