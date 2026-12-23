import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { Store, type Lock, type Settings } from '../src/app/store.ts';

const defaults: Settings = {
  language: 'en', brain: null, ears: null, talk: ['ctrl', 'alt', 'space'], pace: 'normal', hidden: ['keepass.exe'], speak: false,
};

/** Locks by turning the letters around, and knows only its own work. */
const lock: Lock = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(`locked:${[...text].reverse().join('')}`),
  decryptString(locked) {
    const text = locked.toString();
    if (!text.startsWith('locked:')) throw new Error('not mine');
    return [...text.slice(7)].reverse().join('');
  },
};

let folder: string;
beforeEach(() => { folder = mkdtempSync(path.join(tmpdir(), 'opendive-store-')); });
afterEach(() => rmSync(folder, { recursive: true }));

const open = (): Store => new Store(folder, lock, defaults);
const file = (name: string): string => readFileSync(path.join(folder, name), 'utf8');

test('starts with the defaults and keeps what was changed', () => {
  open().change({ pace: 'calm', brain: { service: 'openai', model: 'some-model' } });
  const { settings } = open();
  assert.equal(settings.pace, 'calm');
  assert.deepEqual(settings.brain, { service: 'openai', model: 'some-model' });
  assert.deepEqual(settings.talk, ['ctrl', 'alt', 'space'], 'what was not touched stays as it was');
});

test('a setting that an older version did not know gets its default', () => {
  writeFileSync(path.join(folder, 'settings.json'), '{"language":"ko"}');
  const { settings } = open();
  assert.equal(settings.language, 'ko');
  assert.deepEqual(settings.hidden, ['keepass.exe']);
});

test('a file that cannot be read is put aside, not thrown away', () => {
  writeFileSync(path.join(folder, 'settings.json'), '{"language":"ko",}');
  assert.equal(open().settings.language, 'en');
  assert.equal(file('settings.json.broken'), '{"language":"ko",}');
});

test('a file that is there but cannot be opened ends the start, or the next change would overwrite it', () => {
  mkdirSync(path.join(folder, 'settings.json'));
  assert.throws(open);
  assert.deepEqual(readdirSync(folder), ['settings.json']);
});

test('the mark that some editors put at the beginning does no harm', () => {
  writeFileSync(path.join(folder, 'settings.json'), '\uFEFF{"language":"ko"}');
  assert.equal(open().settings.language, 'ko');
  assert.deepEqual(readdirSync(folder), ['settings.json']);
});

test('keys lie in a file of their own, and only locked', () => {
  const store = open();
  store.setKey('openai', 'sk-secret');
  store.change({ pace: 'fast' });
  assert.equal(open().key('openai'), 'sk-secret');
  for (const name of readdirSync(folder)) assert.ok(!file(name).includes('sk-secret'), name);
  assert.ok(!file('settings.json').includes('openai'));
});

test('a key from another computer counts as none', () => {
  writeFileSync(path.join(folder, 'keys.json'), JSON.stringify({ openai: Buffer.from('foreign').toString('base64') }));
  assert.equal(open().key('openai'), '');
  assert.equal(open().key('groq'), '');
  assert.deepEqual(open().kept, []);
});

test('an empty key forgets the old one', () => {
  open().setKey('groq', 'gsk');
  open().setKey('groq', '');
  assert.equal(open().key('groq'), '');
  assert.equal(file('keys.json').trim(), '{}');
});

test('names that every object has are no keys', () => {
  assert.equal(open().key('constructor'), '');
  assert.equal(open().key('__proto__'), '');
});
