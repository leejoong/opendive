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

const MAY = ['돼', '돼요', '됩니다', '좋아', '좋아요', '좋습니다'];

/** The same phrases as an answer: 보내줘 is also 보내세요, 보내도 돼 and 보내셔도 됩니다. */
function waysToAllow(phrases: string): string[] {
  return [...waysToSay(phrases), ...phrases.split(',').map((phrase) => joined(plainly(phrase))).flatMap((phrase) => {
    const [stem, honours] = phrase.endsWith('하다') ? [`${phrase.slice(0, -2)}해`, `${phrase.slice(0, -2)}하셔`] : [phrase.slice(0, -1), `${phrase.slice(0, -1)}셔`];
    return /하다$|줘$/.test(phrase) ? [`${stem}세요`, ...MAY.flatMap((may) => [`${stem}도${may}`, `${honours}도${may}`])] : [];
  })];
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

/** What slips out before one knows what to say: "oh no", "음, 그래". */
const SOUNDS = /^(?:oh|ah|um|uh|er|erm|hmm|hm|아|어|오|음|흠|에|자|저기) (?=\S)/;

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

const STOP = waysToSay(`stop, stop it, stop that, stop this, stop right now, stop everything, stop here, stop there, stop working, halt, abort, quit it, enough, thats enough, that is enough,
  멈춰줘, 멈추세요, 스톱, 스탑, 그만하다, 그만 그만, 스탑 스탑, 스톱 스톱, 그만할래, 그만할래요, 그만둬줘, 그만두세요, 중지하다, 정지하다, 중단하다`);
/** What slips out before a stop. */
const STOPPING = new Set([...STOP, ...waysToSay('no, ok, okay, yes, hey, wait, 아니, 아니요, 아뇨, 야, 네, 응, 잠깐, 잠깐만, 이제')]);
const WAIT = waysToSay(`wait, wait a moment, wait a minute, wait a second, wait a sec, wait a bit, hold on, hold on a second, hold on a sec, hold on a moment, hold on a minute, hang on, hang on a second, hang on a sec, one moment, one second, one sec,
  just a moment, just a second, just a sec, give me a moment, give me a minute, give me a second, give me a sec, not yet, pause, pause it, pause that,
  잠깐, 잠깐만, 잠깐만요, 잠시만, 잠시만요, 잠깐 기다려줘, 잠깐만 기다려줘, 잠시 기다려줘, 잠시만 기다려줘, 조금만 기다려줘, 잠깐만 있어 봐, 기다려줘, 잠깐 멈춰줘, 잠시 멈춰줘, 일시 정지, 일시 정지하다, 일시 중지, 일시 중지하다,
  아직, 아직요, 아직이요, 아직 안 돼, 아직 안 돼요, 아직 아니야, 아직 아니에요`);
const WAITING = new Set([...WAIT, ...waysToSay('no, hey, ok, okay, 아니, 야')]);
const CANCEL = waysToSay('cancel, cancel it, cancel that, never mind, forget it, quit, end it, 취소하다, 됐어, 됐어요, 됐습니다, 여기까지, 여기까지만, 여기까지 하다, 여기까지만 하다, 관둬, 관둬요');
const CONTINUE = waysToSay(`continue, go on, go ahead, carry on, keep going, resume, proceed, 계속하다, 계속 진행하다, 진행하다, 이어서 하다, 하던 거 계속하다,
  done, im done, all done, its done, thats done, i did it, i have done it, ive done it, i typed it, i have typed it, ive typed it, its in, i am ready, im ready, ready, finished, im finished,
  다 했어, 다 했어요, 했어, 했어요, 했습니다, 다 했습니다, 입력했어, 입력했어요, 입력했습니다, 다 입력했어, 다 입력했어요, 쳤어, 쳤어요, 끝, 끝났어, 끝났어요, 끝냈어, 끝냈어요, 완료, 완료했어, 완료했어요, 완료했습니다`);
const YES = new Set(waysToAllow(`yes, yeah, yep, yup, sure, ok, okay, of course, absolutely, certainly, go ahead, go for it, go on, continue, proceed, carry on, do, do it, do that, do so,
  please do, you may, you may go on, you can, by all means, no problem, allow, allow it, allow this, confirm, approve, approved, sounds good, thats fine, fine, all right, alright, right, thats right, that is right, correct,
  perfect, great, y,
  네, 예, 넵, 네네, 네네네, 응, 응응, ㅇㅇ, ㅇㅋ, ㅇㅋㅇㅋ, ㄱㄱ, 그래, 그래요, 그럼요, 좋아, 좋아요, 좋습니다, 맞아, 맞아요, 맞습니다, 문제없어, 문제없어요, 부탁해, 부탁해요, 부탁드려요, 부탁드립니다, 오케이, 물론, 물론이죠, 물론이지, 당연하지,
  돼, 돼요, 됩니다, 해줘, 하세요, 하셔도 돼, 하셔도 돼요, 하셔도 됩니다, 그러세요, 그렇게 하다, 확인, 허용하다, 승인하다, 진행하다, 계속하다, 계속 진행하다`));
/** To have a look first is no yes, however it is spaced: "확인 해 주세요". Only "확인" is one. */
const LOOK_FIRST = waysToSay('확인하다');
LOOK_FIRST.delete('확인');
const NO = waysToSay(`no, n, nope, leave it, leave it be, dont go on, do not go on, nah, no way, dont, do not, dont do it, dont do that, dont allow, do not allow, not now, never mind,
  cancel, cancel it, cancel that, deny, refuse,
  아니, 아니요, 아니오, 아냐, 아니야, 아뇨, 노, ㄴㄴ, 안 돼, 안 돼요, 안 됩니다, 안 해, 안 해요, 하지 마, 하지 마요, 하지 마세요, 하지 말아줘,
  그러지 마, 그러지 마세요, 싫어, 싫어요, 됐어, 됐어요, 됐습니다, 취소하다, 거부하다, 거절하다, 허용 안 함`);

/**
 * A yes that says what it says yes to: "May I send this?" "Yes, send it." To
 * "May I go on with calling this off?" nobody knows what "cancel" says, and it
 * is a no as long as it stands alone.
 */
const YES_TO: Partial<Record<Reason, string>> = {
  send: 'send, send it, send this, send that, send them, send mail, send email, send message, submit, submit it, 보내줘, 메일 보내줘, 메시지 보내줘, 문자 보내줘, 답장 보내줘, 댓글 달아줘, 답글 달아줘, 그대로 보내줘, 이대로 보내줘, 전송하다, 발송하다, 제출하다, 등록하다',
  call: 'call, call them, 걸어줘, 전화 걸어줘, 전화하다',
  delete: `delete, delete it, delete this, delete that, delete them, delete file, delete files, remove it, remove them, get rid of it, discard it, dont save, dont save it, do not save, do not save it,
    삭제하다, 파일 삭제하다, 지워줘, 지우세요, 지우셔도 돼, 지우셔도 돼요, 지우셔도 됩니다, 비워줘, 버려줘, 버리세요, 저장하지 마, 저장하지 마세요, 저장 안 해도 돼, 저장 안 해도 돼요`,
  pay: 'pay, pay it, pay for it, buy it, order it, book it, reserve it, transfer it, place order, 결제하다, 구매하다, 주문하다, 예약하다, 예매하다, 충전하다, 입금하다, 사줘, 송금하다, 이체하다, 보내줘',
  cancel: `cancel, cancel it, cancel this, cancel that, cancel order, cancel booking, cancel reservation, cancel subscription, call it off,
    취소하다, 예약 취소하다, 주문 취소하다, 구독 취소하다, 해지하다, 구독 해지하다, 환불하다`,
  publish: 'post it, post that, publish, publish it, 올려줘, 올리세요, 게시하다, 공개하다',
  install: 'install, install it, run it, start it, update it, 설치하다, 실행하다, 업데이트하다',
  'run-command': 'run it, run that, 실행하다',
  permission: 'accept, accept it, i accept, agree, i agree, 승인합니다, 허용합니다, 동의하다, 동의합니다, 수락하다, 수락합니다',
  account: 'log out, log me out, sign out, sign me out, change it, 로그아웃하다, 변경하다, 비밀번호 변경하다, 바꿔줘, 바꾸세요, 탈퇴하다',
  address: 'open it, open that, 열어줘, 여세요',
  personal: 'type it, enter it, 입력하다, 적어줘, 적으세요, 써줘, 쓰세요',
  'close-unsaved': 'close, close it, leave, shut down, shut it down, restart, restart it, 다시 시작하다, 재시작하다, 닫아줘, 닫으세요, 종료하다, 꺼줘, 끄세요, 나가줘, 나가세요',
  unread: 'press it, click it, click that, 눌러줘, 누르세요, 클릭하다',
  brain: 'press it, click it, click that, 눌러줘, 누르세요, 클릭하다',
};
const YES_WORDS = new Map(Object.entries(YES_TO).map(([reason, phrases]) => [reason as Reason, new Set([...YES, ...waysToAllow(phrases)])]));

// ───────────────────────────── what was meant ─────────────────────────────

interface Moment {
  /** For what the person is asked for a yes. */
  asking: Reason | null;
  /** The work rests. */
  paused: boolean;
  apps: readonly string[];
}

/** What the words mean at this moment. */
export function instant(words: string, moment: Moment): Instant {
  // "네?" and "OK?" are no answer, they ask back.
  const asksBack = /[?？]/.test(words);
  const said = plainly(words);
  // 아 니요 is a no, and only what is left of 아 네 is a yes.
  return meaning(said, asksBack, moment) ?? (SOUNDS.test(said) ? meaning(said.replace(SOUNDS, ''), asksBack, moment) : null);
}

function meaning(words: string, asksBack: boolean, context: Moment): Instant {
  const said = withoutManners(words);
  if (said === '') return null;
  const parts = withoutArticles(said).split(' ');
  if (only(parts, WAITING) && endsIn(parts, WAIT)) return { kind: 'wait' };
  if (only(parts, STOPPING) && endsIn(parts, STOP)) return { kind: 'stop' };
  if (context.asking) {
    if (only(parts, NO)) return { kind: 'no' };
    if (only(parts, YES_WORDS.get(context.asking) ?? YES) && !asksBack && !endsIn(parts, LOOK_FIRST)) return { kind: 'yes' };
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

const endsIn = (parts: readonly string[], phrases: ReadonlySet<string>): boolean => parts.some((_, i) => phrases.has(parts.slice(i).join('')));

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
