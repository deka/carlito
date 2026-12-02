import { ipcMain, session } from 'electron';
import { IPC } from '@shared/ipc';
import type { SpeechTranscribeRequest, SpeechTranscribeResult } from '@shared/speech-types';
import { loadUserConfig } from '../config/user-config';
import { transcribe } from '../speech/transcribe';

/** The transcription running for each window, by `webContents.id`. */
const running = new Map<number, AbortController>();

export function registerSpeechHandlers(): void {
  ipcMain.handle(
    IPC.speechTranscribe,
    async (event, request: SpeechTranscribeRequest): Promise<SpeechTranscribeResult> => {
      // The program comes from the settings only, never from the renderer.
      const config = loadUserConfig().speech;
      if (!config) return { ok: false, error: 'No speech-to-text command in the settings' };
      if (!(request?.wav instanceof Uint8Array) || request.wav.byteLength === 0)
        return { ok: false, error: 'No audio' };
      const { sender } = event;
      // Read once: the window may be gone by the time this ends.
      const windowId = sender.id;
      // A window only needs its latest transcription: a newer one (the final text, or a
      // fresher preview) stops the one in progress instead of queuing behind it.
      running.get(windowId)?.abort();
      const abort = new AbortController();
      running.set(windowId, abort);
      const onDestroyed = () => abort.abort();
      sender.once('destroyed', onDestroyed);
      try {
        return { ok: true, text: await transcribe(config, request.wav, abort.signal) };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      } finally {
        sender.off('destroyed', onDestroyed);
        if (running.get(windowId) === abort) running.delete(windowId);
      }
    },
  );
}

/**
 * Microphone only, for the app's own page, and only once dictation is set up; no camera.
 * Every other permission keeps Electron's default (granted), which the clipboard relies on.
 * Call after `app.whenReady()`.
 */
export function installMediaPermissionHandler(): void {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    if (permission !== 'media') {
      callback(true);
      return;
    }
    const mediaTypes = 'mediaTypes' in details ? (details.mediaTypes ?? []) : [];
    callback(
      details.isMainFrame &&
        mediaTypes.length > 0 &&
        mediaTypes.every((type) => type === 'audio') &&
        loadUserConfig().speech !== null,
    );
  });
}
