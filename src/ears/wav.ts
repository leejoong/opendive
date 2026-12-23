/**
 * Microphone samples in, a small WAV out, and how long and how loud it is.
 *
 * The first half runs in the window that records, the second in the main
 * process, so there is nothing in here that only one of them has.
 */

/** Samples per second. Speech models work with this rate; more would only take longer to send. */
const RATE = 16_000;
const HEADER = 44;

/** Turns samples between -1 and 1 into a mono WAV with 16 bits per sample. */
export function toWav(samples: Float32Array, rate: number): Uint8Array {
  const sound = resample(samples, rate);
  const size = sound.length * 2;
  const wav = new DataView(new ArrayBuffer(HEADER + size));
  const name = (at: number, letters: string): void => [...letters].forEach((letter, i) => wav.setUint8(at + i, letter.charCodeAt(0)));
  name(0, 'RIFF');
  wav.setUint32(4, HEADER - 8 + size, true);
  name(8, 'WAVEfmt ');
  wav.setUint32(16, 16, true); // bytes in this part
  wav.setUint16(20, 1, true); // plain samples, not compressed
  wav.setUint16(22, 1, true); // one channel
  wav.setUint32(24, RATE, true);
  wav.setUint32(28, RATE * 2, true); // bytes per second
  wav.setUint16(32, 2, true); // bytes per sample
  wav.setUint16(34, 16, true); // bits per sample
  name(36, 'data');
  wav.setUint32(40, size, true);
  sound.forEach((value, i) => wav.setInt16(HEADER + i * 2, Math.round(Math.max(-1, Math.min(1, value)) * 32767), true));
  return new Uint8Array(wav.buffer);
}

/** Waves of the filter on each side. More of them cut sharper and take longer. */
const WAVES = 24;
/** How much of the band is kept. The filter needs the rest to fall from all to nothing. */
const KEPT = 0.89;

/**
 * Every new sample is a weighted sum of the old ones around it. The weights
 * let nothing through that is too high for the lower of the two rates: it would
 * come back as a tone that was never there.
 */
function resample(samples: Float32Array, rate: number): Float32Array {
  if (rate === RATE) return samples;
  const band = KEPT * Math.min(1, RATE / rate);
  const reach = Math.ceil(WAVES * Math.max(1, rate / RATE));
  // A new sample falls between two old ones. After so many of them the same positions come again.
  const positions = RATE / gcd(rate, RATE);
  const weights = Array.from({ length: positions }, (_, i) => {
    const between = ((i * rate) / RATE) % 1;
    return Float32Array.from({ length: reach * 2 }, (_, k) => weight(k + 1 - reach - between, band, reach));
  });

  const sound = new Float32Array(Math.floor((samples.length * RATE) / rate));
  for (let i = 0; i < sound.length; i++) {
    const own = weights[i % positions]!;
    const first = Math.floor((i * rate) / RATE) + 1 - reach;
    const from = Math.max(0, -first);
    const to = Math.min(own.length, samples.length - first);
    let sum = 0;
    for (let k = from; k < to; k++) sum += samples[first + k]! * own[k]!;
    sound[i] = sum;
  }
  return sound;
}

/** A low-pass filter, cut to length with a Blackman window. */
function weight(distance: number, band: number, reach: number): number {
  if (distance === 0) return band;
  const wave = Math.sin(Math.PI * band * distance) / (Math.PI * distance);
  const turn = (Math.PI * distance) / reach;
  return wave * (0.42 + 0.5 * Math.cos(turn) + 0.08 * Math.cos(2 * turn));
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

export interface Sound {
  seconds: number;
  /**
   * In decibels, where 0 is as loud as it gets: speech is around -25, a quiet
   * room below -50, and a microphone that is switched off -Infinity.
   */
  loudness: number;
}

const WINDOWS_PER_SECOND = 50;
/**
 * The loudness counts only when it lasts for so many windows in all, a sixth
 * of a second. Every word does. The click of the key that was held does not.
 */
const SHORTEST_WORD = 8;

/** Measures a 16-bit mono WAV. What is no WAV has no sound in it. */
export function measureWav(wav: Uint8Array): Sound {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  let rate = 0;
  let sound = 0;
  let end = 0;
  // Programs put other parts between the format and the sound.
  for (let at = 12; at + 16 <= wav.length;) {
    const name = String.fromCharCode(...wav.subarray(at, at + 4));
    const size = view.getUint32(at + 4, true);
    if (name === 'fmt ') rate = view.getUint32(at + 12, true);
    if (name === 'data') {
      sound = at + 8;
      end = Math.min(wav.length, sound + size);
      break;
    }
    at += 8 + size + (size % 2);
  }
  const count = Math.floor((end - sound) / 2);
  if (rate === 0 || count === 0) return { seconds: 0, loudness: -Infinity };

  const width = Math.max(1, Math.round(rate / WINDOWS_PER_SECOND));
  const powers: number[] = [];
  for (let start = 0; start + width <= count; start += width) {
    let sum = 0;
    let squares = 0;
    for (let i = start; i < start + width; i++) {
      const value = view.getInt16(sound + i * 2, true) / 32768;
      sum += value;
      squares += value * value;
    }
    // Some microphones add the same small number to every sample. That is not a sound.
    powers.push(squares / width - (sum / width) ** 2);
  }
  const power = powers.sort((a, b) => b - a)[SHORTEST_WORD - 1] ?? 0;
  return { seconds: count / rate, loudness: 10 * Math.log10(Math.max(0, power)) };
}
