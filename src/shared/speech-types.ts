/** A dictated comment: 16 kHz mono 16-bit WAV bytes. */
export interface SpeechTranscribeRequest {
  wav: Uint8Array;
}

export type SpeechTranscribeResult = { ok: true; text: string } | { ok: false; error: string };
