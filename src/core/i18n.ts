/**
 * What OpenDive says in the bar, in the menu of its icon and about each step,
 * in English and in Korean. The settings page and the practice desk keep their
 * words next to their pages.
 */

import { readable } from './keys.ts';
import {
  ServiceError,
  type BodyErrorCode, type EndReason, type Hint, type Language, type Outcome, type Proof, type ProofLevel, type Reason, type ServiceErrorCode, type Step,
} from './types.ts';

/** The steps that do something. The others are words already. */
type Doing = Exclude<Step, { do: 'say' | 'note' | 'done' | 'stuck' | 'ask' }>;

/** How a session can end, besides a service that does not answer. */
type End = Outcome['state'] | Exclude<EndReason, ServiceErrorCode>;

type Hints = Record<Hint['is'], (who: string, more: string) => string>;

/** What the system calls it. Nobody has to understand that, but it can be looked for. */
const inBrackets = (more: string): string => more && ` (${more})`;

// ───────────────────────────── English ─────────────────────────────

const en = {
  quotes: { open: '“', close: '”' },
  bar: {
    ask: 'What should I do?',
    talkHint: (keys: string) => `Or hold ${keys} and say it.`,
    ready: (keys: string, hears: boolean) => (hears ? `Ready. Hold ${keys} and say what I should do, or tap them to type it.` : `Ready. Press ${keys} and type what I should do.`),
    noEars: 'If you would rather talk, choose a service for speech in the settings.',
    answer: 'Your answer',
    typeThere: 'Type it into the program, not here. Then go on.',
    handsEnded: 'The part of OpenDive that moves the mouse has ended, and was started again. Your request is not finished.',
    handsLost: 'The part of OpenDive that moves the mouse keeps ending. Without it, OpenDive cannot do anything here.',
    opening: 'Opening the microphone',
    listening: 'Listening',
    closed: 'The microphone is off. Let go of the keys, and I will use what I heard until then.',
    understanding: 'Writing it down',
    heardNothing: 'I did not hear anything.',
    handsOff: 'I go on as soon as you let go of the mouse and the keyboard.',
    tookOver: 'You took over. Should I go on?',
    paused: 'I am waiting. Should I go on?',
    leftUndone: 'I left that undone.',
    lastStep: (what: string) => `Last step: ${what}`,
    stop: 'Stop',
    goOn: 'Go on',
    settings: 'Open settings',
    another: 'Try another one',
    noModel: 'I need a model to think with. Choose one in the settings.',
    shortcutTaken: (keys: string) => `Another program uses ${keys}. Choose other keys in the settings.`,
  },
  tray: { ask: 'New request', practice: 'Practice desk', settings: 'Settings', quit: 'Quit' },
  yes: 'Allow',
  no: 'Don’t',
  /** What the person says yes or no to. Also read aloud. */
  questions: {
    send: 'May I send this?',
    call: 'May I start this call?',
    delete: 'May I delete or discard this?',
    pay: 'This can cost money. May I go on?',
    cancel: 'This calls something off or ends it. May I go on?',
    publish: 'Others will be able to see this. May I publish it?',
    install: 'This can install, start or remove a program. May I go on?',
    'run-command': 'This gives your computer a command. May I go on?',
    account: 'This is about an account or a security setting. May I go on?',
    permission: 'This gives a permission or accepts terms in your name. May I go on?',
    address: 'You did not name this address, and it may pass information on. May I open it?',
    personal: 'This looks like a private number or a secret key. May I type it?',
    'close-unsaved': 'Unsaved work could be lost. May I go on?',
    unread: 'I could not read what is around this button. May I press it?',
    brain: 'This may be hard to undo. May I go on?',
  } satisfies Record<Reason, string>,
  proofs: {
    shown: 'The screen shows it.',
    reacted: 'The screen changed.',
    nothing: 'Nothing happened.',
    failed: 'That did not work.',
  } satisfies Record<ProofLevel, string>,
  failures: {
    paused: 'Broken off.',
    elevated: 'This window runs as administrator, and I cannot reach it.',
    blocked: 'Windows did not let me.',
    covered: 'You keep this app hidden, so I left it alone.',
    ourselves: 'This is a window of OpenDive itself, so I left it alone.',
    'not-found': 'I found no app of that name.',
    secret: 'Only you type passwords, so I left the field alone.',
    unsupported: 'I cannot do that here.',
    'no-guard': 'I could not tell whether you wanted to take over, so I did not move.',
  } satisfies Record<BodyErrorCode, string>,
  problems: {
    key: 'The service did not accept the key.',
    quota: 'The account has no credit left, or has reached its limit.',
    model: 'The service does not have this model.',
    busy: 'The service cannot answer right now.',
    network: 'The service cannot be reached.',
    refused: 'The service declined to answer.',
    request: 'The service did not understand the question.',
  } satisfies Record<ServiceErrorCode, string>,
  /** What is behind it, and what to do about it. */
  hints: {
    offline: (who, more) => `${who} cannot be reached. Is this computer online?${inBrackets(more)}`,
    'not-running': (who, more) => `Nothing answers at ${who}. Is the program running?${inBrackets(more)}`,
    'needs-address': (who) => `${who} needs the address it has given you.`,
    'no-address': () => 'This needs the address of a server. It begins with http:// or https://.',
    'nothing-there': (_who, more) => `There is nothing at this address.${more && ` Many addresses end with ${more}.`}`,
    'needs-key': (who, more) => `${who} needs a key.${more && ` You get one at ${more}`}`,
    'check-key': (who, more) => `Check the key for ${who}${more && `, or make a new one at ${more}`}`,
    'broken-key': (who) => `The key for ${who} has characters in it that no key has. Copy it again.`,
    silent: (who, more) => `Nothing came from ${who} for ${more} seconds.`,
    'broken-off': (who) => `The answer from ${who} broke off in the middle.`,
    unreadable: (who) => `What came from ${who} cannot be read.`,
    'only-reads': (who) => `${who} cannot look at pictures. Check it again in the settings, and it will get the screen as text.`,
    'small-model': () => 'The screen does not fit into this model. Choose one with a context of at least 16,000 tokens.',
    'small-room': () => 'The screen does not fit into the model. Load it again with a context of at least 16,384 tokens.',
    'long-screen': () => 'There is more text on this screen than the model can read at once.',
  } satisfies Hints as Hints,
  again: (seconds: number) => `I will try again in ${seconds === 1 ? '1 second' : `${seconds} seconds`}.`,
  notTheFirst: (before: number) => `This would be the ${['second', 'third', 'fourth', 'fifth'][before - 1] ?? `${before + 1}th`} time.`,
  /** By the names the browser gives these errors. */
  microphone: {
    NotAllowedError: 'I am not allowed to use the microphone. You can allow it in the privacy settings of your computer.',
    NotFoundError: 'I cannot find a microphone.',
    NotReadableError: 'The microphone does not answer. Another program may be using it.',
    other: 'The microphone does not work.',
  },
  notWritten: 'I could not write down what you said.',
  notSaved: 'That could not be saved, so it only holds until you quit OpenDive.',
  ends: {
    done: 'Done.',
    stuck: 'I cannot get any further.',
    stopped: 'Stopped.',
    failed: 'Something went wrong.',
    turns: 'I tried many times without getting there, so I stopped.',
    dollars: 'This has cost as much as one request may, so I stopped.',
    'no-effect': 'The same step kept doing nothing, so I stopped.',
    circles: 'I kept doing the same few steps, so I stopped.',
    declined: 'The model kept going back to what you said no to, so I stopped.',
    unseen: 'The model says it is done, but the screen does not show it. Please have a look.',
    unanswered: 'I cannot go on without an answer to this.',
    silent: 'The model does not answer in a way I can use. Another model may do better.',
    body: 'I can no longer see the screen or move the mouse.',
  } satisfies Record<End, string>,
  steps: (n: number) => (n === 1 ? '1 step' : `${n} steps`),
  soFar: (n: number) => (n === 0 ? 'Nothing done yet' : `${n === 1 ? '1 step' : `${n} steps`} so far`),
  time: (minutes: number, seconds: string) => (minutes === 0 ? `${seconds} s` : `${minutes} min ${seconds} s`),
  doing(step: Doing, name: string): string {
    switch (step.do) {
      case 'click': {
        const clicking = step.button === 'left' ? { 1: 'Clicking', 2: 'Double-clicking', 3: 'Triple-clicking' }[step.count] : { right: 'Right-clicking', middle: 'Middle-clicking' }[step.button];
        return `${clicking} ${name || 'a spot on the screen'}${step.mods.length > 0 ? ` with ${readable(step.mods)}` : ''}`;
      }
      case 'move': return name === '' ? 'Moving the mouse' : `Moving the mouse to ${name}`;
      case 'drag': return `Dragging ${name || 'something'}`;
      case 'scroll': return `Scrolling ${step.direction}`;
      case 'type': return `Typing ${name || 'a line break'}`;
      case 'press': return `Pressing ${readable(step.keys)}`;
      case 'open': return `Opening ${name}`;
      case 'wait': return 'Waiting';
      case 'look': return 'Looking at the screen';
      case 'point': return `Pointing at ${name}`;
    }
  },
};

// ───────────────────────────── Korean ─────────────────────────────

const ko: typeof en = {
  quotes: { open: '‘', close: '’' },
  bar: {
    ask: '무엇을 할까요?',
    talkHint: (keys) => `${withParticle(keys, '을/를')} 누른 채 말해도 돼요.`,
    ready: (keys, hears) => `준비됐어요. ${withParticle(keys, '을/를')} ${hears ? '누른 채 말하거나, 짧게 눌러서 적어 주세요.' : '누르고 할 일을 적어 주세요.'}`,
    noEars: '말로 하고 싶으시면 설정에서 음성 인식 서비스를 골라 주세요.',
    answer: '답을 적어 주세요',
    typeThere: '여기 말고 프로그램에 직접 입력한 다음 ‘계속하기’를 눌러 주세요.',
    handsEnded: 'OpenDive에서 마우스를 움직이는 부분이 꺼져서 다시 켰어요. 부탁하신 일은 다 끝나지 않았어요.',
    handsLost: 'OpenDive에서 마우스를 움직이는 부분이 자꾸 꺼져요. 그래서 아무 일도 할 수 없어요.',
    opening: '마이크를 켜고 있어요',
    listening: '듣고 있어요',
    closed: '마이크가 꺼졌어요. 손을 떼면 들은 데까지 받아 적을게요.',
    understanding: '받아 적고 있어요',
    heardNothing: '아무 말도 들리지 않았어요.',
    handsOff: '마우스와 키보드에서 손을 떼시면 이어서 할게요.',
    tookOver: '직접 움직이셔서 멈췄어요. 계속할까요?',
    paused: '기다리고 있어요. 계속할까요?',
    leftUndone: '그건 하지 않았어요.',
    lastStep: (what) => `마지막 단계: ${what}`,
    stop: '그만하기',
    goOn: '계속하기',
    settings: '설정 열기',
    another: '다른 일 시켜 보기',
    noModel: '아직 쓸 모델이 없어요. 설정에서 골라 주세요.',
    shortcutTaken: (keys) => `${withParticle(keys, '은/는')} 다른 프로그램이 쓰고 있어요. 설정에서 다른 단축키로 바꿔 주세요.`,
  },
  tray: { ask: '부탁하기', practice: '연습 화면', settings: '설정', quit: '종료' },
  yes: '네',
  no: '아니요',
  questions: {
    send: '이대로 보내도 될까요?',
    call: '지금 전화를 걸어도 될까요?',
    delete: '지우거나 버려도 될까요?',
    pay: '돈이 나갈 수 있어요. 계속해도 될까요?',
    cancel: '취소하거나 끝내게 돼요. 계속해도 될까요?',
    publish: '다른 사람들도 볼 수 있게 돼요. 올려도 될까요?',
    install: '프로그램을 설치하거나 실행하거나 지우게 돼요. 계속해도 될까요?',
    'run-command': '컴퓨터에 명령을 내리게 돼요. 계속해도 될까요?',
    account: '계정이나 보안 설정에 관한 일이에요. 계속해도 될까요?',
    permission: '권한을 주거나 약관에 동의하게 돼요. 계속해도 될까요?',
    address: '말씀하신 적 없는 주소예요. 열면 정보가 함께 넘어갈 수 있어요. 열어도 될까요?',
    personal: '개인 정보나 비밀 키처럼 보여요. 입력해도 될까요?',
    'close-unsaved': '저장하지 않은 내용이 사라질 수 있어요. 계속해도 될까요?',
    unread: '이 버튼 주변에 무엇이 있는지 읽지 못했어요. 눌러도 될까요?',
    brain: '되돌리기 어려울 수 있어요. 계속해도 될까요?',
  },
  proofs: {
    shown: '화면에서 확인했어요.',
    reacted: '화면이 바뀌었어요.',
    nothing: '아무 변화가 없었어요.',
    failed: '잘되지 않았어요.',
  },
  failures: {
    paused: '하다가 멈췄어요.',
    elevated: '관리자 권한으로 실행된 창이라 손댈 수 없어요.',
    blocked: 'Windows가 막았어요.',
    covered: '숨겨 둔 앱이라 건드리지 않았어요.',
    ourselves: 'OpenDive의 창이라 건드리지 않았어요.',
    'not-found': '그런 이름의 앱을 찾지 못했어요.',
    secret: '비밀번호는 직접 입력하셔야 해서 그대로 두었어요.',
    unsupported: '여기서는 할 수 없는 일이에요.',
    'no-guard': '직접 움직이시는지 알 수가 없어서 움직이지 않았어요.',
  },
  problems: {
    key: '서비스가 키를 받아 주지 않았어요.',
    quota: '계정에 남은 금액이 없거나 한도에 닿았어요.',
    model: '이 서비스에는 그런 모델이 없어요.',
    busy: '지금은 서비스가 대답하지 못해요.',
    network: '서비스에 연결할 수 없어요.',
    refused: '서비스가 답하지 않겠다고 했어요.',
    request: '서비스가 질문을 알아듣지 못했어요.',
  },
  hints: {
    offline: (who, more) => `${who}에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.${inBrackets(more)}`,
    'not-running': (who, more) => `${who}에서 응답이 없어요. 프로그램이 켜져 있는지 확인해 주세요.${inBrackets(more)}`,
    'needs-address': (who) => `${who}에서 받은 주소를 넣어 주세요.`,
    'no-address': () => 'http://나 https://로 시작하는 서버 주소를 넣어 주세요.',
    'nothing-there': (_who, more) => `이 주소에는 아무것도 없어요.${more && ` ${more}로 끝나는 주소가 많아요.`}`,
    'needs-key': (who, more) => `${withParticle(who, '을/를')} 쓰려면 키가 필요해요.${more && ` 여기서 만들 수 있어요: ${more}`}`,
    'check-key': (who, more) => `${who} 키가 맞는지 확인해 주세요.${more && ` 새로 만드는 곳: ${more}`}`,
    'broken-key': (who) => `${who} 키에 들어갈 수 없는 글자가 섞여 있어요. 다시 복사해서 넣어 주세요.`,
    silent: (who, more) => `${who}에서 ${more}초 동안 아무것도 오지 않았어요.`,
    'broken-off': (who) => `${who}에서 오던 답이 중간에 끊겼어요.`,
    unreadable: (who) => `${who}에서 온 답을 읽을 수 없어요.`,
    'only-reads': (who) => `${withParticle(who, '은/는')} 그림을 볼 수 없어요. 설정에서 다시 확인하면 화면을 글자로 알려 줘요.`,
    'small-model': () => '화면 내용이 이 모델에 다 들어가지 않아요. 한 번에 16,000토큰 이상 읽을 수 있는 모델을 골라 주세요.',
    'small-room': () => '화면 내용이 모델에 다 들어가지 않아요. 컨텍스트 길이를 16,384토큰 이상으로 잡아 다시 불러와 주세요.',
    'long-screen': () => '이 화면에는 모델이 한 번에 읽을 수 있는 것보다 글이 많아요.',
  },
  again: (seconds) => `${seconds}초 뒤에 다시 해 볼게요.`,
  notTheFirst: (before) => `이번이 ${['두 번째', '세 번째', '네 번째', '다섯 번째'][before - 1] ?? `${before + 1}번째`}예요.`,
  microphone: {
    NotAllowedError: '마이크를 쓸 권한이 없어요. 컴퓨터의 개인 정보 설정에서 허용해 주세요.',
    NotFoundError: '마이크를 찾지 못했어요.',
    NotReadableError: '마이크가 응답하지 않아요. 다른 프로그램이 쓰고 있을 수 있어요.',
    other: '마이크가 작동하지 않아요.',
  },
  notWritten: '말씀을 받아 적지 못했어요.',
  notSaved: '저장하지 못했어요. 그래서 OpenDive를 종료할 때까지만 적용돼요.',
  ends: {
    done: '다 했어요.',
    stuck: '더는 진행할 수 없어요.',
    stopped: '멈췄어요.',
    failed: '문제가 생겼어요.',
    turns: '여러 번 해 봤지만 끝내지 못해서 멈췄어요.',
    dollars: '한 번에 쓸 수 있는 비용을 다 써서 멈췄어요.',
    'no-effect': '같은 동작을 되풀이해도 변화가 없어서 멈췄어요.',
    circles: '같은 일을 계속 되풀이하고 있어서 멈췄어요.',
    declined: '하지 말라고 하신 일을 모델이 자꾸 다시 하려고 해서 멈췄어요.',
    unseen: '모델은 다 했다고 하는데 화면에서는 확인되지 않아요. 직접 한번 봐 주세요.',
    unanswered: '이 질문의 답을 알아야 계속할 수 있어요.',
    silent: '모델이 알아들을 수 있는 답을 주지 않아요. 다른 모델로 바꿔 보세요.',
    body: '더는 화면을 보거나 마우스를 움직일 수 없어요.',
  },
  steps: (n) => `${n}단계`,
  soFar: (n) => (n === 0 ? '아직 한 일이 없어요' : `지금까지 ${n}단계`),
  time: (minutes, seconds) => (minutes === 0 ? `${seconds}초` : `${minutes}분 ${seconds}초`),
  doing(step, name) {
    switch (step.do) {
      case 'click': return [
        step.mods.length > 0 ? `${readable(step.mods)} 누른 채` : '', name || '화면 한 곳',
        { left: '', right: '오른쪽 버튼으로', middle: '가운데 버튼으로' }[step.button], { 1: '', 2: '두 번', 3: '세 번' }[step.count], '누르는 중',
      ].filter((word) => word !== '').join(' ');
      case 'move': return name === '' ? '마우스 옮기는 중' : `${withParticle(name, '으로/로')} 마우스 옮기는 중`;
      case 'drag': return `${name || '화면에서'} 끌어 옮기는 중`;
      case 'scroll': return `${{ up: '위로', down: '아래로', left: '왼쪽으로', right: '오른쪽으로' }[step.direction]} 스크롤하는 중`;
      case 'type': return `${name || '줄 바꿈'} 입력하는 중`;
      case 'press': return `${readable(step.keys)} 누르는 중`;
      case 'open': return `${name} 여는 중`;
      case 'wait': return '기다리는 중';
      case 'look': return '화면 살펴보는 중';
      case 'point': return `${name} 가리키는 중`;
    }
  },
};

/** Latin words that Koreans read with a consonant at the end: Chrome 크롬, Slack 슬랙, KakaoTalk 카카오톡, Photoshop 포토샵, Reset 리셋. */
const CLOSED = /(?:[mn]|ng|[aiou]me|[aio]ne|ck|[aio]c|\Boo?k|alk|[aeiou]pp?|(?:^|[^aeiou])[aeiou]t|out|(?:[aeio]|[^h]u)b)$/;

/**
 * 메모장을, Notepad를, Excel로: a Korean particle depends on the last sound of
 * the word before it. The pair names the form after a consonant first.
 */
export function withParticle(word: string, pair: '을/를' | '이/가' | '은/는' | '으로/로'): string {
  const [closed, open] = pair.split('/') as [string, string];
  // Quotes are not read, and neither is the (S) in 저장(S).
  const read = word.replace(/(?<=\S)\s*\([^()]*\)(?=[^\p{L}\p{N}]*$)/u, '').match(/\p{Script=Latin}+(?=[^\p{L}\p{N}]*$)|[\p{L}\p{N}](?=[^\p{L}\p{N}]*$)/u)?.[0] ?? '';
  const last = read.slice(-1);
  let ending: 'none' | 'ㄹ' | 'other';
  if (/[가-힣]/.test(last)) {
    const below = (last.charCodeAt(0) - 0xac00) % 28;
    ending = below === 0 ? 'none' : below === 8 ? 'ㄹ' : 'other';
  } else if (/\d/.test(last)) {
    ending = '178'.includes(last) ? 'ㄹ' : '036'.includes(last) ? 'other' : 'none';
  } else if (read.length <= 4 && read === read.toUpperCase()) {
    // PC and HTML are read letter by letter.
    ending = /[LR]/.test(last) ? 'ㄹ' : /[MN]/.test(last) ? 'other' : 'none';
  } else {
    ending = /le?$/i.test(read) ? 'ㄹ' : CLOSED.test(read.toLowerCase()) ? 'other' : 'none';
  }
  return word + (ending === 'none' || (ending === 'ㄹ' && pair === '으로/로') ? open : closed);
}

// ───────────────────────────── put together ─────────────────────────────

/** Names and typed texts can be long, and have lines. */
function shortened(text: string, room: number): string {
  const signs = [...text.replace(/\s+/g, ' ').trim()];
  return signs.length <= room ? signs.join('') : `${signs.slice(0, room - 1).join('').trimEnd()}…`;
}

const money = (dollars: number): string => (dollars < 0.001 ? '< $0.001' : `$${dollars.toFixed(dollars < 0.1 ? 3 : 2)}`);

/** Where another model, key or address may help. */
const IN_SETTINGS: ReadonlySet<EndReason | null> = new Set(['key', 'quota', 'model', 'network', 'request', 'silent']);

const TEXTS: Record<Language, typeof en> = { en, ko };

/** 'ko-KR' is Korean. Whoever speaks a language that is missing here gets English. */
export const languageFor = (tag: string | null | undefined): Language =>
  (Object.keys(TEXTS) as Language[]).find((language) => language === tag?.split('-')[0]) ?? 'en';

export function texts(language: Language) {
  const t = TEXTS[language];
  const quoted = (text: string): string => (text.trim() === '' ? '' : `${t.quotes.open}${shortened(text, 40)}${t.quotes.close}`);

  const hint = ({ is, who, more }: Hint): string => t.hints[is](who, more);
  /** What else there is to say about an error: what to do about it, or what the service said, in whatever language that was. */
  const details = (error: unknown): string => {
    if (!(error instanceof ServiceError)) return error instanceof Error ? error.message : String(error);
    return typeof error.details === 'string' ? error.details : hint(error.details);
  };

  /** Exact as long as it is short. */
  const time = (milliseconds: number): string => {
    const seconds = milliseconds / 1000;
    if (seconds < 9.95) return t.time(0, seconds.toFixed(1));
    return t.time(Math.floor(Math.round(seconds) / 60), String(Math.round(seconds) % 60));
  };

  return {
    bar: {
      ...t.bar,
      steps: t.soFar,
      noMicrophone: (problem: string) => (t.microphone as Record<string, string>)[problem] ?? `${t.microphone.other} (${problem})`,
      notUnderstood: (error: unknown) => (error instanceof ServiceError ? `${t.notWritten} ${typeof error.details === 'string' ? t.problems[error.code] : hint(error.details)}` : t.notWritten),
      unsaved: (error: unknown) => `${t.notSaved} (${error instanceof Error ? error.message : String(error)})`,
    },
    tray: t.tray,
    approval: (reason: Reason, before = 0) => ({ question: before > 0 ? `${t.notTheFirst(before)} ${t.questions[reason]}` : t.questions[reason], no: t.no, yes: t.yes }),
    /** What is the matter with the service. */
    problem: (code: ServiceErrorCode) => t.problems[code],
    hint,
    details,
    retry: (code: ServiceErrorCode, seconds: number) => `${t.problems[code]} ${t.again(Math.max(1, Math.round(seconds)))}`,

    /** "Clicking “Save”". What the program calls a thing counts more than what the model calls it. */
    describeStep(step: Step, elementName = ''): string {
      switch (step.do) {
        case 'say': case 'note': case 'done': case 'stuck': return step.text;
        case 'ask': return step.question;
        default: {
          const name = 'label' in step ? elementName || step.label : 'text' in step ? step.text : 'what' in step ? step.what : '';
          return t.doing(step, quoted(name));
        }
      }
    },

    describeProof: ({ level, code }: Proof) => (code ? t.failures[code] : t.proofs[level]),

    /** The last words of a session, what it took, and whether the settings are where to go from here. */
    ending({ state, text, why, error, steps, milliseconds, dollars }: Outcome): { text: string; detail: string; inSettings: boolean } {
      const effort = [steps.length > 0 ? t.steps(steps.length) : '', time(milliseconds), dollars ? money(dollars) : ''].filter((part) => part !== '').join(' · ');
      if (why === null) return { text: text || t.ends[state], detail: effort, inSettings: false };
      // What a service said is hardly ever in the person's language, but it can be what helps them on.
      const more = error !== undefined ? details(error) : state === 'failed' || why === 'unanswered' ? text : '';
      return { text: { ...t.problems, ...t.ends }[why], detail: more === '' ? effort : shortened(more, 200), inSettings: IN_SETTINGS.has(why) };
    },
  };
}

export type Texts = ReturnType<typeof texts>;
