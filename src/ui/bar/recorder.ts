/** The microphone. It is only open between start() and stop(). */

import { toWav } from '../../ears/wav.ts';

/** Part of Chromium, not yet of TypeScript's list. */
declare const MediaStreamTrackProcessor: new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<AudioData> };

const LONGEST_SECONDS = 120;

export class Recorder {
  /**
   * Whether what is said now gets into the recording. A microphone without a
   * wire takes a second or two until it does, and one that was unplugged does
   * not any more.
   */
  hears: 'not yet' | 'now' | 'no more' = 'not yet';
  /** Called with every piece of sound, and when there are no more of them. */
  private readonly onLoudness: (loudness: number) => void;
  private track: MediaStreamTrack | null = null;
  private wanted = false;
  /** Goes up with every start. Somebody may let go and press again before the first microphone is ready. */
  private turn = 0;
  private rate = 48_000;
  private parts: Float32Array[] = [];
  private finished: Promise<void> = Promise.resolve();

  constructor(onLoudness: (loudness: number) => void) {
    this.onLoudness = onLoudness;
  }

  async start(): Promise<void> {
    if (this.wanted) return;
    this.wanted = true;
    this.hears = 'not yet';
    this.parts = [];
    const mine = ++this.turn;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const track = stream.getAudioTracks()[0]!;
      // The key can be let go before the microphone is ready.
      if (!this.wanted || mine !== this.turn) { track.stop(); return; }
      this.track = track;
      this.finished = this.collect(track);
    } catch (error) {
      if (mine === this.turn) this.wanted = false;
      throw error;
    }
  }

  private async collect(track: MediaStreamTrack): Promise<void> {
    const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
    let seconds = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        if (this.track === track) this.hears = 'no more';
        this.onLoudness(0);
        return;
      }
      const samples = new Float32Array(value.numberOfFrames);
      value.copyTo(samples, { planeIndex: 0, format: 'f32-planar' });
      this.rate = value.sampleRate;
      seconds += value.numberOfFrames / value.sampleRate;
      value.close();
      this.parts.push(samples);
      if (this.track === track) this.hears = 'now';
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      this.onLoudness(Math.min(1, Math.sqrt(sum / samples.length) * 8));
      if (seconds > LONGEST_SECONDS) track.stop();
    }
  }

  /** Closes the microphone and gives what was said, or null when it never opened. */
  async stop(): Promise<Uint8Array | null> {
    if (!this.wanted) return null;
    this.wanted = false;
    if (!this.track) return null;
    this.track.stop();
    this.track = null;
    this.hears = 'not yet';
    await this.finished;
    const samples = new Float32Array(this.parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of this.parts) { samples.set(part, at); at += part.length; }
    this.parts = [];
    return toWav(samples, this.rate);
  }
}
