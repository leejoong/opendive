/**
 * Finds the program somebody means. People say "Chrome", "크롬" or "the Chrome
 * browser" where the Start menu says "Google Chrome". Starting the wrong
 * program is worse than finding none, so a guess has to be the only one.
 */

export interface AppEntry {
  /** As the Start menu writes it, in the language of Windows. */
  name: string;
  id: string;
}

/** Every line is one program, with the names it goes by. */
const NAMES = `
  notepad, 메모장
  calculator, calc, 계산기
  paint, mspaint, 그림판
  file explorer, explorer, 파일 탐색기, 탐색기
  settings, 설정
  control panel, 제어판
  task manager, taskmgr, 작업 관리자
  command prompt, cmd, 명령 프롬프트
  terminal, wt, 터미널
  powershell, 파워셸, 파워쉘
  snipping tool, 캡처 도구, 캡쳐 도구
  sticky notes, 스티커 메모, 스티키 노트
  camera, 카메라
  photos, 사진
  clock, alarms & clock, 시계, 알람 및 시계
  calendar, 일정, 캘린더, 달력
  mail, 메일
  maps, 지도
  weather, 날씨
  store, 스토어
  security, 보안
  media player, 미디어 플레이어
  sound recorder, voice recorder, 녹음기, 음성 녹음기, 사운드 레코더
  phone link, 휴대폰과 연결
  registry editor, regedit, 레지스트리 편집기
  magnifier, 돋보기
  on-screen keyboard, 화상 키보드
  chrome, google chrome, 크롬, 구글 크롬
  edge, msedge, 엣지
  firefox, mozilla firefox, 파이어폭스
  whale, naver whale, 웨일, 네이버 웨일
  word, winword, 워드
  excel, 엑셀
  powerpoint, powerpnt, ppt, 파워포인트, 피피티
  outlook, 아웃룩
  onenote, 원노트
  onedrive, 원드라이브
  access, msaccess, 액세스
  teams, 팀즈
  copilot, 코파일럿
  한글, 한컴 한글, 한컴오피스 한글, 아래아한글, hwp, hangul
  한셀, 한컴 한셀, 한컴오피스 한셀, hancell
  한쇼, 한컴 한쇼, 한컴오피스 한쇼, hanshow
  kakaotalk, 카카오톡, 카톡
  line, 라인
  telegram, telegram desktop, 텔레그램
  whatsapp, 왓츠앱
  wechat, weixin, 위챗
  discord, 디스코드, 디코
  slack, 슬랙
  zoom, zoom workplace, 줌
  notion, 노션
  obsidian, 옵시디언
  evernote, 에버노트
  figma, 피그마
  chatgpt, 챗지피티, 챗gpt
  claude, 클로드
  gemini, 제미나이
  visual studio code, vs code, 비주얼 스튜디오 코드
  youtube, 유튜브
  youtube music, 유튜브 뮤직
  netflix, 넷플릭스
  spotify, 스포티파이
  itunes, 아이튠즈
  melon, 멜론
  vlc, vlc media player
  potplayer, 팟플레이어, 다음 팟플레이어
  gom player, 곰플레이어
  obs, obs studio
  photoshop, adobe photoshop, 포토샵, 어도비 포토샵
  illustrator, adobe illustrator, 일러스트레이터, 일러스트, 어도비 일러스트레이터
  premiere pro, adobe premiere pro, premiere, 프리미어 프로, 프리미어
  after effects, adobe after effects, 애프터 이펙트, 애프터 이펙츠
  lightroom, adobe lightroom, 라이트룸
  acrobat, adobe acrobat, acrobat reader, adobe acrobat reader, adobe reader, 아크로뱃
  capcut, 캡컷
  blender, 블렌더
  dropbox, 드롭박스
  google drive, 구글 드라이브
  teamviewer, 팀뷰어
  bandizip, 반디집
  alzip, 알집
  alyac, 알약
  steam, 스팀
  roblox, roblox player, 로블록스
  minecraft, minecraft launcher, 마인크래프트
  league of legends, 리그 오브 레전드, 롤`;

/** Words that say no more than that it is a program. */
const FILLERS = new Set(['the', 'app', 'application', 'program', 'browser', 'exe', '앱', '어플', '애플리케이션', '프로그램', '브라우저']);
/** Said or left out at will: "Microsoft Word" and "Word", "Settings" and "Windows Settings". */
const MICROSOFT = new Set(['microsoft', 'ms', 'windows', '마이크로소프트', '윈도우', '윈도우즈']);
/** "2024", "3.12 x64", "64 bit" at the end of a name. */
const VERSION = /^(?:v?\d+|x64|x86|(?:32|64)?(?:bit|비트))$/;

/** Too many programs have one of these in their name, or a maker has many programs. */
const GENERAL = new Set(`
  google adobe naver apple samsung nvidia intel amd hancom autodesk jetbrains
  mail music media photo photos picture video videos player viewer reader editor recorder manager launcher studio office
  file files folder desktop document documents note notes game games tool tools center web internet search phone message
  security update server client service remote control system device driver network printer help pro home new test
  구글 어도비 네이버 다음 애플 삼성 한컴 카카오
  메일 음악 미디어 사진 동영상 비디오 플레이어 뷰어 리더 편집기 녹음기 관리자 오피스 스튜디오
  파일 폴더 문서 노트 메모 게임 도구 센터 웹 인터넷 검색 전화 메시지 보안 업데이트 서버 원격 시스템 장치 네트워크 프린터 도움말 사전`
  .trim().split(/\s+/));

const UNINSTALLER = /uninstall|deinstall|제거|삭제/i;
/** They stand next to a program in the Start menu and are not it. */
const PAPERS = /\b(?:help|manuals?|guide|readme|docs|documentation|release notes|license|faqs?|website)\b|도움말|설명서|홈페이지|웹 ?사이트/i;

const words = (name: string): string[] => name.replace(/[®™©]/g, ' ').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}+#]+/gu) ?? [];
const whole = (name: string): string => words(name).join('');

/** "Windows PowerShell" gives powershell. */
function bare(name: string): string[] {
  const kept = words(name).filter((word) => !FILLERS.has(word) && !MICROSOFT.has(word));
  return kept.length > 0 ? kept : words(name);
}

/** "Adobe Photoshop 2024 (Beta)" gives adobe and photoshop. */
function proper(name: string): string[] {
  const kept = bare(name.replace(/\([^)]*\)/g, ' '));
  while (kept.length > 1 && VERSION.test(kept.at(-1)!)) kept.pop();
  return kept;
}

const PROGRAMS = NAMES.trim().split('\n').map((line) => line.split(',').map(whole));

/** Everything the program is called that is called this. */
function allNames(name: string): string[] {
  const asked = [whole(name), bare(name).join('')];
  return [...asked, ...PROGRAMS.find((names) => asked.some((it) => names.includes(it))) ?? []];
}

/** The installed name that is meant, when the words are the whole name of a program and nothing else. */
export function appCalled(query: string, installed: readonly string[]): string | null {
  const names = installed.filter((name) => !UNINSTALLER.test(name));
  const exact = names.find((name) => whole(name) === whole(query));
  if (exact !== undefined) return exact;
  const wanted = allNames(query);
  // From the closest reading of the installed names to the loosest.
  for (const read of [words, bare, proper]) {
    const found = names.filter((name) => wanted.includes(read(name).join('')));
    if (found.length > 0) return onlyOne(found);
  }
  return null;
}

export function findApp(query: string, apps: readonly AppEntry[]): AppEntry | null {
  const names = apps.map(({ name }) => name);
  const name = appCalled(query, names) ?? onlyOneWith(query, names);
  return apps.find((app) => app.name === name) ?? null;
}

/** The only program that has these words in its name, as "DaVinci Resolve" has "resolve". */
function onlyOneWith(query: string, installed: readonly string[]): string | null {
  const wanted = allNames(query).filter((name) => [...name].length > 1 && !GENERAL.has(name));
  return onlyOne(installed.filter((name) => {
    if (UNINSTALLER.test(name) || PAPERS.test(name)) return false;
    const parts = proper(name);
    // "vs code" is also written "vscode", so words that stand together are compared as one.
    return parts.some((_, from) => parts.some((_, to) => wanted.includes(parts.slice(from, to + 1).join(''))));
  }));
}

function onlyOne(names: readonly string[]): string | null {
  const [first, ...others] = new Set(names);
  return first !== undefined && others.length === 0 ? first : null;
}
