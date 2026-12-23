import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ScriptReader } from '../src/core/script.ts';
import { instant, type Instant } from '../src/core/instant.ts';
import { stepLine } from '../src/core/prompt.ts';
import type { Reason } from '../src/core/types.ts';

const APPS = ['Google Chrome', '메모장', '계산기', 'Excel', '카카오톡', '설정', '파일 탐색기', 'Mail', 'DaVinci Resolve', '네이버 웨일', 'Notepad++', 'Uninstall Zoom'];
const idle: Parameters<typeof instant>[1] = { asking: null, paused: false, apps: APPS };
const asking = { ...idle, asking: 'brain' as Reason };
const paused = { ...idle, paused: true };

/** The script line a command stands for, or what else it means. */
function meaning(words: string, context = idle): string | null {
  const meant = instant(words, context);
  return meant?.kind === 'steps' ? meant.steps.map(stepLine).join('\n') : meant?.kind ?? null;
}

/** Every one of these has to mean the same. */
function all(expected: string | null, context: typeof idle, sayings: readonly string[]): void {
  for (const words of sayings) assert.equal(meaning(words, context), expected, `"${words}"`);
}

describe('commands without a model', () => {
  test('keys and scrolling, spoken or typed, in both languages', () => {
    const table: Record<string, string[]> = {
      'scroll down 5': ['scroll down', 'Scroll down.', 'please scroll down', '아래로', '아래로 내려 줘', '아래로 스크롤', '아래로 스크롤해 줘', '스크롤 내려', '스크롤을 내려 주세요', '화면을 아래로 내려줘', '밑으로'],
      'scroll up 5': ['scroll up', 'Could you scroll up, please?', '위로', '위로 올려 줘', '위로 스크롤', '스크롤 올려 주세요', '화면 위로'],
      'scroll left 5': ['scroll left', '왼쪽으로 스크롤', '왼쪽으로 스크롤해 줘'],
      'scroll right 5': ['scroll right', '오른쪽으로 스크롤해 주세요'],
      'press pagedown': ['page down', '페이지 다운', '한 페이지 아래로', '한 페이지 내려 줘'],
      'press pageup': ['page up', '페이지업', '한 페이지 위로'],
      'press ctrl+home': ['top', 'go to the top', 'go to top', 'Scroll to the top.', 'scroll all the way up', '맨 위로', '맨위로 가 줘', '맨 위로 올려 줘', '제일 위로'],
      'press ctrl+end': ['bottom', 'go to the bottom', 'go to the end', 'scroll all the way down', '맨 아래로', '맨 끝으로', '맨 밑으로 내려 주세요'],
      'press alt+left': ['back', 'go back', 'Go back, please.', '뒤로', '뒤로 가', '뒤로 가기', '뒤로 가 줘'],
      'press alt+right': ['forward', 'go forward', '앞으로', '앞으로 가 줘'],
      'press ctrl+z': ['undo', 'Undo that.', '실행 취소', '실행취소 해 줘', '되돌려 줘', '되돌리기'],
      'press ctrl+y': ['redo', '다시 실행'],
      'press ctrl+c': ['copy', '복사', '복사해', '복사해 줘', '복사 좀 해 줘', '복사를 해 주세요'],
      'press ctrl+v': ['paste', '붙여넣기', '붙여 넣기', '붙여넣어 줘', '붙여넣기 해 줘'],
      'press ctrl+a': ['select all', '모두 선택', '전체 선택해 줘', '전부 선택'],
      'press ctrl+s': ['save', 'Save!', 'can you save please', '저장', '저장해', '저장해 줘', '저장해줘', '저장해 주세요', '저장해 주시겠어요?', '저장하세요', '저장하기', '저장 부탁해요', '저장 좀 해 줄래?', 'ＳＡＶＥ'],
      'press ctrl+f': ['find', '찾기'],
      'press ctrl+t': ['new tab', 'open a new tab', 'open new tab', '새 탭', '새 탭 열어 줘', '새탭열기'],
      'press enter': ['enter', 'press enter', 'hit Enter', '엔터', '엔터 쳐', '엔터 눌러 줘', '엔터 키 눌러 주세요'],
      'press esc': ['escape', 'press escape', 'ESC', 'esc 눌러 줘', '이스케이프'],
    };
    for (const [line, sayings] of Object.entries(table)) all(line, idle, sayings);
  });

  test('opening an app by its name', () => {
    const table: Record<string, string[]> = {
      'open "Google Chrome"': ['open Chrome', 'Open the Chrome browser, please.', 'launch chrome', 'could you start Google Chrome for me?', 'run chrome', '크롬 열어', '크롬 열어 줘', '크롬 브라우저 좀 열어 주세요', '구글 크롬 켜 줘', '크롬 실행해 줘', 'Chrome 열어 줘'],
      'open "메모장"': ['open notepad', '메모장 열어', '메모장열어줘', '메모장을 열어 주세요', '메모장을 열어 주시겠어요?', '메모장 여세요', '메모장 켜', '메모장 띄워 줘', '메모장 실행', '메모장 실행시켜 줘'],
      'open "Notepad++"': ['open notepad++', 'Notepad++ 열어 줘'],
      'open "Excel"': ['open Microsoft Excel', '엑셀 열어 줘', '엑셀 좀 켜 줘'],
      'open "카카오톡"': ['open KakaoTalk', '카톡 켜 줘', '카카오톡 열어 줄래'],
      'open "설정"': ['open settings', '설정 열어 줘'],
      'open "Mail"': ['open my mail', '메일 열어 줘'],
    };
    for (const [line, sayings] of Object.entries(table)) all(line, idle, sayings);
  });

  test('anything more goes to the model', () => {
    all(null, idle, [
      '', ' ', '...', 'open the mail from Kim', 'open Chrome and go to the news', 'open', 'open it', 'open the file', 'open the menu', 'open zoom', 'open resolve', 'run it',
      'start again', 'start the timer', 'scroll down to the comments', 'scroll', 'save it', 'save as', 'save the file as report', 'save the world', 'copy this to Kim', 'copy the first line',
      'paste it into the mail', 'find the invoice', 'find Kim', 'undo the last three changes', 'enter my name', 'press enter twice', 'go back to the first page', 'go to the top of the list',
      'back up my files', 'select all the pictures', 'new tab with the news', 'go', 'next', 'down', 'close', 'write to Kim', 'what is on the screen?',
      '김 대리 메일 열어 줘', '메모장에 저장해 줘', '메모장 열고 인사말 써 줘', '열어 줘', '앱 열어 줘', '불 켜 줘', '블루투스 켜 줘', '파일 저장해 줘', '이거 복사해 줘', '위로해 줘', '위로가 필요해',
      '저장한 파일 열어 줘', '저장하지 마', '복사기 어디 있어?', '아래로 내려서 댓글 읽어 줘', '뒤로 미뤄 줘', '새 탭에서 뉴스 열어 줘', '찾아 줘', '엔터테인먼트 뉴스 보여 줘', '줌 열어 줘',
      '올려 줘', '내려 줘', '다시 실행해 줘', '취소', 'cancel',
    ]);
  });

  test('the steps come through the script unchanged', () => {
    for (const words of ['scroll down', 'press enter', 'undo', 'new tab', '메모장 열어 줘', 'open notepad++']) {
      const meant = instant(words, idle);
      assert.ok(meant?.kind === 'steps');
      const lines = new ScriptReader({ measure: 'thousand', width: 100, height: 100 }).push(`${meant.steps.map(stepLine).join('\n')}\n`);
      assert.deepEqual(lines.map((line) => 'step' in line && line.step), meant.steps, words);
    }
  });
});

describe('stop', () => {
  test('counts at any time', () => {
    for (const context of [idle, asking, paused]) {
      all('stop', context, ['stop', 'Stop!', 'STOP', 'stop stop stop', 'stop it', 'please stop', 'no, stop', 'ok stop', 'wait, stop that', 'halt',
        '멈춰', '멈춰!', '멈춰 줘', '멈춰 주세요', '멈추세요', '그만', '그만해', '그만 좀 해', '그만하세요', '그만둬', '스톱', '중지', '정지', '아니 그만', '야 멈춰', '잠깐, 그만해',
        "That's enough.", 'enough', 'stop this', 'oh, stop', '이제 그만', '이제 그만해 줘', '그만할래요', '아, 그만', 'stop everything', '그만두세요', '아니요, 그만', '스탑 스탑']);
    }
  });

  test('but not when something else is to stop, or nothing', () => {
    for (const context of [idle, asking, paused]) {
      all(null, context, ['stop the music', 'stop at the next page', "don't stop", 'do not stop', 'non-stop', 'the bus stop', '음악 멈춰 줘', '멈추지 마', '그만큼 더 써 줘', '정지 화면 저장해 줘']);
    }
  });
});

test('to wait is not to stop', () => {
  for (const context of [idle, asking, paused]) {
    all('wait', context, ['wait', 'Wait a moment.', 'hold on', 'please wait', 'pause', 'just a second', '잠깐', '잠깐만', '잠깐만요', '잠시만 기다려 주세요', '기다려', '잠깐 멈춰', '일시 정지',
      'not yet', 'wait wait', 'no, wait', 'hang on a sec', 'give me a minute', '아직', '아직요', '아직 안 돼요', '어 잠깐만', '아니 잠깐만', '조금만 기다려 줘']);
    all(null, context, ['wait for the page', 'wait until it is done', 'pause the music', '잠깐 메모장 봐 줘', '기다리는 사람 목록 열어 줘']);
  }
});

describe('yes and no', () => {
  test('count while a yes is awaited', () => {
    all('yes', asking, ['yes', 'Yes.', 'yes!', 'yeah', 'yep', 'ok', 'OK, go ahead', 'okay', 'sure', 'yes please', 'yes, do it', 'go ahead', 'allow', 'of course',
      'yes, go on', 'continue', 'please do', 'you may', "that's fine", 'oh yes', 'um, ok', '네, 계속해 주세요', '계속하세요', '계속해도 됩니다', '하셔도 돼요', '해도 좋아요', '음, 그래', '아 네', 'no problem', "that's right", '맞습니다', '부탁드려요', 'ㄱㄱ',
      '네', '네.', '네네', '네 네', '예', '응', '응응', '그래', '그래요', '좋아요', '허용', '허용해 줘', '해 줘', '네, 해 주세요', '응 그렇게 해', '확인', '오케이', 'ㅇㅇ']);
    all('no', asking, ['no', 'No!', 'no no', 'nope', "don't", 'don’t do it', "no, don't", 'no thanks', 'no, thank you', 'not now', 'never mind', 'cancel',
      '아니', '아니요', '아니오', '아뇨', '안 돼', '안돼요', '하지 마', '하지마세요', '아니 하지 마', '아니요, 하지 마세요', '취소', '취소해 줘', '됐어요', '싫어', 'ㄴㄴ', 'oh no', '아 니요', '아, 아니요', '음 아니요', 'leave it', '됐습니다']);
  });

  test('to look first is no yes, however it is spaced', () => {
    for (const reason of ['send', 'pay', 'delete', 'brain'] as const) {
      all(null, { ...idle, asking: reason }, ['확인해 주세요', '확인 해 주세요', '확인 좀 해 줘', '확인 해', '네, 확인해 주세요', '네 확인 부탁드려요', '확인하세요']);
      all('yes', { ...idle, asking: reason }, ['확인', '네, 확인', '확인.']);
    }
  });

  test('a yes with anything behind it is not a yes', () => {
    all(null, asking, ['yes but not to Kim', 'yes and also delete the draft', 'ok then change the subject first', 'sure?', 'yes?', '네?', '예?', '그래?', '뭐라고?', 'yes no', '네 아니요',
      'not ok', 'not sure', 'do it later', 'I said yes to Kim', '네 그런데 제목부터 고쳐 줘', '응 근데 잠깐', '괜찮아요', 'well done',  '예약', '네이버', '그래서', '어', '음', 'press Bold first', 'why?', 'what?']);
  });

  test('a yes may say what it says yes to', () => {
    const table: Partial<Record<Reason, string[]>> = {
      send: ['Yes, send it.', 'send it', 'Please send it now', 'ok send', '네, 보내 주세요', '응 보내', '그대로 보내 줘', '보내도 돼요', '네 전송해 주세요', '보내세요', '네, 보내셔도 됩니다', '보내도 좋아요'],
      delete: ['yes, delete it', 'delete them', 'delete the files', "don't save it", '네 삭제해 주세요', '응, 지워', '지워도 돼', '저장하지 마세요', '비워 줘'],
      pay: ['yes, buy it', 'place the order', 'book it', '응 결제해 줘', '주문해 주세요', '예매해 주세요'],
      call: ['yes, call', '응 전화 걸어 줘', '걸어 주세요'],
      install: ['install it', '설치해 줘'], publish: ['yes, post it', '네, 올려 주세요'], permission: ['I agree', '동의합니다', '네 동의해요'], unread: ['press it', '눌러 줘'],
      account: ['yes, log me out', '네 로그아웃해 주세요', '변경해도 됩니다'], 'close-unsaved': ['close it', 'yes, restart it', '네, 닫아 주세요', '꺼 줘', '종료해도 돼요', '다시 시작해 줘'],
      cancel: ['yes, cancel it', 'yes, cancel the order', 'ok, call it off', '네, 취소해 주세요', '응 취소', '예약 취소해 주세요', '해지해 주세요'],
    };
    for (const [reason, sayings] of Object.entries(table)) all('yes', { ...idle, asking: reason as Reason }, sayings);
    // To another question the same words are an answer in words of their own, and those are no yes.
    all(null, { ...idle, asking: 'pay' }, ['send it', '응 지워 줘']);
    all(null, { ...idle, asking: 'send' }, ["don't send it", 'do not send it', 'no send it', 'send it to Kim', 'send it later', 'can you send it?', '보내지 마', '안 보내', '아니 보내', '네 보내지 마세요', '내일 보내 줘', '보내 줄래?']);
  });

  test('to a question about calling something off, "cancel" is no yes', () => {
    all('no', { ...idle, asking: 'cancel' }, ['cancel', 'cancel it', '취소', '취소해 줘']);
    all('yes', { ...idle, asking: 'cancel' }, ['yes', '네']);
  });

  test('mean nothing at any other time', () => {
    for (const context of [idle, paused]) all(null, context, ['yes', 'ok', 'sure', 'no', '네', '응', '아니요', '확인']);
  });
});

describe('going on', () => {
  test('counts only while it is paused', () => {
    const sayings = ['continue', 'go on', 'Keep going.', 'resume', 'please continue', '계속', '계속해', '계속해 줘', '계속 진행해 주세요', '이어서 해 줘', '하던 거 계속해'];
    all('continue', paused, sayings);
    all(null, idle, sayings);
    all(null, paused, ['continue with the second mail', "don't continue", '계속 찾아 줘', '계속 말고 처음부터']);
  });

  test('to cancel ends what is paused', () => {
    all('stop', paused, ['cancel', 'never mind', 'forget it', 'quit', '취소', '취소해 줘', '됐어요', '여기까지만 해 줘', '관둬']);
    all(null, idle, ['quit', '여기까지만 해 줘', '관둬']);
  });
});

test('a flood of words is answered at once', () => {
  for (const words of ['네 '.repeat(5000), 'yes yes '.repeat(5000) + 'no', '스크롤 '.repeat(5000), ' '.repeat(50_000), `open ${'a'.repeat(50_000)}`, '좀'.repeat(20_000)]) {
    const began = performance.now();
    const meant: Instant = instant(words, { asking: 'send', paused: true, apps: APPS });
    assert.equal(meant, null);
    assert.ok(performance.now() - began < 1000, `${words.slice(0, 12)} … took ${Math.round(performance.now() - began)} ms`);
  }
});
