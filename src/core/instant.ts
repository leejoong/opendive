/**
 * Short commands that need no model: "scroll down", "메모장 열어 줘", "stop".
 * They count only when they are all that was said. A wrong instant command is
 * worse than a slow right one, so whatever says more, or could mean something
 * else, goes to the model.
 */

import { appCalled } from './apps.ts';
import type { Direction, Reason, Step } from './types.ts';

export type Instant =
  | { kind: 'steps'; steps: Step[] }
  | { kind: 'stop' }
  | { kind: 'wait' }
  | { kind: 'continue' }
  | { kind: 'yes' }
  | { kind: 'no' }
  | null;

// ───────────────────────────── ways to say it ─────────────────────────────

const ASKING = ['', '요', '라', '봐', '봐요', '줘', '줘요', '주라', '주세요', '주십시오', '줄래', '줄래요', '주실래요', '주시겠어요', '주시겠습니까', '줄수있어', '줄수있어요', '주실수있어요', '주실수있나요'];
const DOING = ['', '하기', '하자', '하세요', '하십시오', '부탁해', '부탁해요', '부탁드려요', '부탁드립니다', '부탁합니다'];

/**
 * Phrases without their spaces, which people and speech recognition set as they
 * like. A Korean one ending in 줘 stands for every way to ask, from 열어 to 열어
 * 주시겠어요, and one ending in 하다 for 저장, 저장하기, 저장해 줘 and so on.
 */
function waysToSay(phrases: string): Set<string> {
  return new Set(phrases.split(',').map((phrase) => joined(plainly(phrase))).flatMap((phrase) => {
    const stem = phrase.slice(0, -2);
    if (phrase.endsWith('하다')) return [...DOING.map((ending) => stem + ending), ...ASKING.map((ending) => `${stem}해${ending}`)];
    if (phrase.endsWith('줘')) return ASKING.map((ending) => phrase.slice(0, -1) + ending);
    return [phrase];
  }));
}

/** Only words are left, with single spaces between them. A plus stays, for Notepad++. */
function plainly(words: string): string {
  return words.normalize('NFKC').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim();
}

const withoutArticles = (text: string): string => text.replace(/\b(?:the|a|an) /g, '');
const joined = (text: string): string => withoutArticles(text).replaceAll(' ', '');

const POLITE = /^(?:please|can you|could you|would you|will you|just(?! an? )) | (?:please|for me|(?<!not )now|thanks|thank you)$/;

/** "Could you save, please" is save, and 메모장을 좀 열어 줘 is 메모장 열어 줘. */
function withoutManners(text: string): string {
  let rest = text;
  while (POLITE.test(rest)) rest = rest.replace(POLITE, '');
  return rest.replace(/ ?좀(?= )/g, '').replace(/(?<=\S)[을를](?= )/g, '').trim();
}

// ───────────────────────────── what can be said ─────────────────────────────

const press = (...keys: string[]): Step => ({ do: 'press', keys, careful: false });
const scroll = (direction: Direction): Step => ({ do: 'scroll', at: null, direction, notches: 5, careful: false });

const COMMANDS = new Map(([
  [scroll('down'), `scroll down, 아래로, 아래로 가줘, 아래로 내려줘, 아래로 스크롤하다, 밑으로, 밑으로 내려줘, 밑으로 스크롤하다,
    스크롤 다운, 스크롤 내려줘, 스크롤 아래로, 스크롤 아래로 내려줘, 화면 내려줘, 화면 아래로, 화면 아래로 내려줘`],
  [scroll('up'), `scroll up, 위로, 위로 가줘, 위로 올려줘, 위로 스크롤하다,
    스크롤 업, 스크롤 올려줘, 스크롤 위로, 스크롤 위로 올려줘, 화면 올려줘, 화면 위로, 화면 위로 올려줘`],
  [scroll('left'), 'scroll left, 왼쪽으로 스크롤하다, 스크롤 왼쪽으로'],
  [scroll('right'), 'scroll right, 오른쪽으로 스크롤하다, 스크롤 오른쪽으로'],
  [press('pagedown'), 'page down, 페이지 다운, 한 페이지 아래로, 한 페이지 내려줘, 한 페이지 아래로 내려줘'],
  [press('pageup'), 'page up, 페이지 업, 한 페이지 위로, 한 페이지 올려줘, 한 페이지 위로 올려줘'],
  [press('ctrl', 'home'), `top, to the top, go to the top, scroll to the top, back to the top, scroll all the way up, go to the beginning,
    맨 위로, 맨 위로 가줘, 맨 위로 올려줘, 맨 위로 이동하다, 맨 위로 스크롤하다, 맨 앞으로, 맨 앞으로 가줘, 맨 처음으로, 맨 처음으로 가줘, 제일 위로, 제일 위로 가줘`],
  [press('ctrl', 'end'), `bottom, to the bottom, go to the bottom, scroll to the bottom, scroll all the way down, go to the end, scroll to the end,
    맨 아래로, 맨 아래로 가줘, 맨 아래로 내려줘, 맨 아래로 이동하다, 맨 아래로 스크롤하다, 맨 밑으로, 맨 밑으로 가줘, 맨 밑으로 내려줘,
    맨 끝으로, 맨 끝으로 가줘, 제일 아래로, 제일 아래로 가줘`],
  [press('alt', 'left'), 'back, go back, 뒤로, 뒤로 가줘, 뒤로 가기'],
  [press('alt', 'right'), 'forward, go forward, 앞으로, 앞으로 가줘, 앞으로 가기'],
  [press('ctrl', 'z'), 'undo, undo it, undo that, 실행 취소하다, 되돌리기, 되돌려줘'],
  [press('ctrl', 'y'), 'redo, redo it, redo that, 다시 실행'],
  [press('ctrl', 'c'), 'copy, 복사하다'],
  [press('ctrl', 'v'), 'paste, 붙여넣기, 붙여넣기하다, 붙여넣어줘'],
  [press('ctrl', 'a'), 'select all, select everything, 모두 선택하다, 전체 선택하다, 전부 선택하다, 다 선택하다'],
  [press('ctrl', 's'), 'save, 저장하다'],
  [press('ctrl', 'f'), 'find, find in page, 찾기, 페이지에서 찾기'],
  [press('ctrl', 't'), 'new tab, open a new tab, 새 탭, 새 탭 열기, 새 탭 열어줘'],
  [press('enter'), 'enter, press enter, hit enter, 엔터, 엔터 쳐줘, 엔터 눌러줘, 엔터 키, 엔터 키 눌러줘'],
  [press('esc'), 'escape, press escape, hit escape, esc, press esc, hit esc, esc 눌러줘, esc 키 눌러줘, 이스케이프, 이스케이프 눌러줘'],
] satisfies Array<[Step, string]>).flatMap(([step, phrases]) => [...waysToSay(phrases)].map((said): [string, Step] => [said, step])));

const OPEN_FIRST = ['open up', 'open', 'launch', 'start up', 'start', 'run'];
const OPEN_LAST = waysToSay('열어줘, 열기, 여세요, 켜줘, 켜기, 켜세요, 띄워줘, 실행하다, 실행시켜줘, 오픈하다');

const STOP = waysToSay('stop, stop it, stop that, stop right now, halt, abort, 멈춰줘, 멈추세요, 스톱, 스탑, 그만하다, 그만둬줘, 중지하다, 정지하다, 중단하다');
/** What slips out before a stop. */
const STOPPING = new Set([...STOP, ...waysToSay('no, ok, okay, yes, hey, wait, 아니, 야, 네, 응, 잠깐, 잠깐만')]);
const WAIT = waysToSay(`wait, wait a moment, wait a minute, wait a second, wait a sec, hold on, hold on a second, hang on, one moment, one second, just a moment, just a second, pause, pause it, pause that,
  잠깐, 잠깐만, 잠깐만요, 잠시만, 잠시만요, 잠깐 기다려줘, 잠깐만 기다려줘, 잠시 기다려줘, 잠시만 기다려줘, 기다려줘, 잠깐 멈춰줘, 잠시 멈춰줘, 일시 정지, 일시 정지하다, 일시 중지, 일시 중지하다`);
const CANCEL = waysToSay('cancel, cancel it, cancel that, never mind, forget it, 취소하다, 됐어, 됐어요');
const CONTINUE = waysToSay(`continue, go on, go ahead, carry on, keep going, resume, proceed, 계속하다, 계속 진행하다, 진행하다, 이어서 하다, 하던 거 계속하다,
  done, im done, all done, its done, thats done, i did it, i have done it, ive done it, i typed it, i have typed it, ive typed it, its in, i am ready, im ready, ready, finished, im finished,
  다 했어, 다 했어요, 했어, 했어요, 했습니다, 다 했습니다, 입력했어, 입력했어요, 입력했습니다, 다 입력했어, 다 입력했어요, 쳤어, 쳤어요, 끝, 끝났어, 끝났어요, 끝냈어, 끝냈어요, 완료, 완료했어, 완료했어요, 완료했습니다`);
const YES = waysToSay(`yes, yeah, yep, yup, sure, ok, okay, of course, absolutely, certainly, go ahead, go for it, do it, do that,
  allow, allow it, allow this, confirm, approve, approved, sounds good,
  네, 예, 넵, 네네, 응, 응응, ㅇㅇ, ㅇㅋ, 그래, 그래요, 그럼요, 좋아, 좋아요, 맞아, 맞아요, 오케이, 물론, 물론이죠, 물론이지, 당연하지,
  돼, 돼요, 됩니다, 해줘, 해도 돼, 해도 돼요, 하세요, 그러세요, 그렇게 하다, 확인, 허용하다, 승인하다, 진행하다`);
const NO = waysToSay(`no, nope, nah, no way, dont, do not, dont do it, dont do that, dont allow, do not allow, not now, never mind,
  cancel, cancel it, cancel that, deny, refuse,
  아니, 아니요, 아니오, 아냐, 아니야, 아뇨, 노, ㄴㄴ, 안 돼, 안 돼요, 안 됩니다, 안 해, 안 해요, 하지 마, 하지 마요, 하지 마세요, 하지 말아줘,
  그러지 마, 그러지 마세요, 싫어, 싫어요, 됐어, 됐어요, 취소하다, 거부하다, 거절하다, 허용 안 함`);

/**
 * A yes that says what it says yes to: "May I send this?" "Yes, send it." To
 * "May I go on with calling this off?" nobody knows what "cancel" says.
 */
const YES_TO: Partial<Record<Reason, string>> = {
  send: 'send, send it, send this, send that, send them, submit, submit it, 보내줘, 보내도 돼, 보내도 돼요, 그대로 보내줘, 이대로 보내줘, 전송하다, 발송하다, 제출하다, 등록하다',
  call: 'call, call them, 걸어줘, 전화 걸어줘, 전화하다, 걸어도 돼, 걸어도 돼요',
  delete: 'delete, delete it, delete this, delete that, delete them, remove it, remove them, discard it, 삭제하다, 삭제해도 돼, 삭제해도 돼요, 지워줘, 지워도 돼, 지워도 돼요, 버려줘, 버려도 돼, 버려도 돼요',
  pay: 'pay, pay it, pay for it, buy it, order it, 결제하다, 결제해도 돼, 결제해도 돼요, 구매하다, 주문하다, 사줘, 송금하다, 이체하다, 보내줘',
  publish: 'post it, post that, publish, publish it, 올려줘, 올려도 돼, 올려도 돼요, 게시하다, 공개하다',
  install: 'install, install it, run it, start it, update it, 설치하다, 설치해도 돼, 설치해도 돼요, 실행하다, 실행해도 돼, 실행해도 돼요, 업데이트하다',
  'run-command': 'run it, run that, 실행하다, 실행해도 돼, 실행해도 돼요',
  permission: 'accept, accept it, agree, i agree, 동의하다, 동의합니다, 동의해도 돼, 동의해도 돼요, 수락하다, 수락합니다',
  address: 'open it, open that, 열어줘, 열어도 돼, 열어도 돼요',
  personal: 'type it, enter it, 입력하다, 입력해도 돼, 입력해도 돼요, 적어줘, 써줘',
  unread: 'press it, click it, click that, 눌러줘, 눌러도 돼, 눌러도 돼요, 클릭하다',
};
const YES_WORDS = new Map(Object.entries(YES_TO).map(([reason, phrases]) => [reason as Reason, new Set([...YES, ...waysToSay(phrases)])]));

// ───────────────────────────── what was meant ─────────────────────────────

/** What the words mean at this moment: when the person is asked for a yes, and for what, and when the work rests. */
export function instant(words: string, context: { asking: Reason | null; paused: boolean; apps: readonly string[] }): Instant {
  const said = withoutManners(plainly(words));
  if (said === '') return null;
  const parts = withoutArticles(said).split(' ');
  if (only(parts, WAIT)) return { kind: 'wait' };
  if (only(parts, STOPPING) && parts.some((_, i) => STOP.has(parts.slice(i).join('')))) return { kind: 'stop' };
  if (context.asking) {
    if (only(parts, NO)) return { kind: 'no' };
    // "네?" and "OK?" are no answer, they ask back.
    if (only(parts, YES_WORDS.get(context.asking) ?? YES) && !/[?？]/.test(words)) return { kind: 'yes' };
  }
  if (context.paused) {
    if (only(parts, CANCEL)) return { kind: 'stop' };
    if (only(parts, CONTINUE)) return { kind: 'continue' };
  }
  const step = COMMANDS.get(joined(said)) ?? openApp(said, context.apps);
  return step ? { kind: 'steps', steps: [step] } : null;
}

/** Whether these phrases are all there is, one after the other: "yes, go ahead". */
function only(parts: readonly string[], phrases: ReadonlySet<string>): boolean {
  if (parts.length > 8) return false;
  return parts.some((_, i) => phrases.has(parts.slice(0, i + 1).join('')) && (i === parts.length - 1 || only(parts.slice(i + 1), phrases)));
}

function openApp(said: string, apps: readonly string[]): Step | null {
  const verb = OPEN_FIRST.find((first) => said.startsWith(`${first} `));
  const names = verb ? [said.slice(verb.length).replace(/^ (?:a|an|my) /, '')] : [...OPEN_LAST].map((last) => before(said, last) ?? '');
  for (const name of names) {
    const app = appCalled(name, apps);
    if (app !== null) return { do: 'open', what: app, careful: false };
  }
  return null;
}

/** What stands in front of the ending, however that is spaced. Null when the text ends differently. */
function before(text: string, ending: string): string | null {
  let at = text.length;
  for (const letter of [...ending].reverse()) {
    if (text[at - 1] === ' ') at--;
    if (text[--at] !== letter) return null;
  }
  return text.slice(0, at);
}
