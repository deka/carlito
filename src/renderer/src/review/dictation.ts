/** Records the microphone as 16 kHz mono 16-bit WAV, the format speech models expect. */

const sampleRate = 16_000;

export interface Recording {
  /** Everything said so far, as WAV bytes; the recording goes on. */
  snapshot: () => Uint8Array;
  /** Seconds recorded so far. */
  seconds: () => number;
  /** Stops and returns the WAV bytes; releases the microphone. */
  stop: () => Uint8Array;
  /** Stops and drops what was said; releases the microphone. */
  cancel: () => void;
}

export async function startRecording(): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const chunks: Float32Array[] = [];
  let length = 0;
  let context: AudioContext | null = null;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    stream.getTracks().forEach((track) => track.stop());
    void context?.close().catch(() => undefined);
  };
  try {
    // Raw samples rather than a MediaRecorder file, so what was said so far can be read at any time.
    context = new AudioContext({ sampleRate });
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(2048, 1, 1);
    processor.onaudioprocess = (event) => {
      const samples = new Float32Array(event.inputBuffer.getChannelData(0));
      chunks.push(samples);
      length += samples.length;
    };
    // A processor only runs when it leads to the speakers; the gain keeps it silent.
    const mute = context.createGain();
    mute.gain.value = 0;
    source.connect(processor);
    processor.connect(mute);
    mute.connect(context.destination);
    if (context.state === 'suspended') await context.resume();
  } catch (error) {
    release();
    throw error;
  }
  const rate = context.sampleRate;
  const wav = () => {
    if (length === 0) throw new Error('Nothing was recorded');
    const samples = new Float32Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      samples.set(chunk, offset);
      offset += chunk.length;
    }
    return encodeWav(rate === sampleRate ? samples : resample(samples, rate));
  };

  return {
    snapshot: wav,
    seconds: () => length / rate,
    stop: () => {
      release();
      return wav();
    },
    cancel: release,
  };
}

/** Linear resampling, in case the audio device would not run at 16 kHz. */
function resample(samples: Float32Array, from: number): Float32Array {
  const ratio = from / sampleRate;
  const out = new Float32Array(Math.max(1, Math.floor(samples.length / ratio)));
  for (let i = 0; i < out.length; i++) {
    const position = i * ratio;
    const index = Math.floor(position);
    const next = samples[Math.min(index + 1, samples.length - 1)];
    out[i] = samples[index] + (next - samples[index]) * (position - index);
  }
  return out;
}

function encodeWav(samples: Float32Array): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return bytes;
}

/** Text to insert after `before`: a space between words, none at a line start. */
export function joinDictated(before: string, text: string): string {
  return before.length === 0 || /\s$/.test(before) ? text : ` ${text}`;
}
