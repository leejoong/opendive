/**
 * A brain without a model, for people who want to see OpenDive at work before
 * they have a key. It knows three requests, all of them on the practice desk.
 *
 * Like a model it gets nothing but the text of a turn, and it decides anew at
 * every look. What it does not expect ends the demo; it never guesses.
 */

import { setTimeout as sleep } from 'node:timers/promises';
import type { Brain, Language, Usage } from '../core/types.ts';
import { WORDS, type Words } from '../ui/practice/words.ts';

const en = {
  label: 'Scripted demo (no model)',
  unknown: 'This demo is scripted, there is no model behind it. It only knows these requests:',
  lost: 'Something here is not as this script expects it. A model would find its way, a script cannot.',
  note: {
    request: 'Write a note "Buy milk and bread" and save it as "Groceries".',
    begin: 'I will write it down in Notes.',
    text: 'Buy milk and bread',
    name: 'Groceries',
    end: 'The note is saved as "Groceries".',
  },
  move: {
    request: 'Move the picture "Sailing boat" from Downloads to Pictures.',
    begin: 'I will look for the picture in Downloads.',
    file: 'Sailing boat',
    end: 'The picture is in Pictures now.',
  },
  reply: {
    request: 'Reply to Mina\'s mail about lunch: "Thursday at one is fine."',
    begin: 'I will open the mail from Mina.',
    subject: 'Lunch on Thursday?',
    text: 'Thursday at one is fine.',
    end: 'The reply to Mina is sent.',
    refused: 'You said no, so nothing was sent. The reply is still open in Mail.',
  },
};

type Lines = typeof en;

const ko: Lines = {
  label: '미리 짜 둔 시연 (AI 모델 없음)',
  unknown: '이 시연은 AI 모델 없이 미리 짜 둔 순서대로만 움직입니다. 할 수 있는 요청은 이것뿐입니다:',
  lost: '화면이 미리 짜 둔 순서와 달라서 여기서 멈춥니다.',
  note: {
    request: '"우유랑 빵 사기"라고 메모를 써서 "장보기"라는 이름으로 저장해 줘.',
    begin: '메모 앱에 적을게요.',
    text: '우유랑 빵 사기',
    name: '장보기',
    end: '메모를 "장보기"라는 이름으로 저장했어요.',
  },
  move: {
    request: '다운로드 폴더에 있는 "돛단배" 사진을 사진 폴더로 옮겨 줘.',
    begin: '다운로드 폴더에서 사진을 찾을게요.',
    file: '돛단배',
    end: '사진을 사진 폴더로 옮겼어요.',
  },
  reply: {
    request: '박미나 님의 점심 메일에 "목요일 1시 좋아요."라고 답장해 줘.',
    begin: '박미나 님의 메일을 열게요.',
    subject: '목요일 점심 어때요?',
    text: '목요일 1시 좋아요.',
    end: '박미나 님에게 답장을 보냈어요.',
    refused: '보내지 말라고 하셔서 보내지 않았어요. 답장은 메일 앱에 그대로 있어요.',
  },
};

const LINES: Readonly<Record<Language, Lines>> = { en, ko };

/** The requests it can show, word for word as the benchmark asks them too. */
export function demoRequests(language: Language): { note: string; move: string; reply: string } {
  const { note, move, reply } = LINES[language];
  return { note: note.request, move: move.request, reply: reply.request };
}

/** About as long as a quick model takes for its first word, and then for a few letters more. */
const THINKING_MS = 600;
const WRITING_MS = 25;
const LETTERS_AT_ONCE = 8;

/** More steps than any demo needs. */
const TOO_MANY_STEPS = 20;

export function makeScriptedBrain(language: Language): Brain {
  const lines = LINES[language];
  const desk = WORDS[language];
  const demos: Array<[request: string, next: (sight: Sight) => string[]]> = [
    [lines.note.request, (sight) => writeNote(sight, lines.note, desk)],
    [lines.move.request, (sight) => movePicture(sight, lines.move, desk)],
    [lines.reply.request, (sight) => replyToMail(sight, lines.reply, desk)],
  ];

  const answer = (sight: Sight): string[] => {
    const demo = demos.find(([request]) => letters(request) === letters(sight.request));
    if (!demo) return [`stuck ${JSON.stringify([lines.unknown, ...demos.map(([request]) => request)].join(' '))}`];
    // New words from the person are more than a script can follow.
    const isLost = sight.past.length > TOO_MANY_STEPS || sight.past.some((line) => line.startsWith('person: "'));
    const next = isLost ? [] : demo[1](sight);
    return next.length > 0 ? next : [`stuck ${JSON.stringify(lines.lost)}`];
  };

  return {
    id: 'script',
    label: lines.label,
    sees: false,
    measure: 'thousand',
    price: { input: 0, output: 0 },
    async *think(turn, signal): AsyncGenerator<string, Usage, void> {
      const script = `${answer(read(turn.text)).join('\n')}\n`;
      await sleep(THINKING_MS, null, { signal });
      for (let at = 0; at < script.length; at += LETTERS_AT_ONCE) {
        yield script.slice(at, at + LETTERS_AT_ONCE);
        await sleep(WRITING_MS, null, { signal });
      }
      return { inputTokens: 0, outputTokens: 0 };
    },
  };
}

// ───────────────────────────── reading a turn ─────────────────────────────

interface Seen {
  id: string;
  role: string;
  name: string;
  value: string;
}

interface Sight {
  request: string;
  /** What happened so far, one line each. */
  past: string[];
  app: string;
  title: string;
  elements: Seen[];
}

/** The only place that knows how the text of a turn is laid out. */
function read(text: string): Sight {
  const parts = /^REQUEST\n(.*?)\n\n(?:SO FAR\n(.*?)\n\n)?SCREEN\n(.*?)\n\nELEMENTS[^\n]*\n(.*?)\n\n/s.exec(text);
  const [, request = '', past = '', screen = '', list = ''] = parts ?? [];
  const front = /^in front: ("(?:[^"\\]|\\.)*") \((.*)\)$/m.exec(screen);
  return {
    request,
    past: past.split('\n').filter(Boolean),
    app: front?.[2] ?? '',
    title: JSON.parse(front?.[1] ?? '""'),
    elements: [...list.matchAll(/^#(\d+) (.+?) ("(?:[^"\\]|\\.)*") \d+,\d+(?:.*? value ("(?:[^"\\]|\\.)*"))?/gm)]
      .map(([, id, role, name, value]) => ({ id: id!, role: role!, name: JSON.parse(name!), value: JSON.parse(value ?? '""') })),
  };
}

const find = (sight: Sight, role: string, name: string): Seen | undefined =>
  sight.elements.find((element) => element.role === role && element.name === name);

/** People leave out quotes and full stops, above all when they speak. */
const letters = (text: string): string => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// ───────────────────────────── the demos ─────────────────────────────

const click = ({ id, name }: Seen): string => `click #${id} ${JSON.stringify(name)}`;
const type = (text: string): string => `type ${JSON.stringify(text)}`;
const open = (begin: string, app: string): string[] => [`say ${JSON.stringify(begin)}`, `open ${JSON.stringify(app)}`, 'look'];
const done = (text: string): string[] => [`done ${JSON.stringify(text)}`];

function writeNote(sight: Sight, note: Lines['note'], desk: Words): string[] {
  if (sight.app !== 'notes') return open(note.begin, desk.apps.notes);
  if (sight.title.startsWith(`${note.name} –`)) return done(note.end);
  if (find(sight, 'edit', desk.name)?.value === '') return [type(note.name), 'press enter', 'look'];
  const text = find(sight, 'edit', desk.noteText);
  if (text?.value === '') return [click(text), type(note.text), 'press ctrl+s', 'look'];
  return text?.value === note.text ? ['press ctrl+s', 'look'] : [];
}

function movePicture(sight: Sight, move: Lines['move'], desk: Words): string[] {
  if (sight.app !== 'files') return open(move.begin, desk.apps.files);
  const file = find(sight, 'list item', move.file);
  const downloads = find(sight, 'tree item', desk.folder.downloads);
  const pictures = find(sight, 'tree item', desk.folder.pictures);
  if (!downloads || !pictures) return [];
  if (sight.title.startsWith(`${pictures.name} –`)) return file ? done(move.end) : [click(downloads), 'look'];
  if (!sight.title.startsWith(`${downloads.name} –`)) return [click(downloads), 'look'];
  return file ? [`drag #${file.id} -> #${pictures.id} ${JSON.stringify(file.name)}`, 'look'] : [click(pictures), 'look'];
}

function replyToMail(sight: Sight, reply: Lines['reply'], desk: Words): string[] {
  if (sight.past.some((line) => line.startsWith('person: no'))) return [`stuck ${JSON.stringify(reply.refused)}`];
  if (sight.app !== 'mail') return open(reply.begin, desk.apps.mail);
  const mail = sight.elements.find(({ role, name }) => role === 'list item' && name.includes(reply.subject));
  if (mail?.name.endsWith(desk.answered)) return done(reply.end);

  const message = find(sight, 'edit', desk.message);
  const send = find(sight, 'button', desk.send);
  if (message && send) {
    if (message.value !== '' && message.value !== reply.text) return [];
    return [...(message.value === '' ? [click(message), type(reply.text)] : []), `${click(send)} !`, 'look'];
  }
  const answer = find(sight, 'button', desk.reply);
  if (answer && find(sight, 'text', reply.subject)) return [click(answer), 'look'];
  return mail ? [click(mail), 'look'] : [];
}
