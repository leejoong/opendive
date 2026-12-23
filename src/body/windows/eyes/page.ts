/**
 * Runs in a window that is never shown. Keeps the capture of one display open
 * and turns its newest frame into a picture or a fingerprint when asked.
 *
 * Starting a capture takes a second or two, reading a frame from one that is
 * open takes a few milliseconds. That is why it stays open while we work.
 */

import type { Bridge } from '../../../app/page.ts';
import type { EyesCall, EyesReply } from './eyes.ts';

/** Part of Chromium, not yet of TypeScript's list. */
declare const MediaStreamTrackProcessor: new (init: { track: MediaStreamTrack; maxBufferSize: number }) => { readable: ReadableStream<VideoFrame> };

const bridge = (window as unknown as { bridge: Bridge<EyesCall, EyesReply> }).bridge;

/** About the size models are trained on. More pixels cost time and money and rarely help. */
const PIXELS = 1280 * 720;
const LONG_EDGE = 1568;
const QUALITY = 0.78;
const COLS = 160;
const ROWS = 90;

const FIRST_PICTURE_MS = 8000;

let track: MediaStreamTrack | null = null;
let latest: VideoFrame | null = null;
let arrived: (() => void) | null = null;
/** Goes up with every opening and closing. A capture that starts too late for its own is ended at once. */
let turn = 0;

const small = new OffscreenCanvas(COLS, ROWS);
const smallPen = small.getContext('2d', { willReadFrequently: true })!;
const large = new OffscreenCanvas(1, 1);
const largePen = large.getContext('2d')!;

async function open(): Promise<void> {
  close();
  const mine = turn;
  const stream = await navigator.mediaDevices.getDisplayMedia({
    audio: false,
    // Our own pointer is told to the model in words; in the picture it would only hide things.
    video: { frameRate: { max: 30 }, cursor: 'never' } as MediaTrackConstraints,
  });
  const started = stream.getVideoTracks()[0]!;
  if (mine !== turn) {
    started.stop();
    throw new Error('the capture was closed before it began');
  }
  track = started;
  void read(started);
  await new Promise<void>((resolve, reject) => {
    arrived = resolve;
    setTimeout(() => {
      reject(new Error('the capture gave no picture'));
      if (mine === turn && !latest) close();
    }, FIRST_PICTURE_MS);
  });
}

/** requestVideoFrameCallback is silent in a hidden window, so the frames are read from the track itself. */
async function read(from: MediaStreamTrack): Promise<void> {
  const frames = new MediaStreamTrackProcessor({ track: from, maxBufferSize: 1 }).readable.getReader();
  for (;;) {
    const { done, value } = await frames.read();
    if (done || track !== from) { value?.close(); return; }
    latest?.close();
    latest = value;
    arrived?.();
    arrived = null;
  }
}

function close(): void {
  turn++;
  track?.stop();
  track = null;
  latest?.close();
  latest = null;
}

function frame(): VideoFrame {
  if (!latest || track?.readyState !== 'live') throw new Error('the capture is not running');
  return latest;
}

function print(from: VideoFrame): Uint8Array {
  smallPen.drawImage(from, 0, 0, COLS, ROWS);
  const { data } = smallPen.getImageData(0, 0, COLS, ROWS);
  const luma = new Uint8Array(COLS * ROWS);
  for (let i = 0; i < luma.length; i++) luma[i] = (data[i * 4]! * 77 + data[i * 4 + 1]! * 150 + data[i * 4 + 2]! * 29) >> 8;
  return luma;
}

async function answer(call: EyesCall): Promise<EyesReply['value']> {
  switch (call.do) {
    case 'open': await open(); return null;
    case 'close': close(); return null;
    case 'glance': return { cols: COLS, rows: ROWS, luma: print(frame()) };
    case 'take': {
      const from = frame();
      const { displayWidth: w, displayHeight: h } = from;
      const scale = Math.min(1, Math.sqrt(PIXELS / (w * h)), LONG_EDGE / Math.max(w, h));
      large.width = Math.round(w * scale);
      large.height = Math.round(h * scale);
      largePen.imageSmoothingQuality = 'high';
      largePen.drawImage(from, 0, 0, large.width, large.height);
      // Taken from the same frame before anything can replace it.
      const luma = print(from);
      largePen.fillStyle = '#808080';
      for (const box of call.cover) {
        largePen.fillRect(Math.floor(box.x * large.width) - 1, Math.floor(box.y * large.height) - 1, Math.ceil(box.w * large.width) + 2, Math.ceil(box.h * large.height) + 2);
      }
      const blob = await large.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
      return {
        picture: { mime: 'image/jpeg', data: new Uint8Array(await blob.arrayBuffer()), width: large.width, height: large.height },
        print: { cols: COLS, rows: ROWS, luma },
      };
    }
  }
}

bridge.listen(async (call) => {
  try {
    bridge.send({ id: call.id, value: await answer(call) });
  } catch (error) {
    bridge.send({ id: call.id, value: null, error: error instanceof Error ? error.message : String(error) });
  }
});
