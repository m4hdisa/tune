import { useEffect, useState } from 'react';
import { settingsStore, updateSettings } from '../lib/settings';
import { useStore } from '../lib/store';
import { outputsStore, outputSupported, refreshOutputs, revealOutputs } from '../player/output';
import { closeSheet, MenuItem, openSheet } from './components';
import { IconCheck, IconHeadphones, IconVolumeHigh } from './icons';

/** The picked output's name, for Settings and the button's tooltip. */
export function useOutputName(): string {
  const id = useStore(settingsStore, (s) => s.audioOutput ?? '');
  const label = useStore(settingsStore, (s) => s.audioOutputLabel ?? '');
  const outputs = useStore(outputsStore, (s) => s.outputs);
  if (!id) return 'System default';
  return outputs.find((o) => o.id === id)?.label || label || 'Chosen device';
}

/** The list of outputs, in a sheet: System default, then every speaker / headphone the browser shows. */
function OutputList() {
  const { outputs, named } = useStore(outputsStore);
  const current = useStore(settingsStore, (s) => s.audioOutput ?? '');
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    void refreshOutputs();
  }, []);

  const pick = (id: string, label: string) => {
    updateSettings({ audioOutput: id, audioOutputLabel: label });
    closeSheet();
  };

  return (
    <div className="stack output-list">
      <MenuItem
        icon={current ? <IconVolumeHigh size={20} /> : <IconCheck size={20} />}
        label="System default (follows Windows)"
        onClick={() => pick('', '')}
      />
      {named &&
        outputs.map((o) => (
          <MenuItem key={o.id} icon={current === o.id ? <IconCheck size={20} /> : <IconHeadphones size={20} />} label={o.label} onClick={() => pick(o.id, o.label)} />
        ))}
      {!named && (
        <div className="output-reveal">
          <p className="dim">
            To list your speakers and headphones by name, the app needs microphone permission once. Nothing is recorded: it only
            unlocks the device names.
          </p>
          <button
            className="btn"
            disabled={asking}
            onClick={async () => {
              setAsking(true);
              setProblem(await revealOutputs());
              setAsking(false);
            }}
          >
            <IconHeadphones size={16} /> {asking ? 'Waiting…' : 'Show devices'}
          </button>
          {problem && <p className="dim">{problem}</p>}
        </div>
      )}
    </div>
  );
}

export function openOutputPicker() {
  openSheet(<OutputList />, 'Play on');
}

/** Small button beside the volume slider. Hidden where outputs cannot be chosen (Android, iPhone). */
export function OutputButton() {
  const name = useOutputName();
  const custom = useStore(settingsStore, (s) => !!s.audioOutput);
  if (!outputSupported) return null;
  return (
    <button className={`icon-btn subtle ${custom ? 'active' : ''}`} aria-label={`Audio output: ${name}`} title={`Playing on: ${name}`} onClick={openOutputPicker}>
      <IconHeadphones size={18} />
    </button>
  );
}
