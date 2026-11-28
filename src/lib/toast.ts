import { createStore } from './store';

export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}

export const toastStore = createStore<Toast[]>([]);
let next = 1;

export function toast(text: string, action?: Toast['action'], ms = 3500) {
  const id = next++;
  toastStore.set((t) => [...t.slice(-2), { id, text, action }]);
  setTimeout(() => toastStore.set((t) => t.filter((x) => x.id !== id)), action ? ms * 2 : ms);
}

export function errorText(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}
