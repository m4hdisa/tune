import { Capacitor } from '@capacitor/core';

/** Running inside the Android / iOS app built with Capacitor. */
export const isCapacitorApp = () => Capacitor.isNativePlatform();

/** Running inside the desktop app built with Tauri. */
export const isTauriApp = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Any installed native build (no service worker, no "install this app" prompts). */
export const isNativeApp = () => isCapacitorApp() || isTauriApp();
