import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { appCalled, findApp } from '../src/core/apps.ts';

/** Start menus as Get-StartApps gives them. */
const ENGLISH = [
  'Uninstall Adobe Photoshop', 'Adobe Photoshop 2024', 'Notepad++', 'Notepad', 'Calculator', 'Paint', 'Paint 3D', 'File Explorer', 'Settings',
  'Google Chrome', 'Uninstall Google Chrome', 'Chrome Remote Desktop', 'Microsoft Edge', 'Firefox', 'Word', 'Excel', 'PowerPoint',
  'Outlook (classic)', 'Outlook (new)', 'Microsoft Teams', 'Microsoft Store', 'Windows Security', 'Windows PowerShell', 'Windows PowerShell (x86)',
  'Windows PowerShell ISE', 'PowerShell 7 (x64)', 'Terminal', 'KakaoTalk', 'Visual Studio Code', 'Visual Studio 2022', 'Visual Studio Installer',
  'Python 3.12 (64-bit)', 'Python 3.12 Manuals (64-bit)', 'IDLE (Python 3.12 64-bit)', 'DaVinci Resolve', 'DaVinci Resolve Manual',
  'OBS Studio (64bit)', '7-Zip File Manager', '7-Zip Help', 'Git Bash', 'Git GUI', 'Sound Recorder', 'VLC media player',
];
const KOREAN = [
  '카카오톡 제거', '카카오톡', '메모장', '계산기', '그림판', '파일 탐색기', '설정', 'Google Chrome', '네이버 웨일', 'Microsoft Edge', 'Word', 'Excel', 'PowerPoint',
  '한글 2022', '한셀 2022', '한글 2022 도움말', '캡처 도구', '작업 관리자', '명령 프롬프트', 'Windows 보안', '사진', '한컴 타자연습', 'Adobe Photoshop 2024', '팟플레이어 64 비트',
];

const asEntries = (names: readonly string[]) => names.map((name, i) => ({ name, id: `app ${i}` }));
const inEnglish = (query: string): string | null => findApp(query, asEntries(ENGLISH))?.name ?? null;
const inKorean = (query: string): string | null => findApp(query, asEntries(KOREAN))?.name ?? null;

/** Left what somebody says, right the name in the Start menu. */
function check(find: (query: string) => string | null, table: Record<string, string | null>): void {
  for (const [query, name] of Object.entries(table)) assert.equal(find(query), name, `"${query}"`);
}

describe('what people call an app', () => {
  test('its own name, however it is written', () => {
    check(inEnglish, {
      Notepad: 'Notepad', notepad: 'Notepad', 'NOTEPAD ': 'Notepad', 'note pad': 'Notepad', 'notepad.exe': 'Notepad', Ｎｏｔｅｐａｄ: 'Notepad',
      'notepad++': 'Notepad++', 'outlook (new)': 'Outlook (new)', 'the calculator': 'Calculator', 'Calculator app': 'Calculator',
    });
    check(inKorean, { 메모장: '메모장', '파일탐색기': '파일 탐색기', '계산기 앱': '계산기', '카카오 톡': '카카오톡', '설정 프로그램': '설정' });
  });

  test('its name in the other language', () => {
    check(inEnglish, {
      메모장: 'Notepad', 계산기: 'Calculator', 그림판: 'Paint', 탐색기: 'File Explorer', 설정: 'Settings', 크롬: 'Google Chrome', '크롬 브라우저': 'Google Chrome',
      엣지: 'Microsoft Edge', 파이어폭스: 'Firefox', 워드: 'Word', 엑셀: 'Excel', 파워포인트: 'PowerPoint', 팀즈: 'Microsoft Teams', 카톡: 'KakaoTalk',
      카카오톡: 'KakaoTalk', 포토샵: 'Adobe Photoshop 2024', 스토어: 'Microsoft Store', 보안: 'Windows Security', 터미널: 'Terminal', 녹음기: 'Sound Recorder',
    });
    check(inKorean, {
      notepad: '메모장', 'Microsoft Paint': '그림판', 'File Explorer': '파일 탐색기', 'Windows Settings': '설정', kakaotalk: '카카오톡', 'naver whale': '네이버 웨일',
      hwp: '한글 2022', 한컴한셀: '한셀 2022', 'Snipping Tool': '캡처 도구', cmd: '명령 프롬프트', 'Windows Security': 'Windows 보안', photos: '사진', potplayer: '팟플레이어 64 비트',
    });
  });

  test('a shorter or a longer name than the Start menu has', () => {
    check(inEnglish, {
      chrome: 'Google Chrome', edge: 'Microsoft Edge', 'microsoft word': 'Word', 'MS Excel': 'Excel', excel: 'Excel', ppt: 'PowerPoint', vscode: 'Visual Studio Code',
      'vs code': 'Visual Studio Code', 'visual studio': 'Visual Studio 2022', python: 'Python 3.12 (64-bit)', powershell: 'Windows PowerShell',
      photoshop: 'Adobe Photoshop 2024', 'paint 3d': 'Paint 3D', store: 'Microsoft Store', 'google chrome browser': 'Google Chrome',
      vlc: 'VLC media player', obs: 'OBS Studio (64bit)',
    });
    check(inKorean, { 웨일: '네이버 웨일', 한글: '한글 2022', '구글 크롬': 'Google Chrome', '어도비 포토샵': 'Adobe Photoshop 2024' });
  });

  test('a part of its name, when only one app has it', () => {
    check(inEnglish, { resolve: 'DaVinci Resolve', davinci: 'DaVinci Resolve', '7zip': '7-Zip File Manager', '7-zip': '7-Zip File Manager', idle: 'IDLE (Python 3.12 64-bit)' });
    check(inKorean, { 타자연습: '한컴 타자연습' });
  });
});

describe('better nothing than something else', () => {
  test('several apps could be meant', () => {
    check(inEnglish, { outlook: null, git: null, studio: null, visual: null });
  });

  test('a word that says too little', () => {
    check(inEnglish, { player: null, recorder: null, google: null, microsoft: null, windows: null, 'the app': null, 'the browser': null, media: null, e: null, '7': null });
    check(inKorean, { 앱: null, 네이버: null, 브라우저: null, 인터넷: null, 구글: null });
  });

  test('it is not installed, or something else was meant', () => {
    check(inEnglish, {
      '': null, '...': null, wordpad: null, 'note': null, slack: null, 'open notepad': null, 'chrome and word': null, 'word document': null,
      'pad': null, 'cel': null, 메모: null, '메일': null,
    });
    assert.equal(findApp('notepad', asEntries(['Notepad++'])), null, 'another program');
    assert.equal(findApp('google mail', asEntries(['Mail'])), null, 'the mail program of somebody else');
    assert.equal(findApp('word', asEntries(['WordPad', 'Password Safe', 'Crossword'])), null);
  });

  test('never an uninstaller', () => {
    check(inEnglish, { 'uninstall google chrome': null, 'uninstall adobe photoshop': null });
    check(inKorean, { '카카오톡 제거': null });
    for (const name of ['Uninstall Slack', 'Slack Uninstaller', 'slack uninstall', 'Slack 제거', 'Slack 삭제']) {
      assert.equal(findApp('slack', asEntries([name])), null, name);
      assert.equal(findApp(name, asEntries([name])), null, name);
      assert.equal(findApp('slack', asEntries([name, 'Slack']))?.name, 'Slack');
    }
  });

  test('never a manual', () => {
    assert.equal(findApp('resolve', asEntries(['DaVinci Resolve Manual', 'Resolve Help'])), null);
    assert.equal(findApp('한글', asEntries(['한글 2022 도움말'])), null);
  });
});

test('the entry comes back as it was, and of two with one name the first', () => {
  const apps = [{ name: 'Excel', id: 'new' }, { name: 'Excel', id: 'old' }];
  assert.equal(findApp('excel', apps), apps[0]);
  assert.equal(findApp('엑셀', apps), apps[0]);
  assert.equal(findApp('excel', []), null);
});

test('only a whole name is enough for a command without a model', () => {
  assert.equal(appCalled('카카오톡', ['KakaoTalk', '카카오톡']), '카카오톡', 'the name itself comes first');
  assert.equal(appCalled('outlook', ['Outlook (classic)']), 'Outlook (classic)');
  assert.equal(appCalled('outlook', ENGLISH), null);
  assert.equal(appCalled('크롬', ENGLISH), 'Google Chrome');
  assert.equal(appCalled('photoshop', ENGLISH), 'Adobe Photoshop 2024');
  assert.equal(appCalled('resolve', ENGLISH), null);
  assert.equal(appCalled('media', ENGLISH), null);
});
