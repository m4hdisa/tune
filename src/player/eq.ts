import type { EqPreset } from '../lib/types';

export const EQ_BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_LIMIT = 12;

export const EQ_PRESETS: EqPreset[] = [
  { name: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: 'Bass', gains: [7, 6, 5, 3, 1, 0, 0, 0, 0, 0] },
  { name: 'Treble', gains: [0, 0, 0, 0, 0, 1, 3, 5, 6, 7] },
  { name: 'Vocal', gains: [-2, -2, -1, 1, 3, 4, 4, 2, 0, -1] },
  { name: 'Rock', gains: [5, 4, 2, 0, -1, -1, 1, 3, 4, 5] },
  { name: 'Pop', gains: [-1, 1, 3, 4, 3, 1, 0, -1, -1, -1] },
  { name: 'Jazz', gains: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3] },
  { name: 'Classical', gains: [4, 3, 2, 1, -1, -1, 0, 2, 3, 4] },
];

/**
 * 10-band equalizer on the Web Audio API.
 *
 * Note: once an <audio> element is routed through an AudioContext it can
 * never be un-routed, so the graph is only built the first time the user turns
 * the EQ on. On iOS a running AudioContext may pause when the app goes to the
 * background, which is why the EQ is off by default.
 */
export class Equalizer {
  private ctx: AudioContext | null = null;
  private filters: BiquadFilterNode[] = [];
  private preamp: GainNode | null = null;
  private gains = new Array(10).fill(0);
  private enabled = false;
  private sink = '';

  constructor(private readonly audio: HTMLAudioElement) {}

  get isBuilt() {
    return !!this.ctx;
  }

  private build() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) throw new Error('Web Audio is not supported in this browser');
    const ctx = new Ctx();
    const source = ctx.createMediaElementSource(this.audio);
    this.preamp = ctx.createGain();
    this.filters = EQ_BANDS.map((freq, i) => {
      const f = ctx.createBiquadFilter();
      f.type = i === 0 ? 'lowshelf' : i === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking';
      f.frequency.value = freq;
      f.Q.value = 1.41;
      return f;
    });
    let node: AudioNode = source;
    node.connect(this.preamp);
    node = this.preamp;
    for (const f of this.filters) {
      node.connect(f);
      node = f;
    }
    node.connect(ctx.destination);
    this.ctx = ctx;
    if (this.sink) this.applySink();
  }

  /** Where the equalized sound goes: the element's own output is not used once it is routed here. */
  setSink(id: string) {
    this.sink = id;
    this.applySink();
  }

  private applySink() {
    const ctx = this.ctx as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (ctx?.setSinkId) void ctx.setSinkId(this.sink).catch(() => ctx.setSinkId!('').catch(() => undefined));
  }

  private apply() {
    if (!this.ctx) return;
    const active = this.enabled ? this.gains : this.gains.map(() => 0);
    const t = this.ctx.currentTime;
    this.filters.forEach((f, i) => f.gain.setTargetAtTime(active[i], t, 0.02));
    // headroom so boosts do not clip
    const maxBoost = Math.max(0, ...active);
    this.preamp?.gain.setTargetAtTime(Math.pow(10, -maxBoost / 2 / 20), t, 0.02);
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (on) this.build();
    this.apply();
  }

  setGains(gains: number[]) {
    this.gains = gains.map((g) => Math.max(-EQ_LIMIT, Math.min(EQ_LIMIT, g)));
    this.apply();
  }

  /** Must be called from a user gesture (play) — browsers start contexts suspended. */
  resume() {
    if (this.ctx?.state === 'suspended') void this.ctx.resume();
  }
}
