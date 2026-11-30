import type { LanguageCode, VoiceStatus } from '../../../shared/types';
import { rms, VoiceActivityDetector } from '../../../shared/vad';
import { api, errorMessage, type AuthAs } from '../lib/api';
import type { Availability, CaptureHandlers, SpeakOutcome, SpeechCapture, SpeechInputProvider, SpeechOutputProvider } from './types';

function pickMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return null;
}

/**
 * Mono speech capture tuned for recognition: echo cancellation, noise suppression
 * and automatic gain where the browser supports them, 16 kHz requested (browsers
 * may record at their native rate; Sarvam accepts either).
 */
const SPEECH_CONSTRAINTS: MediaTrackConstraints = {
  channelCount: 1,
  sampleRate: { ideal: 16000 },
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

/**
 * Watches microphone level with Web Audio and reports VAD events. Returns a stop
 * function. Without Web Audio support it does nothing and recording works as before.
 */
function watchVoiceActivity(stream: MediaStream, onEvent: (e: 'end-of-speech' | 'no-speech') => void): { stop(): void; vad: VoiceActivityDetector | null } {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return { stop() {}, vad: null };
  const ctx = new Ctx();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  const vad = new VoiceActivityDetector();
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    const e = vad.push(rms(buf), performance.now());
    if (e === 'end-of-speech' || e === 'no-speech') onEvent(e);
  }, 50);
  return { stop: () => { clearInterval(timer); void ctx.close().catch(() => {}); }, vad };
}

/** Records up to `maxSeconds` with MediaRecorder and sends it to the server, which calls Sarvam Saaras v4. */
export class SarvamSpeechInput implements SpeechInputProvider {
  readonly name = 'sarvam' as const;
  readonly label = 'Sarvam Saaras v4';
  constructor(private readonly as: AuthAs) {}

  availability(): Availability {
    if (!navigator.mediaDevices?.getUserMedia) return { ok: false, reason: 'Microphone access is not available in this browser.' };
    if (!pickMime()) return { ok: false, reason: 'This browser cannot record audio.' };
    return { ok: true };
  }

  start(language: LanguageCode, handlers: CaptureHandlers, maxSeconds: number): SpeechCapture {
    let recorder: MediaRecorder | null = null;
    let stream: MediaStream | null = null;
    let cancelled = false;
    let startedAt = 0;
    const chunks: Blob[] = [];
    let limit: ReturnType<typeof setTimeout>;
    let watcher: ReturnType<typeof watchVoiceActivity> | null = null;
    let noSpeech = false;
    const mime = pickMime()!;

    const cleanup = () => { clearTimeout(limit); watcher?.stop(); stream?.getTracks().forEach((t) => t.stop()); };

    navigator.mediaDevices.getUserMedia({ audio: SPEECH_CONSTRAINTS }).then((s) => {
      stream = s;
      if (cancelled) { cleanup(); handlers.onEnd(); return; }
      // Stop automatically after the shopper finishes speaking; never upload a silent recording.
      watcher = watchVoiceActivity(s, (e) => {
        if (e === 'no-speech') noSpeech = true;
        if (recorder?.state === 'recording') recorder.stop();
      });
      recorder = new MediaRecorder(s, { mimeType: mime });
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = async () => {
        cleanup();
        if (cancelled) { handlers.onEnd(); return; }
        const seconds = (performance.now() - startedAt) / 1000;
        const blob = new Blob(chunks, { type: mime.split(';')[0] });
        if (blob.size === 0) { handlers.onError('No audio was captured.'); handlers.onEnd(); return; }
        if (noSpeech || watcher?.vad?.silentThroughout) {
          handlers.onError('No speech was detected. Check the microphone and try again, or type instead.');
          handlers.onEnd();
          return;
        }
        handlers.onInterim?.('Transcribing…');
        try {
          // The speaker's chosen language is sent so Saaras does not have to guess it.
          const result = await api<{ transcript: string; languageCode: LanguageCode | null }>(
            `/voice/transcribe?language=${encodeURIComponent(language)}`,
            { method: 'POST', raw: blob, as: this.as, headers: { 'x-recording-seconds': seconds.toFixed(1) } },
          );
          if (!result.transcript) handlers.onError('Nothing was recognised. Please try again or type instead.');
          else handlers.onFinal({ text: result.transcript, language: result.languageCode });
        } catch (e) {
          handlers.onError(errorMessage(e));
        }
        handlers.onEnd();
      };
      startedAt = performance.now();
      recorder.start();
      handlers.onInterim?.('');
      limit = setTimeout(() => recorder?.state === 'recording' && recorder.stop(), maxSeconds * 1000);
    }).catch((err: unknown) => {
      const denied = err instanceof DOMException && err.name === 'NotAllowedError';
      handlers.onError(denied ? 'Microphone permission was denied.' : 'Could not open the microphone.');
      handlers.onEnd();
    });

    return {
      stop: () => { if (recorder?.state === 'recording') recorder.stop(); },
      cancel: () => { cancelled = true; if (recorder?.state === 'recording') recorder.stop(); else cleanup(); },
    };
  }
}

/** Plays Bulbul v4 Flash audio synthesised on the server. */
export class SarvamSpeechOutput implements SpeechOutputProvider {
  readonly name = 'sarvam' as const;
  private audio: HTMLAudioElement | null = null;
  constructor(private readonly as: AuthAs) {}

  async availability(): Promise<Availability> { return { ok: true }; }

  async speak(text: string, language: LanguageCode): Promise<SpeakOutcome> {
    try {
      const res = await api<{ audios: string[]; mimeType: string }>('/voice/speak', { body: { text, language }, as: this.as });
      for (const b64 of res.audios) {
        this.cancel();
        this.audio = new Audio(`data:${res.mimeType};base64,${b64}`);
        await new Promise<void>((resolve, reject) => {
          this.audio!.onended = () => resolve();
          this.audio!.onerror = () => reject(new Error('Audio playback failed'));
          this.audio!.play().catch(reject);
        });
      }
      return { ok: true, provider: 'sarvam' };
    } catch (e) {
      return { ok: false, provider: 'sarvam', reason: errorMessage(e) };
    }
  }

  cancel() { if (this.audio) { this.audio.pause(); this.audio = null; } }
}

export type { VoiceStatus };
