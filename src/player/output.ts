import { createStore } from '../lib/store';

/**
 * Audio output (speakers, headphones, an HDMI screen…) chosen inside the app, separate from the
 * system's default device: HTMLMediaElement.setSinkId for the plain element and AudioContext.setSinkId
 * when the equalizer is on (player.ts, eq.ts). Chromium (Windows app, desktop browsers) has both;
 * Android's WebView and Safari do not, so there the picker is hidden and the system decides.
 *
 * Chromium hands out the list of outputs with names only after microphone permission was granted once
 * (the same rule as for microphones): before that only "Default" shows, and "Show devices" asks for it.
 * No sound is recorded: the microphone stream is stopped the moment it is granted.
 */

export interface AudioOutput {
  id: string;
  label: string;
}

export const outputSupported =
  typeof HTMLMediaElement !== 'undefined' &&
  'setSinkId' in HTMLMediaElement.prototype &&
  typeof navigator !== 'undefined' &&
  !!navigator.mediaDevices?.enumerateDevices;

/** The outputs we know about; `named` is false until the browser lets us see them (see above). */
export const outputsStore = createStore<{ outputs: AudioOutput[]; named: boolean }>({ outputs: [], named: false });

export async function refreshOutputs() {
  if (!outputSupported) return outputsStore.get();
  const all = await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[]);
  const outs = all.filter((d) => d.kind === 'audiooutput' && d.deviceId);
  const named = outs.some((d) => !!d.label);
  // "default" and "communications" are Windows' own entries that follow the system setting
  const outputs = outs
    .filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications')
    .map((d, i) => ({ id: d.deviceId, label: d.label || `Output ${i + 1}` }));
  outputsStore.set({ outputs, named });
  return outputsStore.get();
}

/** Asks once for the permission that makes Chromium name the outputs, then lists them; the reason when it could not. */
export async function revealOutputs(): Promise<string | null> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
  } catch (e) {
    await refreshOutputs();
    const name = e instanceof DOMException ? e.name : '';
    if (name === 'NotFoundError') return 'This computer has no microphone, and without one Windows does not let the app see the device names. Choose the output in Windows’ sound settings instead.';
    if (name === 'NotAllowedError') return 'Permission was refused. Allow it (Windows Settings → Privacy → Microphone) and try again.';
    return 'Could not list the devices.';
  }
  await refreshOutputs();
  return null;
}

if (outputSupported) {
  navigator.mediaDevices.addEventListener?.('devicechange', () => void refreshOutputs());
}
