import assert from 'node:assert/strict';
import { test } from 'node:test';
import { languageFor, texts, withParticle, type Texts } from '../src/core/i18n.ts';
import { instant } from '../src/core/instant.ts';
import { ServiceError, type BodyErrorCode, type EndReason, type Hint, type Outcome, type ProofLevel, type Reason, type ServiceErrorCode, type Step, type StepRecord, type Target } from '../src/core/types.ts';

const [en, ko] = [texts('en'), texts('ko')];
const HERE: Target = { by: 'spot', spot: { x: 0.5, y: 0.5 } };

// Written as records, so that the type check misses none when one is added.
const REASONS = Object.keys({
  send: 0, call: 0, delete: 0, pay: 0, cancel: 0, publish: 0, install: 0, 'run-command': 0, account: 0, permission: 0, address: 0, personal: 0, 'close-unsaved': 0, unread: 0, brain: 0,
} satisfies Record<Reason, 0>) as Reason[];
const CODES = Object.keys({ key: 0, quota: 0, model: 0, busy: 0, network: 0, refused: 0, request: 0 } satisfies Record<ServiceErrorCode, 0>) as ServiceErrorCode[];
const LEVELS = Object.keys({ shown: 0, reacted: 0, nothing: 0, failed: 0 } satisfies Record<ProofLevel, 0>) as ProofLevel[];
const FAILURES = Object.keys({
  paused: 0, elevated: 0, blocked: 0, covered: 0, ourselves: 0, secret: 0, 'not-found': 0, unsupported: 0, 'no-guard': 0,
} satisfies Record<BodyErrorCode, 0>) as BodyErrorCode[];
const ENDS = Object.keys({
  turns: 0, dollars: 0, 'no-effect': 0, circles: 0, declined: 0, unseen: 0, unanswered: 0, silent: 0, body: 0, key: 0, quota: 0, model: 0, busy: 0, network: 0, refused: 0, request: 0,
} satisfies Record<EndReason, 0>) as EndReason[];
const HINTS = Object.keys({
  offline: 0, 'not-running': 0, 'needs-address': 0, 'no-address': 0, 'nothing-there': 0, 'needs-key': 0, 'check-key': 0, 'broken-key': 0,
  silent: 0, 'broken-off': 0, unreadable: 0, 'only-reads': 0, 'small-model': 0, 'small-room': 0, 'long-screen': 0,
} satisfies Record<Hint['is'], 0>) as Array<Hint['is']>;

const careful = false;
const click = (label: string, more: Partial<Extract<Step, { do: 'click' }>> = {}): Step => ({ do: 'click', at: HERE, button: 'left', count: 1, mods: [], label, careful, ...more });
const outcome = (more: Partial<Outcome> = {}): Outcome => ({
  state: 'done', text: '', why: null, steps: [], insisted: 0, milliseconds: 3210, firstDeedMs: null, turns: 1, usage: { inputTokens: 0, outputTokens: 0 }, dollars: null, ...more,
});
const steps = (n: number): StepRecord[] => Array.from({ length: n }, (_, i) => ({ n: i + 1, step: click('Save'), proof: null, startedAt: 0, endedAt: null }));

const STEPS: Array<[step: Step, english: string, korean: string]> = [
  [click('Save'), 'Clicking “Save”', '‘Save’ 누르는 중'],
  [click('저장'), 'Clicking “저장”', '‘저장’ 누르는 중'],
  [click(''), 'Clicking a spot on the screen', '화면 한 곳 누르는 중'],
  [click('report.txt', { count: 2 }), 'Double-clicking “report.txt”', '‘report.txt’ 두 번 누르는 중'],
  [click('word', { count: 3 }), 'Triple-clicking “word”', '‘word’ 세 번 누르는 중'],
  [click('report.txt', { button: 'right' }), 'Right-clicking “report.txt”', '‘report.txt’ 오른쪽 버튼으로 누르는 중'],
  [click('News', { button: 'middle' }), 'Middle-clicking “News”', '‘News’ 가운데 버튼으로 누르는 중'],
  [click('photo.png', { mods: ['ctrl', 'shift'] }), 'Clicking “photo.png” with Ctrl+Shift', 'Ctrl+Shift 누른 채 ‘photo.png’ 누르는 중'],
  [{ do: 'move', at: HERE, label: 'Help', careful }, 'Moving the mouse to “Help”', '‘Help’로 마우스 옮기는 중'],
  [{ do: 'move', at: HERE, label: '파일', careful }, 'Moving the mouse to “파일”', '‘파일’로 마우스 옮기는 중'],
  [{ do: 'move', at: HERE, label: '편집', careful }, 'Moving the mouse to “편집”', '‘편집’으로 마우스 옮기는 중'],
  [{ do: 'move', at: HERE, label: '', careful }, 'Moving the mouse', '마우스 옮기는 중'],
  [{ do: 'drag', from: HERE, to: HERE, label: 'photo to album', careful }, 'Dragging “photo to album”', '‘photo to album’ 끌어 옮기는 중'],
  [{ do: 'drag', from: HERE, to: HERE, label: '', careful }, 'Dragging something', '화면에서 끌어 옮기는 중'],
  [{ do: 'scroll', at: null, direction: 'down', notches: 5, careful }, 'Scrolling down', '아래로 스크롤하는 중'],
  [{ do: 'scroll', at: null, direction: 'up', notches: 5, careful }, 'Scrolling up', '위로 스크롤하는 중'],
  [{ do: 'scroll', at: null, direction: 'left', notches: 5, careful }, 'Scrolling left', '왼쪽으로 스크롤하는 중'],
  [{ do: 'scroll', at: null, direction: 'right', notches: 5, careful }, 'Scrolling right', '오른쪽으로 스크롤하는 중'],
  [{ do: 'type', text: 'Dear Kim,\n\nhello', careful }, 'Typing “Dear Kim, hello”', '‘Dear Kim, hello’ 입력하는 중'],
  [{ do: 'type', text: '\n', careful }, 'Typing a line break', '줄 바꿈 입력하는 중'],
  [{ do: 'press', keys: ['ctrl', 's'], careful }, 'Pressing Ctrl+S', 'Ctrl+S 누르는 중'],
  [{ do: 'open', what: 'Notepad', careful }, 'Opening “Notepad”', '‘Notepad’ 여는 중'],
  [{ do: 'wait', ms: 500 }, 'Waiting', '기다리는 중'],
  [{ do: 'look' }, 'Looking at the screen', '화면 살펴보는 중'],
  [{ do: 'point', at: HERE, text: 'this switch' }, 'Pointing at “this switch”', '‘this switch’ 가리키는 중'],
  [{ do: 'say', text: 'Hello.' }, 'Hello.', 'Hello.'],
  [{ do: 'ask', question: 'Which one?' }, 'Which one?', 'Which one?'],
];

test('a step is told in a few words', () => {
  for (const [step, english, korean] of STEPS) {
    assert.equal(en.describeStep(step), english);
    assert.equal(ko.describeStep(step), korean);
  }
});

test('the name the program gives counts more than that of the model', () => {
  assert.equal(en.describeStep(click('the blue button'), 'Save as…'), 'Clicking “Save as…”');
  assert.equal(en.describeStep(click('the blue button'), ''), 'Clicking “the blue button”');
});

test('a proof is told without the words that are for the model', () => {
  assert.equal(en.describeProof({ level: 'nothing', detail: 'no change near the target' }), 'Nothing happened.');
  assert.equal(en.describeProof({ level: 'failed', detail: 'the window runs with higher rights', code: 'covered' }), 'You keep this app hidden, so I left it alone.');
  assert.equal(ko.describeProof({ level: 'failed', detail: 'the window runs with higher rights', code: 'covered' }), '숨겨 둔 앱이라 건드리지 않았어요.');
});

test('long names are cut between two signs', () => {
  assert.equal(en.describeStep(click('a'.repeat(40))), `Clicking “${'a'.repeat(40)}”`);
  assert.equal(en.describeStep(click('a'.repeat(41))), `Clicking “${'a'.repeat(39)}…”`);
  assert.equal(en.describeStep(click('😀'.repeat(41))), `Clicking “${'😀'.repeat(39)}…”`);
});

test('a Korean particle follows the last sound', () => {
  const words: Array<[word: string, object: string, way: string]> = [
    ['메모장', '을', '으로'], ['계산기', '를', '로'], ['파일', '을', '로'], ['‘저장’', '을', '으로'], ['‘저장(S)’', '을', '으로'], ['"새 폴더 (2)"', '를', '로'], ['설정…', '을', '으로'],
    ['Notepad', '를', '로'], ['Excel', '을', '로'], ['Google', '을', '로'], ['“File”', '을', '로'], ['Chrome', '을', '으로'], ['LINE', '를', '로'], ['Zoom', '을', '으로'], ['Setting', '을', '으로'],
    ['Slack', '을', '으로'], ['KakaoTalk', '을', '으로'], ['Outlook', '을', '으로'], ['Network', '를', '로'], ['Desk', '를', '로'], ['Music', '을', '으로'], ['Photoshop', '을', '으로'], ['WhatsApp', '을', '으로'], ['Help', '를', '로'],
    ['Reset', '을', '으로'], ['Print', '를', '로'], ['Sheet', '를', '로'], ['Checkout', '을', '으로'], ['Tab', '을', '으로'], ['GitHub', '를', '로'], ['YouTube', '를', '로'], ['Word', '를', '로'], ['Windows', '를', '로'],
    ['OK', '를', '로'], ['Ok', '를', '로'], ['PC', '를', '로'], ['HTML', '을', '로'], ['VPN', '을', '으로'], ['CANCEL', '을', '로'],
    ['Ctrl+Alt+Space', '를', '로'], ['Ctrl+Shift+M', '을', '으로'], ['Ctrl', '을', '로'],
    ['10', '을', '으로'], ['1', '을', '로'], ['F2', '를', '로'], ['3', '을', '으로'], ['MP4', '를', '로'], ['F5', '를', '로'], ['2026', '을', '으로'], ['F7', '을', '로'], ['F8', '을', '로'], ['9', '를', '로'],
  ];
  for (const [word, object, way] of words) {
    assert.equal(withParticle(word, '을/를'), word + object);
    assert.equal(withParticle(word, '으로/로'), word + way);
    assert.equal(withParticle(word, '이/가'), word + (object === '을' ? '이' : '가'));
    assert.equal(withParticle(word, '은/는'), word + (object === '을' ? '은' : '는'));
  }
  // Nobody can say how to read these, but there has to be a sentence.
  for (const word of ['', '★', '設定', '‘(S)’']) assert.match(withParticle(word, '을/를'), /[을를]$/);
});

test('the end says what came of it, and what it took', () => {
  assert.deepEqual(en.ending(outcome({ text: 'The note is saved.', steps: steps(4), dollars: 0.0123 })), { text: 'The note is saved.', detail: '4 steps · 3.2 s · $0.012', inSettings: false });
  assert.deepEqual(ko.ending(outcome({ text: '메모를 저장했어요.', steps: steps(4), dollars: 0.0123 })), { text: '메모를 저장했어요.', detail: '4단계 · 3.2초 · $0.012', inSettings: false });
  // Short commands end without a word of their own.
  assert.deepEqual(en.ending(outcome({ steps: steps(1) })), { text: 'Done.', detail: '1 step · 3.2 s', inSettings: false });
  assert.equal(ko.ending(outcome({ state: 'stopped' })).text, '멈췄어요.');
  assert.equal(en.ending(outcome({ state: 'stuck', text: 'The site wants a password.' })).text, 'The site wants a password.');

  const detail = (more: Partial<Outcome>): string => en.ending(outcome(more)).detail;
  assert.deepEqual([400, 9940, 9960, 59_400, 59_600, 125_000].map((milliseconds) => detail({ milliseconds })), ['0.4 s', '9.9 s', '10 s', '59 s', '1 min 0 s', '2 min 5 s']);
  assert.equal(ko.ending(outcome({ milliseconds: 125_000 })).detail, '2분 5초');
  assert.deepEqual([null, 0, 0.0002, 0.001, 0.0994, 0.25, 3].map((dollars) => detail({ dollars })), ['3.2 s', '3.2 s', '3.2 s · < $0.001', '3.2 s · $0.001', '3.2 s · $0.099', '3.2 s · $0.25', '3.2 s · $3.00']);
});

test('an end nobody wished for says why, and where to go from here', () => {
  const said = 'Example AI: there is no "x"';
  const error = Object.assign(new ServiceError('model', 'Example AI has no model "x": there is no "x"'), { details: said });
  const failed = (more: Partial<Outcome>): Outcome => outcome({ state: 'failed', why: 'model', text: 'for those who look for the fault', steps: steps(2), ...more });
  assert.deepEqual(en.ending(failed({ error })), { text: 'The service does not have this model.', detail: said, inSettings: true });
  assert.equal(ko.ending(failed({ error })).detail, said, 'a service speaks its own language');
  assert.equal(en.ending(failed({ error: new Error('x'.repeat(500)) })).detail.length, 200);
  assert.equal(en.ending(failed({ error: Object.assign(new ServiceError('busy', 'Example AI is busy'), { details: '' }) })).detail, '2 steps · 3.2 s', 'it said nothing that would help');
  // What OpenDive knows itself, it says in the language of the person.
  const details: Hint = { is: 'small-room', who: 'localhost:8080', more: '' };
  assert.match(en.ending(failed({ error: Object.assign(new ServiceError('request', 'no room'), { details }) })).detail, /^The screen does not fit into the model\. Load it again/);
  assert.match(ko.ending(failed({ error: Object.assign(new ServiceError('request', 'no room'), { details }) })).detail, /^화면 내용이 모델에 다 들어가지 않아요\. .+16,384토큰/);
  // The proof is written for the model. A person who reads Korean has nothing from it.
  assert.deepEqual(ko.ending(outcome({ state: 'stuck', why: 'no-effect', text: 'nothing on the screen changed', steps: steps(3) })), {
    text: '같은 동작을 되풀이해도 변화가 없어서 멈췄어요.', detail: '3단계 · 3.2초', inSettings: false,
  });
  assert.deepEqual(ENDS.filter((why) => en.ending(outcome({ state: 'failed', why })).inSettings), ['silent', 'key', 'quota', 'model', 'network', 'request']);
});

test('waiting for a service says for how long', () => {
  assert.equal(en.retry('busy', 1), 'The service cannot answer right now. I will try again in 1 second.');
  assert.equal(en.retry('network', 4.2), 'The service cannot be reached. I will try again in 4 seconds.');
  assert.equal(ko.retry('busy', 0.3), '지금은 서비스가 대답하지 못해요. 1초 뒤에 다시 해 볼게요.');
});

test('trouble with the microphone and the words has a reason', () => {
  assert.match(en.bar.noMicrophone('NotAllowedError'), /privacy settings/);
  assert.equal(en.bar.noMicrophone('AbortError'), 'The microphone does not work. (AbortError)');
  assert.equal(en.bar.notUnderstood(new ServiceError('key', 'whatever')), 'I could not write down what you said. The service did not accept the key.');
  assert.equal(en.bar.notUnderstood('whatever'), 'I could not write down what you said.');
  const details: Hint = { is: 'needs-key', who: 'OpenAI', more: 'https://example.com/keys' };
  assert.equal(ko.bar.notUnderstood(Object.assign(new ServiceError('key', 'whatever'), { details })), '말씀을 받아 적지 못했어요. OpenAI를 쓰려면 키가 필요해요. 여기서 만들 수 있어요: https://example.com/keys');
});

test('a person gets the language they speak, or English', () => {
  assert.deepEqual(['ko', 'ko-KR', 'en-GB', 'de-DE', 'kok-IN', '', null, undefined].map(languageFor), ['ko', 'ko', 'en', 'en', 'en', 'en', 'en', 'en']);
});

test('the words on the buttons also work when they are spoken', () => {
  for (const t of [en, ko]) {
    for (const reason of REASONS) {
      const { yes, no } = t.approval(reason);
      assert.equal(instant(yes, { asking: reason, paused: false, apps: [] })?.kind, 'yes');
      assert.equal(instant(no, { asking: reason, paused: false, apps: [] })?.kind, 'no');
    }
    assert.equal(instant(t.bar.stop, { asking: null, paused: true, apps: [] })?.kind, 'stop');
    assert.equal(instant(t.bar.goOn, { asking: null, paused: true, apps: [] })?.kind, 'continue');
  }
});

/** Every text there is, under the name of its place. */
function everything(t: Texts): Map<string, string> {
  const { talkHint, ready, lastStep, shortcutTaken, steps: soFar, noMicrophone, notUnderstood, unsaved, ...plain } = t.bar;
  return new Map(Object.entries({
    ...plain, ...Object.fromEntries(Object.entries(t.tray).map(([name, text]) => [`tray ${name}`, text])),
    talkHint: talkHint('F2'), 'ready to hear': ready('F2', true), 'ready to read': ready('F2', false), lastStep: lastStep(plain.leftUndone),
    ...Object.fromEntries(HINTS.flatMap((is) => ['', '28'].map((more) => [`hint ${is} ${more}`, t.hint({ is, who: 'OpenDive', more })]))),
    shortcutTaken: shortcutTaken('F2'), 'steps 0': soFar(0), 'steps 1': soFar(1), 'steps 2': soFar(2),
    ...Object.fromEntries(['NotAllowedError', 'NotFoundError', 'NotReadableError', 'AbortError'].map((problem) => [problem, noMicrophone(problem)])),
    notUnderstood: notUnderstood(null), unsaved: unsaved(28),
    ...Object.fromEntries(REASONS.flatMap((reason) => Object.entries(t.approval(reason)).map(([part, text]) => [`${part} ${reason}`, text]))),
    ...Object.fromEntries([1, 2, 5].map((before) => [`done ${before} times before`, t.approval('pay', before).question])),
    ...Object.fromEntries(CODES.map((code) => [`retry ${code}`, t.retry(code, 3)])),
    ...Object.fromEntries(LEVELS.map((level) => [`proof ${level}`, t.describeProof({ level, detail: 'english' })])),
    ...Object.fromEntries(FAILURES.map((code) => [`failure ${code}`, t.describeProof({ level: 'failed', detail: 'english', code })])),
    ...Object.fromEntries((['done', 'stuck', 'stopped', 'failed'] as const).map((state) => [`end ${state}`, t.ending(outcome({ state })).text])),
    ...Object.fromEntries(ENDS.map((why) => [`end ${why}`, t.ending(outcome({ state: 'failed', why })).text])),
  }));
}

test('each text exists in both languages, and in one voice', () => {
  const [english, korean] = [everything(en), everything(ko)];
  assert.deepEqual([...korean.keys()], [...english.keys()]);
  assert.ok(english.size > 80, String(english.size));
  for (const [place, text] of english) assert.match(text, /^[A-Z\d][\x20-\x7e’“”]*$/, place);
  for (const [place, text] of korean) {
    assert.match(text, /[가-힣]/, place);
    // Names stay as they are, everything else is translated.
    assert.doesNotMatch(text.replace(/OpenDive|Windows|F2|AbortError|https?:/g, ''), /[A-Za-z]/, place);
    assert.doesNotMatch(text, /니다|니까|십시오|시오/, place);
    for (const sentence of text.match(/[^.?]+[.?]/g) ?? []) assert.match(sentence, /[요][.?]$/, place);
  }
});

test('what was done before is not asked about as if it were the first time', () => {
  assert.equal(en.approval('pay').question, 'This can cost money. May I go on?');
  assert.deepEqual([1, 5].map((before) => en.approval('pay', before).question), ['This would be the second time. This can cost money. May I go on?', 'This would be the 6th time. This can cost money. May I go on?']);
  assert.deepEqual([2, 5].map((before) => ko.approval('send', before).question), ['이번이 세 번째예요. 이대로 보내도 될까요?', '이번이 6번째예요. 이대로 보내도 될까요?']);
});

test('no two reasons sound the same', () => {
  for (const t of [en, ko]) {
    const questions = REASONS.map((reason) => t.approval(reason).question);
    assert.equal(new Set(questions).size, REASONS.length);
    for (const question of questions) assert.ok(question.endsWith('?') && question.length < 100, question);
  }
});
