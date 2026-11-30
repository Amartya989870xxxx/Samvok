import { describe, expect, it } from 'vitest';
import { rms, VoiceActivityDetector } from '../../shared/vad';

function feed(vad: VoiceActivityDetector, levels: [level: number, ms: number][]) {
  let t = 0;
  const events: string[] = [];
  for (const [level, ms] of levels) {
    for (let i = 0; i < ms; i += 50) { const e = vad.push(level, t); if (e !== 'none') events.push(`${e}@${t}`); t += 50; }
  }
  return events;
}

describe('voice activity detector', () => {
  it('detects speech then stops after the silence window', () => {
    const vad = new VoiceActivityDetector();
    const events = feed(vad, [[0.004, 400], [0.12, 1500], [0.004, 2000]]);
    expect(events[0]).toMatch(/^speech-start/);
    expect(events[1]).toMatch(/^end-of-speech/);
    expect(vad.heardSpeech).toBe(true);
  });

  it('does not end on a short pause between words', () => {
    const vad = new VoiceActivityDetector();
    const events = feed(vad, [[0.004, 400], [0.1, 800], [0.004, 600], [0.1, 800]]);
    expect(events.filter((e) => e.startsWith('end-of-speech'))).toEqual([]);
  });

  it('adapts to steady background noise (fan, street) instead of treating it as speech', () => {
    const vad = new VoiceActivityDetector();
    const events = feed(vad, [[0.015, 3000]]);
    expect(events).toEqual([]);
    expect(feed(vad, [[0.09, 600]])[0]).toMatch(/^speech-start/);
  });

  it('reports a silent (muted) microphone so nothing is uploaded', () => {
    const vad = new VoiceActivityDetector();
    const events = feed(vad, [[0.0005, 7000]]);
    expect(events).toEqual(['no-speech@6000']);
    expect(vad.silentThroughout).toBe(true);
  });

  it('still hears someone who starts talking immediately', () => {
    const vad = new VoiceActivityDetector();
    const events = feed(vad, [[0.1, 1500], [0.002, 1500]]);
    expect(events.some((e) => e.startsWith('speech-start'))).toBe(true);
    expect(events.some((e) => e.startsWith('end-of-speech'))).toBe(true);
  });

  it('computes RMS', () => {
    expect(rms(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5);
    expect(rms(new Float32Array(0))).toBe(0);
  });
});
