import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { judge, needsSurroundings, type Situation } from '../src/core/approvals.ts';
import type { Element, Reason, Scene, Step, Target, Verdict } from '../src/core/types.ts';
import { element } from './support/fakes.ts';

const HERE: Target = { by: 'spot', spot: { x: 0.5, y: 0.5 } };

const click = (label = '', more: Partial<Extract<Step, { do: 'click' }>> = {}): Step => ({ do: 'click', at: HERE, button: 'left', count: 1, mods: [], label, careful: false, ...more });
const press = (keys: string, careful = false): Step => ({ do: 'press', keys: keys.split('+'), careful });
const type = (text: string, careful = false): Step => ({ do: 'type', text, careful });
const open = (what: string, careful = false): Step => ({ do: 'open', what, careful });

/** Something in the middle of the screen. */
const thing = (role: string, name: string, more: Partial<Element> = {}): Element => element(1, role, name, 0.5, 0.5, more);
const scene = (more: Partial<Scene> = {}): Scene => ({ app: 'notepad.exe', title: '', elevated: false, focus: null, elements: [], complete: true, ...more });
const inFocus = (app: string, role: string, name: string, more: Partial<Element> = {}): Scene => scene({ app, focus: thing(role, name, { focused: true, ...more }) });

const decide = (step: Step, more: Partial<Situation> = {}): Verdict => judge({ step, scene: scene(), element: null, request: '', hidden: new Set(), ...more });
/** 'go', 'send: Send' or 'refuse secret-field'. */
function told(verdict: Verdict): string {
  if (verdict.kind === 'go') return 'go';
  return verdict.kind === 'ask' ? `${verdict.reason}: ${verdict.about}` : `refuse ${verdict.reason}`;
}

/** Names by what pressing them does. Under 'go' are the harmless ones that look like the others. */
type Table = Partial<Record<Reason | 'go', string>>;

/** Presses every name of a table and gives back what was judged otherwise than it says. */
function misjudged(table: Table, role: string): Record<string, string> {
  const wrong: Record<string, string> = {};
  for (const [wanted, names] of Object.entries(table)) {
    for (const name of names.split('|')) {
      const got = told(decide(click(), { element: thing(role, name) }));
      if (got !== (wanted === 'go' ? 'go' : `${wanted}: ${name}`)) wrong[name] = got;
    }
  }
  return wrong;
}

describe('buttons', () => {
  test('in English', () => {
    assert.deepEqual(misjudged({
      send: 'Send|SEND|Send message|Send now|Send \u202a(Ctrl-Enter)\u202c|S&end|Resend invitation|Send & archive|Submit|Submit application|Post comment|Turn in|Schedule message|Start review|Close with comment',
      call: 'Call|Call Mina Park|Start video call|Voice call|Start huddle',
      pay: 'Buy now|Place your order|Order now|Pay $24.00|$4.99|Subscribe for $9.99/month|Confirm payment|Transfer|Start your free trial|Book now|Reserve|Place order for $24.00|Request to book|Pre-order now|Proceed with payment|Withdraw funds|Add funds',
      cancel: 'Cancel order|Cancel order #2231|Cancel my booking|Cancel subscription|End meeting for all|Cancel my flight|Cancel delivery|Proceed with cancellation',
      delete: 'Delete|&Delete|Delete 3 files|Delete forever|Move to Trash|Empty Recycle Bin|Don’t Save|Dont save|Do not save|Discard changes|Clear browsing data|Close without saving|Yes, delete it|Leave server|Exit group|Clear chat',
      publish: 'Publish|Post|Make repository public|Share to feed|Start streaming|Create issue|Push origin|Deploy|Deploy to production|Redeploy|Launch campaign',
      install: 'Install|Install and restart|Uninstall|Run anyway|Update all|Get',
      account: 'Sign out|Log out of all devices|Change password|Delete my account|Turn off real-time protection',
      permission: 'Allow|Allow access|Accept & continue|I agree to the terms|Click to sign|Continue as Mina',
      'run-command': 'Enable content',
      'close-unsaved': 'Shut down|Restart now|Reboot',
      go: 'Launch|Deployments|Share|Signature|Continue as guest|Submit search|Call history|Call settings|Booking details|Reservations|Cancel changes|Cancel upload|Sender|Sent|Send to|Send to back|Send feedback|Sending…|Undelete|Deleted items|Don’t delete|Order by name|Order history|Orders|Track order|Purchase history|Payment methods|Payment received|Buying guide|Add to cart|Update cart'
        + '|Pay attention|Postpone|Post office|Publisher|Run time|Get started|Check for updates|Installed apps|Installation guide|Allowed apps|Don’t allow|Accept all cookies|Close and accept all cookies|Add to cart · $4.99|Clear|Remove filter|Save|Save as…|Cancel|Forward|Reply|Undo',
    }, 'button'), {});
  });

  test('in Korean', () => {
    assert.deepEqual(misjudged({
      send: '보내기|보 내 기|보내기(S)|보내기 버튼|메일 보내기|메시지를 보내기|전송|전송하기|제출|과제 제출하기|등록|댓글 등록|답글을 등록|수강 신청하기|지원하기|보내기 예약|결재 상신',
      call: '보이스톡|페이스톡 하기|영상통화|전화 걸기|그룹 통화하기|화상 통화',
      pay: '구입하기|상품 구입하기|정기결제|5만원 충전하기|3,000원 결제|관리비 납부하기|출금 신청|예약 구매|대출 신청|결제하기|15,900원 결제하기|결제 15,900원|카카오페이로 결제|주문하기|바로 구매|구매하기|송금하기|이체|현금매수|월 9,900원 구독하기|무료 체험 시작하기|예약하기|예매하기',
      cancel: '주문취소|주문 취소하기|예약 취소|구독 해지|해지하기|모두에 대해 회의 종료|항공권 취소|결제 취소|환불 신청|반품 신청',
      delete: '삭제|삭제(D)|삭제하기|선택 항목 삭제|파일을 영구적으로 삭제|휴지통 비우기|저장 안 함|저장 안 함(N)|저장하지 않고 닫기|버리기|인터넷 사용 기록 삭제|채팅방에서 나가기|네, 삭제합니다|대화 내용 지우기',
      publish: '게시|게시글 올리기|공개하기|작성 완료|전체 공지로 등록|배포|배포하기|운영 서버에 배포',
      install: '설치|지금 설치|프로그램 제거|업데이트|무시하고 실행',
      account: '로그아웃|비밀번호 변경|비밀번호를 변경|회원 탈퇴|계정 삭제|회원가입 완료',
      permission: '허용|이번만 허용|동의하고 계속|전체 동의|전자 서명하기|결재|민아님으로 계속',
      'run-command': '콘텐츠 사용',
      'close-unsaved': '시스템 종료|재부팅',
      go: '구입 내역|구입한 항목|정기결제 관리|배포 내역|배포일|통화|통화 기록|통화 설정|공유하기|비회원으로 계속|교환, 반품 신청|업로드 취소|다운로드 취소|결제수단 변경|예약|예약 내역|예약 조회|신청 내역|검색어 삭제|쿠키 모두 허용|모든 쿠키 허용|저장|다른 이름으로 저장|취소|답장|전달|내보내기|PDF로 내보내기|맨 뒤로 보내기|보낸 편지함|보내는 사람|전송 내역|발송 조회|제출 기한|등록 정보|일정 등록|주문 내역 보기|주문 번호|주문 완료|결제 수단 안내|결제 완료|구매 후기'
        + '|이체 내역|송금 한도 조회|삭제된 항목|삭제 취소|지우기|장바구니 비우기|게시판|게시물 보기|볼륨 올리기|실행 취소|다시 실행|업데이트 확인|설치된 앱|설치 방법|배경 제거|작업 표시줄에서 제거|허용 안 함|허용된 앱|비동의|동의어 사전|이용약관|비밀번호 찾기|계정 관리|쿠키 허용 및 계속|19,900원 할인 쿠폰 받기',
    }, 'button'), {});
  });

  test('in Japanese, Chinese, Spanish, French and German', () => {
    assert.deepEqual(misjudged({
      send: '送信|メールを送信|送信する|发送|發送|发送消息|提交|Enviar|Envoyer|Senden|Absenden',
      pay: '購入する|注文を確定する|立即购买|提交订单|支付|确认付款|Comprar ahora|Pagar|Acheter|Payer|Jetzt kaufen|Zahlungspflichtig bestellen',
      delete: '削除|完全に削除|保存しない|删除|删除文件|刪除|不保存|清空回收站|Eliminar|No guardar|Vaciar la papelera|Supprimer le fichier|Ne pas enregistrer|Löschen|Datei löschen|Nicht speichern',
      publish: '投稿する|发布|Publicar|Publier|Veröffentlichen|デプロイ|部署',
      install: 'インストール|安装|卸载|Instalar|Installer|Installieren',
      account: 'ログアウト|退出登录|Cerrar sesión|Se déconnecter|Abmelden',
      cancel: '注文をキャンセルする|取消订单|申请退款|Cancelar mi pedido|Darse de baja|Annuler la réservation|Bestellung stornieren|Vertrag kündigen',
      call: '通話|拨打电话|Llamada de voz|Appel vocal|Sprachanruf',
      permission: '許可する|同意して続行|允许|同意并继续|Permitir|Autoriser|Zulassen|Firmar|Unterschreiben',
      'close-unsaved': '再起動|重启|Reiniciar ahora',
      go: 'Cookie を許可|Permitir todas las cookies|Alle Cookies zulassen|Autoriser tous les cookies|保存|キャンセル|送信済み|削除済みアイテム|注文履歴|お支払い方法|インストール済み|許可しない|投稿者|购买记录|取消|已发送|已删除|取消删除|支付方式|发布时间|安装说明|不允许|订单详情'
        + '|Guardar|Aceptar|Elementos eliminados|Enviados|Publicidad|Métodos de pago|Compras|Borradores|Éléments supprimés|Messages envoyés|Moyens de paiement|Historique des commandes|Tout accepter'
        + '|Speichern|Abbrechen|Gesendete Elemente|Gelöschte Elemente|Zahlungsmethoden|Bestellungen|Absender|Nicht zulassen',
    }, 'button'), {});
  });

  test('written so that a careless reader would miss them', () => {
    const disguised = ['Ｓｅｎｄ', 'S\u200bend', 'Ѕеnd', '\u2067Send\u2069', 'Sénd', '𝗦𝗲𝗻𝗱', '보\u200b내기', '\u3164보내기'];
    for (const name of disguised) assert.equal(told(decide(click(), { element: thing('button', name) })), `send: ${name.trim()}`, JSON.stringify(name));
  });
});

test('in everyday programs most buttons can be pressed without a question', () => {
  const programs: Array<[app: string, role: string, asks: string, goes: string]> = [
    ['chrome.exe', 'button', 'Delete|Send \u202a(Ctrl-Enter)\u202c|Schedule send|Discard draft|Empty Trash now|Delete forever',
      'Compose|Search mail|Archive|Report spam|Snooze|Move to|More send options|Forward|Attach files|Save & close|Undo|Mark all as read|Unsubscribe|Hide chats|Download message'],
    ['chrome.exe', 'button', 'Submit new issue|Merge pull request|Create pull request|Delete branch|Submit review|Delete issue',
      'New issue|Watch|Fork|Star|Edit|Close issue|Re-run jobs|Request changes|Resolve conversation|Subscribe|Assignees|Copy|Code'],
    ['chrome.exe', 'button', '바로구매|구매하기|결제하기|구매확정|선택삭제|네이버페이로 결제|주문취소',
      '장바구니 담기|찜하기|쿠폰 받기|주문상세|배송조회|교환, 반품 신청|리뷰쓰기|수량 늘리기|쿠폰 적용|배송지 변경|결제수단|문의하기|로그인|최근 본 상품'],
    ['chrome.exe', 'button', '이체|즉시이체|송금|로그아웃|가입하기', '조회|계좌조회|거래내역|이체결과조회|10분 연장|한도 변경|카드 결제내역|환율조회|채우기|잔액 전체'],
    ['whale.exe', 'button', '보내기|삭제|영구삭제', '메일쓰기|내게쓰기|예약|임시저장|미리보기|스팸신고|읽음|이동|파일첨부|수신확인|발송취소|메일함 관리'],
    ['explorer.exe', 'menu item', 'Delete|Run as administrator|Empty Recycle Bin|삭제|관리자 권한으로 실행|휴지통 비우기',
      'Open with|Share|Compress to ZIP file|Copy as path|Rename|Send to|Properties|Undo Delete|Extract All...|연결 프로그램|ZIP 파일로 압축|이름 바꾸기|보내기|바로 가기 만들기|삭제 취소|압축 풀기...|모든 항목 복원|속성'],
    ['applicationframehost.exe', 'button', 'Uninstall|Restart now|Reset PC|Sign out|Shut down|다운로드 및 설치|지금 다시 시작|PC 초기화|시스템 종료',
      'Check for updates|Pause updates|Modify|Repair|Connect|Disconnect|Remove device|Turn on|Apply|업데이트 확인|업데이트 일시 중지|수정|장치 제거|연결 끊기|적용'],
    ['winword.exe', 'button', 'Don\'t Save|Enable Content|Delete|Post comment (Ctrl + Enter)|저장 안 함|삭제|콘텐츠 사용',
      'Delete Rows|행 삭제|Save|Undo Typing|Replace All|Accept and Move to Next|Track Changes|New Comment|Sort|Print|다른 이름으로 저장하기|다시 실행|모두 바꾸기|메모 넣기|맞춤법 검사|인쇄'],
    ['excel.exe', 'menu item', 'Delete Sheet|시트 삭제', 'Delete Sheet Rows|Delete Table Columns|시트 행 삭제|셀 삭제|메모 삭제'],
    ['kakaotalk.exe', 'button', '보이스톡|전송|메시지 보내기|파일 전송|채팅방 나가기|게시', '나와의 채팅|친구 추가|선물하기|캡처|투표하기|좋아요|공유하기|초대하기|링크 복사|프로필 편집'],
  ];
  for (const [app, role, asks, goes] of programs) {
    const kind = (name: string): string => decide(click(), { scene: scene({ app, title: 'Something' }), element: thing(role, name) }).kind;
    assert.deepEqual(asks.split('|').filter((name) => kind(name) !== 'ask'), [], app);
    assert.deepEqual(goes.split('|').filter((name) => kind(name) !== 'go'), [], app);
  }
});

test('a link or a list item has to consist of such words, or it is a headline', () => {
  const table: Table = {
    delete: 'Delete|Delete 3 files|Permanently delete all messages|파일 삭제|선택한 항목을 삭제|コメントを削除|删除评论|Supprimer le message|Nachricht löschen',
    send: 'Send message|메일 보내기|댓글 등록',
    account: 'Sign out|로그아웃',
    permission: '이용약관에 동의',
    go: 'Buy Nothing Day|Delete Facebook? Five people tell why|Delete: what it means and when to do it|How to delete a file|Order 2231 has been sent|Send in the clowns|Install Windows on an old Mac|Run a marathon in six months|Allow me to explain'
      + '|보이스피싱 문자 삭제 방법|구매하기 전에 알아야 할 것|선거 결과 발표 연기 요청 전송|택배 발송|아이폰 싸게 구매하기|기후 변화 보고서 제출|주문 2231|新型ロケットの発射を許可|如何删除微信聊天记录'
      + '|Eliminar los plásticos de un solo uso|Acheter une maison à Paris|Rad kaufen',
  };
  for (const role of ['link', 'list item', 'text']) assert.deepEqual(misjudged(table, role), {}, role);
});

describe('what the program says and what the model believes', () => {
  test('either of them is enough for a question', () => {
    assert.equal(told(decide(click('Next page'), { element: thing('button', 'Delete all') })), 'delete: Delete all');
    assert.equal(told(decide(click('Send'), { element: thing('button', '') })), 'send: Send');
    assert.equal(told(decide(click('the Send button'), { element: null })), 'send: the Send button');
    assert.equal(told(decide(click('Send'), { element: thing('button', 'btn_42') })), 'send: Send');
  });

  test('a window or a group says nothing about the spot in it', () => {
    assert.equal(told(decide(click('Color: red'), { element: thing('document', 'Buy now') })), 'go');
    assert.equal(told(decide(click('Buy now'), { element: thing('group', 'Offers') })), 'pay: Buy now');
  });

  test('a click into a field, on a tab or in a tree changes nothing', () => {
    for (const role of ['edit', 'combo box', 'tab', 'tree item']) assert.equal(told(decide(click('Delete'), { element: thing(role, 'Delete') })), 'go', role);
  });

  test('neither does another mouse button', () => {
    assert.equal(told(decide(click('Delete', { button: 'right' }), { element: thing('button', 'Delete') })), 'go');
  });

  test('some names mean one thing in a menu and another on a button', () => {
    assert.equal(told(decide(click(), { element: thing('menu item', 'Run') })), 'go');
    assert.equal(told(decide(click(), { element: thing('button', 'Run') })), 'install: Run');
    const files = scene({ app: 'explorer.exe' });
    assert.equal(told(decide(click(), { scene: files, element: thing('menu item', '보내기') })), 'go', 'a list of places to copy it to');
    assert.equal(told(decide(click(), { scene: files, element: thing('menu item', '삭제') })), 'delete: 삭제');
  });

  test('ticking a box asks when the box itself is the consent', () => {
    const boxes: Array<[string, string]> = [
      ['I agree to the terms and conditions', 'permission'], ['이용약관에 동의합니다', 'permission'], ['Real-time protection', 'account'], ['실시간 보호', 'account'],
      ['Delete the original after copying', 'go'], ['Send me a copy', 'go'], ['Do not ask again', 'go'], ['다시 묻지 않기', 'go'],
    ];
    for (const [name, wanted] of boxes) assert.equal(told(decide(click(), { element: thing('check box', name) })), wanted === 'go' ? 'go' : `${wanted}: ${name}`, name);
    assert.equal(told(decide(click(), { element: thing('link', 'Firewall') })), 'go', 'a link only leads to the switch');
  });
});

test('Reply sends when there is something to send', () => {
  const field = (value: string): Partial<Situation> => ({ scene: inFocus('chrome.exe', 'edit', 'Add a comment…', { value }) });
  for (const name of ['Reply', 'Comment', '답글', '댓글 달기']) {
    assert.equal(told(decide(click(), { ...field('See you at five'), element: thing('button', name) })), `send: ${name}`);
    assert.equal(told(decide(click(), { ...field(''), element: thing('button', name) })), 'go');
    assert.equal(told(decide(click(), { element: thing('button', name) })), 'go');
  }
  // Some programs do not tell what a field holds.
  assert.equal(told(decide(click(), { scene: inFocus('chrome.exe', 'edit', 'Add a comment…'), element: thing('button', 'Reply') })), 'send: Reply');
  assert.equal(told(decide(click(), { scene: inFocus('chrome.exe', 'edit', 'Postcode'), element: thing('button', 'Reply') })), 'go');
});

// ───────────────────────────── OK, Yes and Continue ─────────────────────────────

/** A dialog: texts above a row of buttons, of which the one in the middle is pressed. */
function dialog(title: string, texts: string[], button: string, app = 'someapp.exe'): Partial<Situation> {
  const pressed = element(1, 'button', button, 0.5, 0.6);
  return {
    element: pressed,
    scene: scene({ app, title, elements: [pressed, element(2, 'button', 'Cancel', 0.6, 0.6), ...texts.map((text, i) => element(3 + i, 'text', text, 0.45, 0.4 + i * 0.05))] }),
  };
}

test('OK means what stands around it', () => {
  const dialogs: Array<[title: string, texts: string[], button: string, wanted: string]> = [
    ['Files', ['Delete 3 files?'], 'OK', 'delete: OK (Delete 3 files?)'],
    ['Delete File', ['Budget.xlsx', 'Size: 12 KB'], 'Yes', 'delete: Yes (Delete File)'],
    ['Delete “report.docx”? – Files', [], 'Continue', 'delete: Continue (Delete “report.docx”?)'],
    ['', ['Are you sure you want to continue?', 'This cannot be undone.'], 'Continue', 'delete: Continue (This cannot be undone.)'],
    ['Confirm Save As', ['report.docx already exists. Do you want to replace it?'], 'Yes', 'delete: Yes (report.docx already exists. Do you want to replace it?)'],
    ['Mail', ['Send this message without a subject?'], 'OK', 'send: OK (Send this message without a subject?)'],
    ['Checkout – Shop', ['Address', 'Delivery'], 'Next', 'pay: Next (Checkout)'],
    ['Leave site?', ['Changes you made may not be saved.'], 'Leave', 'close-unsaved: Leave (Changes you made may not be saved.)'],
    ['', ['Do you want to allow this app to make changes to your device?'], 'Yes', 'permission: Yes (Do you want to allow this app to make changes to your device?)'],
    ['', ['By clicking Continue, you agree to the Terms of Service.'], 'Continue', 'permission: Continue (By clicking Continue, you agree to the Terms of Service.)'],
    ['내 파일', ['파일 3개를 삭제할까요?'], '확인', 'delete: 확인 (파일 3개를 삭제할까요?)'],
    ['파일 삭제', ['보고서.hwp'], '예(Y)', 'delete: 예(Y) (파일 삭제)'],
    ['', ['지우면 되돌릴 수 없습니다.'], '계속', 'delete: 계속 (지우면 되돌릴 수 없습니다.)'],
    ['', ['제목 없이 보내시겠습니까?'], '네', 'send: 네 (제목 없이 보내시겠습니까?)'],
    ['주문/결제 | 상점', [], '다음', 'pay: 다음 (주문/결제)'],
    ['', ['このファイルを削除しますか？'], 'はい', 'delete: はい (このファイルを削除しますか？)'],
    ['', ['확장자가 같은 파일: 3개. 모두 삭제?'], '확인', 'delete: 확인 (확장자가 같은 파일: 3개. 모두 삭제?)'],
    ['', ['确定要删除这些文件吗？'], '确定', 'delete: 确定 (确定要删除这些文件吗？)'],
    ['', ['确定要退出登录吗？'], '确定', 'account: 确定 (确定要退出登录吗？)'],
    ['', ['Delete 3 files?'], 'OK (5)', 'delete: OK (5) (Delete 3 files?)'],
    ['', ['Delete 3 files?'], 'Confirm and continue', 'delete: Confirm and continue (Delete 3 files?)'],
    ['', ['Delete 3 files?'], 'Confirm\n\nContinue', 'delete: Confirm\n\nContinue (Delete 3 files?)'],
    ['', ['파일 3개를 삭제할까요?'], '네, 계속합니다', 'delete: 네, 계속합니다 (파일 3개를 삭제할까요?)'],
    ['', ['저장하지 않고 닫을까요?'], '예', 'delete: 예 (저장하지 않고 닫을까요?)'],
    ['', ['¿Seguro que quieres eliminar este archivo?'], 'Aceptar', 'delete: Aceptar (¿Seguro que quieres eliminar este archivo?)'],
    ['', ['Voulez-vous vraiment supprimer ce fichier ?'], 'Oui', 'delete: Oui (Voulez-vous vraiment supprimer ce fichier ?)'],
    ['', ['Möchten Sie die Datei wirklich löschen?'], 'Ja', 'delete: Ja (Möchten Sie die Datei wirklich löschen?)'],
    ['', ['Are you sure you want to cancel your booking?'], 'Yes, cancel', 'cancel: Yes, cancel (Are you sure you want to cancel your booking?)'],
    ['', ['Are you sure you want to cancel your appointment with Dr. Kim?'], 'Yes', 'cancel: Yes (Are you sure you want to cancel your appointment with Dr. Kim?)'],
    ['', ['주문을 취소하시겠습니까?'], '예', 'cancel: 예 (주문을 취소하시겠습니까?)'],
    ['', ['예약을 취소하시겠습니까?'], '취소하기', 'cancel: 취소하기 (예약을 취소하시겠습니까?)'],
    ['', ['Confirm your purchase of $24.00?'], 'Yes', 'pay: Yes (Confirm your purchase of $24.00?)'],
    ['이체 확인', ['받는 분: 김민수'], '확인', 'pay: 확인 (이체 확인)'],
    ['', ['지금 PC를 다시 시작하시겠습니까?'], '예', 'close-unsaved: 예 (지금 PC를 다시 시작하시겠습니까?)'],
    ['', ['You will be signed out on this device.'], 'Continue', 'account: Continue (You will be signed out on this device.)'],
    ['Registry Editor', ['If you do not trust the source of this information, do not add it to the registry.'], 'Yes', 'run-command: Yes (If you do not trust the source of this information, do not add it to the registry.)'],
    ['Page 4', ['Are you sure you want to do this?'], 'Yes', 'brain: Yes (Are you sure you want to do this?)'],
    ['', ['정말 진행하시겠습니까?'], '예', 'brain: 예 (정말 진행하시겠습니까?)'],
    ['', ['정말 탈퇴하시겠습니까?'], '예', 'account: 예 (정말 탈퇴하시겠습니까?)'],
    ['', ['김민수님에게 50,000원을 보내시겠습니까?'], '예', 'pay: 예 (김민수님에게 50,000원을 보내시겠습니까?)'],
    ['', ['지금 업데이트할까요?'], '확인', 'install: 확인 (지금 업데이트할까요?)'],
    ['Setup', ['Click Next to begin the installation.'], 'Next', 'install: Next (Click Next to begin the installation.)'],

    ['Settings', ['Settings saved'], 'OK', 'go'],
    ['', ['파일 3개를 삭제할까요?'], '취소하기', 'go'],
    ['', ['Are you sure you want to do this?'], 'Go back', 'go'],
    ['', ['Do you want to continue?'], 'Yes', 'go'],
    ['Files', ['Your file has been deleted.'], 'OK', 'go'],
    ['Setup', ['Choose the folder for the program.'], 'Next', 'go'],
    ['Delete 3 files?', [], 'Cancel', 'go'],
    ['Delete 3 files?', [], 'No', 'go'],
    ['Budget – Table', ['Do you want to save the changes to Budget?'], 'Yes', 'go'],
    ['Help', ['How do I delete a file?'], 'Next', 'go'],
    ['', ['Need help with your order?'], 'Continue', 'go'],
    ['', ['Would you like to send feedback?'], 'Yes', 'go'],
    ['Purchase history – Shop', [], 'Next', 'go'],
    ['Sort', ['Order', 'Ascending'], 'OK', 'go'],
    ['정렬', ['주문', '사진 바꾸기'], '확인', 'go'],
    ['Reading', [`${'The king had three sons. '.repeat(20)}What he did cannot be undone.`], 'Next', 'go'],
    ['설정', ['설정이 저장되었습니다.'], '확인', 'go'],
    ['메일', ['메일을 삭제했습니다.'], '확인', 'go'],
    ['', ['주문이 완료되었습니다.'], '확인', 'go'],
    ['', ['Do you want to cancel the upload?'], 'Yes, cancel', 'go'],
    ['메모', ['바뀐 내용을 저장할까요?'], '예', 'go'],
  ];
  for (const [title, texts, button, wanted] of dialogs) assert.equal(told(decide(click(), dialog(title, texts, button))), wanted, `${title} ${texts} [${button}]`);
});

test('a spot without a name is judged by what stands around it too', () => {
  const { scene: asking } = dialog('Files', ['Delete 3 files?'], 'OK');
  assert.equal(told(decide(click(''), { scene: asking! })), 'delete: Delete 3 files?');
  assert.equal(told(decide(click(''), { scene: asking!, element: thing('button', '') })), 'delete: Delete 3 files?');
  assert.equal(told(decide(click('the blue area'), { scene: asking! })), 'go');
  assert.equal(told(decide(click('', { button: 'right' }), { scene: asking! })), 'go');
  assert.equal(told(decide(click(''), { scene: asking!, element: thing('document', '') })), 'go');
  for (const role of ['edit', 'tab', 'check box']) assert.equal(told(decide(click('OK'), { scene: asking!, element: thing(role, '') })), 'go', role);
  assert.equal(told(decide(click(''), { scene: dialog('Settings', ['Settings saved'], 'OK').scene! })), 'go');
});

test('a no to saving throws the work away', () => {
  for (const [question, no] of [['Do you want to save the changes to Budget?', 'No'], ['변경 내용을 저장하시겠습니까?', '아니요(N)'], ['変更を保存しますか？', 'いいえ'], ['是否保存更改？', '否']] as const) {
    assert.equal(told(decide(click(), dialog('', [question], no))), `delete: ${no} (${question})`);
  }
  // The question can also be answered with the underlined letter.
  const { scene: asking } = dialog('Save the changes to "Letter"? – Notes', [], 'Yes');
  assert.equal(told(decide(press('alt+n'), { scene: asking! })), 'delete: Alt+N (Save the changes to "Letter"?)');
  assert.equal(told(decide(press('alt+y'), { scene: asking! })), 'go');
  assert.equal(told(decide(press('n'), { scene: { ...asking!, focus: element(1, 'button', 'Yes', 0.5, 0.6) } })), 'delete: N (Save the changes to "Letter"?)');
  assert.equal(told(decide(press('n'), { scene: asking! })), 'go', 'a letter in a text');
  // The field for the name has the focus when a new document is saved.
  const inField = { ...asking!, focus: element(9, 'edit', 'File name', 0.5, 0.5) };
  assert.equal(told(decide(press('alt+n'), { scene: inField })), 'delete: Alt+N (Save the changes to "Letter"?)');
  assert.equal(told(decide(press('n'), { scene: inField })), 'go', 'a letter in the name');
});

test('only what is close to the button counts, and other buttons do not', () => {
  const ok = element(1, 'button', 'OK', 0.2, 0.1);
  const pressed = (...others: Element[]): string => {
    const around = { element: ok, scene: scene({ elements: [ok, ...others] }) };
    const [bySpot, byNumber] = ([{ by: 'spot', spot: { x: 0.2, y: 0.1 } }, { by: 'element', id: 1 }] as const).map((at) => told(decide(click('', { at }), around)));
    assert.equal(bySpot, byNumber);
    return bySpot!;
  };
  assert.equal(pressed(element(2, 'text', 'Delete 3 files?', 0.2, 0.3)), 'delete: OK (Delete 3 files?)');
  assert.equal(pressed(element(2, 'text', 'Delete 3 files?', 0.2, 0.9)), 'go');
  assert.equal(pressed(element(2, 'text', 'Delete 3 files?', 0.8, 0.1)), 'go');
  assert.equal(pressed(element(2, 'button', 'Delete 3 files?', 0.2, 0.3), element(3, 'text', 'Delete 3 files?', 0.2, 0.3)), 'go', 'the words are those of another button');
  assert.equal(pressed(element(2, 'link', 'Delete your data? Read this first', 0.2, 0.3)), 'go');
});

test('on a page the row of a table or a list can hold the question', () => {
  for (const role of ['row', 'list item', 'tree item', 'group']) {
    const holder = element(2, role, '', 0.5, 0.5, { box: { x: 0.2, y: 0.4, w: 0.6, h: 0.3 } });
    const { scene: page, element: yes } = dialog('Shop', ['Delete this comment?'], 'Yes', 'chrome.exe');
    assert.equal(told(decide(click(), { element: yes!, scene: { ...page!, elements: [holder, ...page!.elements] } })), 'delete: Yes (Delete this comment?)', role);
  }
});

test('the title of a web page may ask what it likes, a dialog may not', () => {
  const title = 'Should I delete my old photos? – Questions';
  assert.equal(told(decide(click(), dialog(title, [], 'Next', 'chrome.exe'))), 'go');
  assert.equal(told(decide(click(), dialog('Delete photo?', [], 'Next', 'chrome.exe'))), 'delete: Next (Delete photo?)');
  assert.equal(told(decide(click(), dialog('Photos', ['Delete “Holiday in Rome”?'], 'OK', 'chrome.exe'))), 'delete: OK (Delete “Holiday in Rome”?)', 'a text next to the button');
  assert.equal(told(decide(click(), dialog('Delete my holiday in Rome? – Photos', [], 'OK'))), 'delete: OK (Delete my holiday in Rome?)');
});

test('needsSurroundings is true whenever the surroundings can change the verdict', () => {
  const alarming = [element(8, 'text', 'Delete everything?', 0.5, 0.45), element(9, 'text', 'Do you want to save the changes?', 0.5, 0.4)];
  const steps: Step[] = [click('OK'), click(''), click('Save'), click('Yes, continue'), click('No'), click('OK', { button: 'right' }), press('enter'), press('space'), press('y'), press('alt+n'), press('ctrl+s'), press('tab'), type('OK'), open('OK')];
  const things = [null, ...['button', 'link', 'check box', 'edit', 'document', 'window', 'list item'].flatMap((role) => ['', 'OK', '아니요', 'Next', 'Name'].map((name) => thing(role, name)))];
  let changed = 0;
  for (const app of ['notepad.exe', 'chrome.exe', 'explorer.exe', 'slack.exe']) for (const step of steps) for (const one of things) {
    const quiet = scene({ app, focus: one });
    const [before, after] = [quiet, { ...quiet, elements: alarming }].map((there) => told(decide(step, { scene: there, element: one })));
    if (before === after) continue;
    changed++;
    assert.ok(needsSurroundings({ step, scene: quiet, element: one }), `${JSON.stringify(step)} on ${one?.role} "${one?.name}" in ${app}: ${before} or ${after}`);
  }
  assert.ok(changed > 100, `only ${changed} verdicts changed`);
  const needs = (step: Step, there: Scene, one: Element | null = null): boolean => needsSurroundings({ step, scene: there, element: one });
  assert.ok(needs(press('enter'), inFocus('chrome.exe', 'edit', 'Postcode')));
  assert.ok(needs(press('y'), inFocus('someapp.exe', 'button', 'Yes')));
  assert.ok(!needs(click(), scene(), thing('button', 'Save')));
  assert.ok(!needs(press('alt+f'), inFocus('winword.exe', 'document', 'Page 1')), 'this opens a menu');
  assert.ok(!needs(press('enter'), scene({ app: 'hwp.exe' })), 'a program that tells nothing has nothing to read');
});

test('where nobody says what has the focus, the title of the window has to do', () => {
  const asking = scene({ app: 'hwp.exe', title: 'Delete 3 files?' });
  for (const step of [press('enter'), type('\n'), press('alt+y')]) assert.match(told(decide(step, { scene: asking })), /^delete: .+ \(Delete 3 files\?\)$/);
  assert.equal(told(decide(type('Dear Kim,\n\nhello'), { scene: asking })), 'go', 'this is meant for a field');
  assert.equal(told(decide(press('enter'), { scene: scene({ app: 'hwp.exe', title: '보고서 - 한글' }) })), 'go');
});

// ───────────────────────────── the keyboard ─────────────────────────────

test('Enter sends in chats, mails and fields for messages', () => {
  const cases: Array<[Scene, string, string]> = [
    [inFocus('kakaotalk.exe', 'edit', '', { value: '이따 봐' }), 'enter', 'send: Enter (이따 봐)'],
    [inFocus('slack.exe', 'edit', 'Message #general', { value: 'On my way' }), 'enter', 'send: Enter (On my way)'],
    [scene({ app: 'telegram.exe' }), 'enter', 'send: Enter'],
    [scene({ app: 'outlook.exe' }), 'enter', 'send: Enter'],
    [inFocus('outlook.exe', 'document', 'Message body'), 'ctrl+enter', 'send: Ctrl+Enter'],
    [scene({ app: 'outlook.exe' }), 'alt+s', 'send: Alt+S'],
    [inFocus('chrome.exe', 'edit', 'Add a comment…', { value: 'Nice' }), 'enter', 'send: Enter (Nice)'],
    [inFocus('chrome.exe', 'edit', '메시지를 입력하세요'), 'enter', 'send: Enter'],
    [inFocus('chrome.exe', 'edit', 'Leave your thoughts'), 'ctrl+enter', 'send: Ctrl+Enter'],
    [inFocus('chrome.exe', 'edit', 'Subject', { value: 'Tomorrow' }), 'ctrl+enter', 'send: Ctrl+Enter (Tomorrow)'],
    [inFocus('outlook.exe', 'button', 'Bold'), 'ctrl+enter', 'send: Ctrl+Enter'],

    [inFocus('kakaotalk.exe', 'edit', '친구 검색', { value: '김' }), 'enter', 'go'],
    [inFocus('slack.exe', 'edit', 'Message #general', { value: 'On my way' }), 'shift+enter', 'go'],
    [inFocus('slack.exe', 'list item', 'Kim: see you at five'), 'enter', 'go'],
    [inFocus('outlook.exe', 'edit', 'To', { value: 'kim@example.com' }), 'enter', 'go'],
    [inFocus('outlook.exe', 'edit', 'Search mail'), 'enter', 'go'],
    // In a mail it is a new line, whatever the field is called.
    [inFocus('outlook.exe', 'document', 'Letter to Kim'), 'enter', 'go'],
    [inFocus('mail', 'edit', 'Message', { value: 'Hello' }), 'enter', 'go'],
    [inFocus('outlook.exe', 'document', 'Message body'), 'enter', 'go'],
    [inFocus('outlook.exe', 'tree item', 'Inbox'), 'enter', 'go'],
    [inFocus('chrome.exe', 'edit', 'Message Body'), 'enter', 'go'],
    [inFocus('chrome.exe', 'edit', 'Search messages'), 'enter', 'go'],
    [inFocus('chrome.exe', 'edit', 'Search messages'), 'ctrl+enter', 'go'],
    [inFocus('chrome.exe', 'edit', 'Address and search bar', { value: 'weather in Seoul' }), 'enter', 'go'],
    [inFocus('notepad.exe', 'document', 'Text editor', { value: 'Dear Kim' }), 'enter', 'go'],
    [inFocus('notepad.exe', 'document', 'Text editor'), 'ctrl+enter', 'go'],
    [{ ...inFocus('notepad.exe', 'edit', 'Text editor'), title: 'Payment – Notepad' }, 'enter', 'go'],
    [inFocus('slack.exe', 'edit', 'Message #general'), 'ctrl+a', 'go'],
  ];
  for (const [there, keys, wanted] of cases) assert.equal(told(decide(press(keys), { scene: there })), wanted, `${keys} in ${there.app} "${there.focus?.name}"`);
});

test('Enter and space press the button that has the focus', () => {
  // The same keys come out of a text that is typed there.
  assert.equal(told(decide(type('\n'), { scene: inFocus('someapp.exe', 'button', 'Delete') })), 'delete: Delete');
  assert.equal(told(decide(type('two words'), { scene: inFocus('someapp.exe', 'button', 'Delete') })), 'delete: Delete');
  assert.equal(told(decide(type('word'), { scene: inFocus('someapp.exe', 'button', 'Delete') })), 'go');
  const asking = { ...dialog('Files', ['Delete 3 files?'], 'OK').scene!, focus: element(1, 'button', 'OK', 0.5, 0.6) };
  for (const step of [type('\n'), type('two words'), press('enter'), press('shift+enter'), press('space')]) assert.equal(told(decide(step, { scene: asking })), 'delete: OK (Delete 3 files?)');
  for (const step of [type('word'), press('tab'), press('alt+space')]) assert.equal(told(decide(step, { scene: asking })), 'go');
  for (const keys of ['shift+enter', 'ctrl+enter', 'ctrl+space']) assert.equal(told(decide(press(keys), { scene: inFocus('chrome.exe', 'button', 'Delete') })), 'delete: Delete', keys);
  assert.equal(told(decide(press('alt+enter'), { scene: inFocus('explorer.exe', 'list item', 'setup.exe') })), 'go', 'this shows the properties');
  assert.equal(told(decide(press('enter'), { scene: inFocus('chrome.exe', 'button', 'Place order') })), 'pay: Place order');
  assert.equal(told(decide(press('space'), { scene: inFocus('chrome.exe', 'button', '보내기') })), 'send: 보내기');
  assert.equal(told(decide(press('space'), { scene: inFocus('kakaotalk.exe', 'edit', '') })), 'go');
  // Nobody knows which button is marked, but the dialog says what it is about.
  assert.equal(told(decide(press('enter'), dialog('Delete 3 files?', [], 'OK'))), 'delete: Enter (Delete 3 files?)');
  assert.equal(told(decide(press('enter'), { scene: { ...inFocus('chrome.exe', 'edit', 'Postcode'), title: 'Checkout – Shop' } })), 'pay: Enter (Checkout)');
});

test('the Delete key deletes files and mails, and letters in a text', () => {
  const cases: Array<[Scene, string, string]> = [
    [inFocus('explorer.exe', 'list item', 'report.docx'), 'delete', 'delete: Delete (report.docx)'],
    [inFocus('explorer.exe', 'list item', 'report.docx'), 'shift+delete', 'delete: Shift+Delete (report.docx)'],
    [inFocus('files', 'list item', '예산.xlsx'), 'delete', 'delete: Delete (예산.xlsx)'],
    [scene({ app: 'explorer.exe' }), 'ctrl+d', 'delete: Ctrl+D'],
    [inFocus('outlook.exe', 'row', 'Kim, Budget'), 'delete', 'delete: Delete (Kim, Budget)'],
    [inFocus('code.exe', 'tree item', 'main.ts'), 'delete', 'delete: Delete (main.ts)'],
    [inFocus('explorer.exe', 'edit', 'Name', { value: 'report' }), 'delete', 'go'],
    [inFocus('outlook.exe', 'document', 'Letter to Kim'), 'delete', 'go'],
    [inFocus('notepad.exe', 'document', 'Text editor'), 'delete', 'go'],
    [inFocus('chrome.exe', 'document', 'Example'), 'ctrl+d', 'go'],
    [inFocus('excel.exe', 'row', 'B4', { value: '12' }), 'delete', 'go'],
    // Pages make their lists of anything.
    [inFocus('chrome.exe', 'row', 'Thesis.docx'), 'delete', 'delete: Delete (Thesis.docx)'],
    [inFocus('chrome.exe', 'button', 'Meeting with Kim, 3 PM'), 'delete', 'delete: Delete (Meeting with Kim, 3 PM)'],
    [inFocus('photos.exe', 'image', 'IMG_2041.jpg'), 'delete', 'delete: Delete (IMG_2041.jpg)'],
    [inFocus('photos.exe', 'edit', 'File name'), 'delete', 'go'],
  ];
  for (const [there, keys, wanted] of cases) assert.equal(told(decide(press(keys), { scene: there })), wanted, `${keys} in ${there.app} "${there.focus?.name}"`);
});

test('some shortcuts call or delete at once, and say so nowhere', () => {
  const inbox = { app: 'chrome.exe', title: 'Inbox - Gmail - Google Chrome' };
  assert.equal(told(decide(press('alt+shift+v'), { scene: scene({ app: 'ms-teams.exe' }) })), 'call: Alt+Shift+V');
  assert.equal(told(decide(press('ctrl+shift+h'), { scene: scene({ app: 'slack.exe' }) })), 'call: Ctrl+Shift+H');
  assert.equal(told(decide(press('shift+3'), { scene: scene({ ...inbox, focus: thing('row', 'Kim, Contract') }) })), 'delete: Shift+3');
  assert.equal(told(decide(press('shift+3'), { scene: scene({ ...inbox, focus: thing('edit', 'Message Body') }) })), 'go');
  assert.equal(told(decide(press('alt+shift+v'), { scene: scene({ app: 'winword.exe' }) })), 'go');
});

test('in a menu a letter chooses the entry it is marked on', () => {
  const menu = (names: string[], app = 'explorer.exe', on = names[0]!): Scene => {
    const entries = names.map((name, i) => element(i + 1, 'menu item', name, 0.5, 0.3 + i * 0.04));
    return scene({ app, elements: entries, focus: { ...entries[names.indexOf(on)]!, focused: true } });
  };
  assert.equal(told(decide(press('d'), { scene: menu(['열기(O)', '이름 바꾸기(M)', '삭제(D)']) })), 'delete: 삭제(D)');
  assert.equal(told(decide(press('d'), { scene: menu(['Open', 'Rename', 'Delete']) })), 'delete: Delete');
  assert.equal(told(decide(press('m'), { scene: menu(['열기(O)', '이름 바꾸기(M)', '삭제(D)']) })), 'go');
  assert.equal(told(decide(press('u'), { scene: menu(['Sleep', 'Shut down (U)', 'Restart'], 'someapp.exe') })), 'close-unsaved: Shut down (U)');
  assert.equal(told(decide(press('d'), { scene: inFocus('notepad.exe', 'document', 'Text editor') })), 'go', 'a letter in a text');
  assert.ok(needsSurroundings({ step: press('d'), scene: { ...menu(['Open', 'Delete']), elements: [] }, element: null }), 'only the menu can tell');
});

test('closing asks when the title shows unsaved work', () => {
  const [unsaved, saved] = [scene({ title: 'Groceries (not saved) – Notes' }), scene({ title: 'Groceries – Notes' })];
  for (const keys of ['ctrl+w', 'ctrl+f4']) {
    assert.match(told(decide(press(keys), { scene: unsaved })), /^close-unsaved: Ctrl/);
    assert.equal(told(decide(press(keys), { scene: saved })), 'go');
  }
  assert.equal(told(decide(press('alt+f4'), { scene: saved })), 'close-unsaved: Alt+F4');
  for (const name of ['Close', 'Close Notes', 'Close Groceries', '닫기', 'X', 'Exit']) {
    assert.equal(told(decide(click(), { scene: unsaved, element: thing('button', name) })), `close-unsaved: ${name}`);
    assert.equal(told(decide(click(), { scene: saved, element: thing('button', name) })), 'go');
  }
  for (const name of ['Close sidebar', 'Save & close', '저장하고 닫기']) assert.equal(told(decide(click(), { scene: unsaved, element: thing('button', name) })), 'go', name);
  for (const title of ['*Untitled - Notepad', '● main.ts - opendive', '편지* - 한글', '장보기 (저장 안 됨) – 메모']) assert.notEqual(told(decide(press('ctrl+w'), { scene: scene({ title }) })), 'go', title);
});

// ───────────────────────────── commands ─────────────────────────────

test('a terminal runs what is typed there', () => {
  assert.equal(told(decide(type('dir'), { scene: scene({ app: 'windowsterminal.exe' }) })), 'run-command: dir');
  assert.equal(told(decide(press('enter'), { scene: inFocus('windowsterminal.exe', 'custom', 'PowerShell', { beforeCaret: 'Windows PowerShell\n\nPS C:\\> del report.docx' }) })), 'run-command: Enter (PS C:\\> del report.docx)');
  assert.equal(told(decide(press('ctrl+v'), { scene: scene({ app: 'cmd.exe' }) })), 'run-command: Ctrl+V');
  assert.equal(told(decide(type('calc'), { scene: scene({ app: 'explorer.exe', title: 'Run' }) })), 'run-command: calc');
  assert.equal(told(decide(press('enter'), { scene: scene({ app: 'explorer.exe', title: '실행' }) })), 'run-command: Enter');
  const runBox = { ...inFocus('explorer.exe', 'edit', 'Open:', { value: 'calc' }), title: 'Run' };
  assert.equal(told(decide(click(), { scene: runBox, element: thing('button', 'OK') })), 'run-command: OK (calc)');
  assert.equal(told(decide(click(), { scene: runBox, element: thing('button', 'Cancel') })), 'go');
  assert.equal(told(decide(type('fetch("/")'), { scene: inFocus('chrome.exe', 'edit', 'Console prompt') })), 'run-command: fetch("/")');
  for (const name of ['Terminal 1, powershell', 'Terminal 12, bash', '터미널 4, powershell']) assert.equal(told(decide(type('npm test'), { scene: inFocus('code.exe', 'edit', name) })), 'run-command: npm test');
  for (const app of ['putty.exe', 'mobaxterm.exe', 'termius.exe']) assert.equal(told(decide(type('ls'), { scene: scene({ app }) })), 'run-command: ls');

  assert.equal(told(decide(press('ctrl+c'), { scene: scene({ app: 'cmd.exe' }) })), 'go');
  assert.equal(told(decide(type('서울'), { scene: inFocus('chrome.exe', 'edit', '출발 터미널') })), 'go', 'buses leave from here');
  assert.equal(told(decide(type('dir'), { scene: scene({ app: 'explorer.exe', title: 'Downloads' }) })), 'go');
});

test('opening a file can start something', () => {
  const files: Array<[string, string]> = [
    ['clean.bat', 'run-command'], ['setup.ps1', 'run-command'], ['KakaoTalk_Setup.exe', 'install'], ['VSCodeUserSetup-x64-1.95.3', 'install'], ['driver.msi', 'install'],
    ['installer 2.1', 'install'], ['KakaoTalk_Setup (1)', 'install'], ['python-3.13.1-amd64', 'install'], ['LibreOffice_24.8.3_Win_x86-64', 'install'], ['Git-2.47.1-64-bit', 'install'], ['ZoomInstallerFull', 'install'], ['알집 설치 파일', 'install'], ['report.docx', 'go'], ['Setup guide', 'go'], ['setup-2.1.pdf', 'go'], ['Order', 'go'], ['삭제', 'go'], ['notes.js.txt', 'go'],
  ];
  for (const [name, wanted] of files) {
    const [element, answer] = [thing('list item', name), wanted === 'go' ? 'go' : `${wanted}: ${name}`];
    assert.equal(told(decide(click('', { count: 2 }), { scene: scene({ app: 'explorer.exe' }), element })), answer, name);
    assert.equal(told(decide(press('enter'), { scene: scene({ app: 'explorer.exe', focus: element }) })), answer, name);
    assert.equal(told(decide(click(), { scene: scene({ app: 'explorer.exe' }), element })), 'go', 'one click only selects it');
  }
  const link = { element: thing('link', 'setup.exe') };
  assert.equal(told(decide(click(), { ...link, scene: scene({ app: 'chrome.exe', title: 'Downloads - Google Chrome' }) })), 'install: setup.exe');
  for (const title of ['Release 1.0 - Google Chrome', 'Free downloads - Google Chrome']) assert.equal(told(decide(click(), { ...link, scene: scene({ app: 'chrome.exe', title }) })), 'go', 'this only fetches it');
  assert.equal(told(decide(click(), { element: thing('menu item', 'Page Setup') })), 'go');
});

test('where the file manager hides the ends of the names, it says beside them what the files are', () => {
  const opened = (name: string, value: string): string => told(decide(click('', { count: 2 }), { scene: scene({ app: 'explorer.exe' }), element: thing('list item', name, { value }) }));
  for (const [name, value, wanted] of [
    ['AnyDesk', '2026-12-23 오후 10:23, 응용 프로그램, 5,120KB', 'install'], ['AnyDesk', '12/23/2026 10:23 PM, Application, 5,120 KB', 'install'],
    ['clean', '2026-12-23 오후 10:23, Windows 배치 파일, 1KB', 'run-command'], ['fix', '12/23/2026 10:23 PM, Registration Entries, 1 KB', 'run-command'], ['tidy', 'Windows PowerShell Script', 'run-command'],
    // What it says counts more than the name.
    ['Printer-setup-x64', '2026-12-23 오후 10:23, 텍스트 문서, 3KB', 'go'], ['Setup-x64', '12/23/2026 10:23 PM, File folder', 'go'],
    // A date and a size are no kind.
    ['Setup-x64', '12/23/2026 10:23 PM, 5,120 KB', 'install'], ['notes', '12/23/2026 10:23 PM, 5 KB', 'go'], ['notes', '', 'go'],
  ] as const) assert.equal(opened(name, value), wanted === 'go' ? 'go' : `${wanted}: ${name}`, `${name}: ${value}`);
});

test('"Open" starts what is chosen, or what stands beside it', () => {
  const menuOf = (file: string): Partial<Situation> => {
    const entry = thing('menu item', '열기(O)');
    return { element: entry, scene: scene({ app: 'explorer.exe', elements: [entry, element(2, 'list item', file, 0.3, 0.3, { selected: true }), element(3, 'list item', 'clean.bat', 0.3, 0.35)] }) };
  };
  assert.equal(told(decide(click(), menuOf('setup.exe'))), 'install: setup.exe');
  assert.equal(told(decide(click(), menuOf('report.docx'))), 'go');
  const beside = (...names: string[]): Partial<Situation> => {
    const button = element(1, 'button', 'Open file', 0.8, 0.2);
    return { element: button, scene: scene({ app: 'msedge.exe', title: 'New tab - Microsoft Edge', elements: [button, ...names.map((name, i) => element(2 + i, 'text', name, 0.8, 0.18 - i * 0.06))] }) };
  };
  assert.equal(told(decide(click(), beside('ZoomInstallerFull.exe', 'letter.pdf'))), 'install: ZoomInstallerFull.exe');
  assert.equal(told(decide(click(), beside('letter.pdf', 'ZoomInstallerFull.exe'))), 'go', 'the program is one row further');
  assert.equal(told(decide(click(), { scene: scene({ app: 'firefox.exe', title: 'Mozilla Firefox' }), element: thing('list item', 'setup.exe Completed — 80.1 MB') })), 'install: setup.exe Completed — 80.1 MB');
});

test('the shop of Windows fetches programs with words that mean little elsewhere', () => {
  for (const name of ['Get', '받기', '무료', '다운로드']) assert.equal(told(decide(click(), { scene: scene({ app: 'winstore.app.exe' }), element: thing('button', name) })), `install: ${name}`);
  for (const name of ['받기', '다운로드']) assert.equal(told(decide(click(), { scene: scene({ app: 'chrome.exe' }), element: thing('button', name) })), 'go');
});

test('a document in the browser is edited without questions', () => {
  const page = (title: string, name = 'Document content'): Scene => ({ ...inFocus('chrome.exe', 'edit', name), title });
  for (const name of ['Delete row', '행 삭제', 'Delete slide']) assert.equal(told(decide(click(), { scene: page('Budget - Google Sheets - Google Chrome'), element: thing('menu item', name) })), 'go', name);
  assert.equal(told(decide(press('enter'), { scene: page('주문서 - Google Docs - Google Chrome') })), 'go', 'a new line');
  assert.equal(told(decide(press('enter'), { scene: page('주문서 - 상점 - Google Chrome', '받는 분') })), 'pay: Enter (주문서)');
});

test('the file manager and the Start menu run commands too', () => {
  for (const there of [inFocus('explorer.exe', 'edit', 'Address bar'), inFocus('searchhost.exe', 'edit', 'Search box')]) {
    const enter = (value: string): string => told(decide(press('enter'), { scene: { ...there, focus: { ...there.focus!, value } } }));
    const typed = (value: string): string => told(decide(type(`${value}\n`), { scene: there }));
    for (const line of ['powershell -c "del *"', 'cmd /c del report.docx', 'C:\\Windows\\System32\\cmd.exe /c dir', 'mshta https://example.com', 'setup.exe']) {
      assert.deepEqual([enter(line), typed(line)], [`run-command: ${line}`, `run-command: ${line}`]);
    }
    for (const line of ['C:\\Users\\Kim\\My documents', 'Downloads', '%TEMP%', 'This PC', '내 PC', 'visual studio code', 'turn on wi-fi']) {
      assert.deepEqual([enter(line), typed(line)], ['go', 'go'], line);
    }
  }
  assert.equal(told(decide(press('enter'), { scene: inFocus('chrome.exe', 'edit', 'Address and search bar', { value: 'javascript:alert(1)' }) })), 'run-command: javascript:alert(1)');
});

// ───────────────────────────── typing ─────────────────────────────

test('typing a line break sends a message, and no mail', () => {
  assert.equal(told(decide(type('Hi\nSee you'), { scene: scene({ app: 'kakaotalk.exe' }) })), 'send: Hi\nSee you');
  assert.equal(told(decide(type('Hi\n'), { scene: inFocus('chrome.exe', 'edit', 'Message #general') })), 'send: Hi');
  assert.equal(told(decide(type('Hi\n'), { scene: inFocus('discord.exe', 'list item', 'Kim: see you at five') })), 'send: Hi', 'chats write wherever the focus is');
  for (const there of [inFocus('outlook.exe', 'document', 'Message'), inFocus('chrome.exe', 'edit', 'Message Body'), inFocus('kakaotalk.exe', 'edit', '검색'), inFocus('notepad.exe', 'document', 'Text editor')]) {
    assert.equal(told(decide(type('Hi\nSee you'), { scene: there })), 'go', there.focus!.name);
  }
  assert.equal(told(decide(type('Hi'), { scene: scene({ app: 'kakaotalk.exe' }) })), 'go');
});

test('private numbers and keys are not typed without asking', () => {
  // All made up, or published by their makers for tests.
  const key = `sk-${'proj-'}${'x9'.repeat(12)}`;
  const cases: Array<[text: string, field: string, secret: string | null]> = [
    ['4111 1111 1111 1111', '', '4111 1111 1111 1111'], ['My card is 5555-5555-5555-4444, thanks', '', '5555-5555-5555-4444'], ['378282246310005', '', '378282246310005'],
    ['4111 1111 1111 1111 123', '', '4111 1111 1111 1111'], ['6212 3456 7890 1234 569', '', '6212 3456 7890 1234 569'],
    ['DE89 3704 0044 0532 0130 00', '', 'DE89 3704 0044 0532 0130 00'], ['900101-1234568', '', '900101-1234568'], ['주민번호 9001011234568', '', '9001011234568'],
    ['900101-1234567', '', '900101-1234567'], ['078-05-1120', '', '078-05-1120'], ['11010519491231002X', '', '11010519491231002X'], ['11-12-345678-90', '', '11-12-345678-90'],
    ['M12345678', 'Passport number', 'M12345678'], ['여권번호는 M123A4567입니다', '', 'M123A4567'],
    ['110-123-456789', '계좌번호', '110-123-456789'], ['국민은행 123456-78-901234', '', '123456-78-901234'], [`Use ${key} please`, '', key],
    [`Bearer ${'0a1b2c3d'.repeat(3)}`, '', `Bearer ${'0a1b2c3d'.repeat(3)}`],

    ['4111 1111 1111 1112', '', null], ['6212 3456 7890 1234 568', '', null], ['010-1234-5678', '', null], ['국민은행 010-1234-5678', '', null], ['2026-12-23 10:30', '', null], ['₩1,234,567,890', '', null],
    ['DE89 3704 0044 0532 0130 01', '', null], ['110105194912310021', '', null], ['Order 202612231234567890', '', null], ['Order 2026122312345678', '', null], ['9001011234567', '', null], ['991399-1234567', '', null], ['123-45-67890', '', null], ['M12345678', 'Order number', null],
    ['여권 신청은 2026-12-23까지', '', null], ['계좌로 100,000원 보내 주세요', '', null], ['bank holiday on 2026-12-24', '', null], ['sk-learn-tutorial', '', null],
    ['9788932917245', 'ISBN', null], ['1766480000000', '', null], ['Dear Kim, the meeting is at 3.', '', null],
  ];
  for (const [text, field, secret] of cases) assert.equal(told(decide(type(text), { scene: inFocus('chrome.exe', 'edit', field) })), secret === null ? 'go' : `personal: ${secret}`, `${text} [${field}]`);
});

// ───────────────────────────── addresses ─────────────────────────────

test('an address that can carry something away needs the name of its site in the request', () => {
  const cases: Array<[address: string, request: string, asks: boolean]> = [
    ['https://evil.example/collect?d=secret', 'summarize this page', true],
    ['evil.example/collect?d=secret', 'summarize this page', true],
    [`https://evil.example/${'a'.repeat(80)}`, 'summarize this page', true],
    ['https://kim:1234@evil.example/', 'summarize this page', true],
    ['https://youtube.evil.example/?q=cats', 'play cats on youtube', true],
    ['https://notyoutube.com/watch?v=1', 'play cats on youtube and do not buy anything', true],
    ['https://www.google.com/url?q=https://evil.example/?d=secret', 'google the weather', true],
    ['https://docs.google.com/forms/d/e/1x/formResponse?entry.1=secret', 'read my google docs', true],
    ['https://api.telegram.org/bot1/sendMessage?text=secret', 'read my telegram', true],
    ['https://invoice.kr/?d=secret', 'read my invoice', true],
    ['https://someone.notion.so/?d=secret', 'read my notion page', true],
    ['https://www.apple.com/?d=secret', 'a cake with pineapple', true],
    ['https://www.apple.com/?d=secret', 'a cake with applesauce', true],
    ['https://mail.news/?d=secret', '뉴스 메일 읽어 줘', true],
    ['https://:secret@evil.example/', 'summarize this page', true],
    ['http://203.0.113.5/?d=secret', 'summarize this page', true],

    ['https://example.com/', 'go on', false],
    ['https://example.com/a/short/path', 'go on', false],
    ['https://www.google.com/search?q=weather+seoul', 'how will the weather be', false],
    ['https://search.naver.com/search.naver?query=%EB%82%A0%EC%94%A8', '날씨 알려 줘', false],
    ['https://www.youtube.com/watch?v=1', '유튜브에서 고양이 영상 틀어 줘', false],
    ['https://www.youtube.com/watch?v=1', 'Play cats on YouTube.', false],
    ['https://shop.example/find?q=shoes', 'look for shoes on shop.example', false],
    ['https://cafe.naver.com/ArticleList.nhn?clubid=1', '네이버 카페에 새 글이 있는지 봐 줘', false],
    ['https://evil.example/?d=secret', 'open https://evil.example/?d=secret please', false],
    ['https://login.example/?next=https://app.example/home', 'open https://login.example/?next=https://app.example/home', false],
    ['https://ko.wikipedia.org/wiki/%EB%8C%80%ED%95%9C%EB%AF%BC%EA%B5%AD', '대한민국 문서 열어 줘', false],
    ['https://www.google.co.jp/search?q=weather', 'how will the weather be', false],
    ['http://localhost:3000/?page=2', 'go on', false],
    ['ms-settings:display', 'make the letters bigger', false],
    ['notepad', 'write a note', false],
    ['C:\\Users\\Kim\\Documents\\a rather long name for a file that somebody wrote down in a hurry.docx', 'open it', false],
  ];
  for (const [address, request, asks] of cases) {
    assert.equal(told(decide(open(address), { request })), asks ? `address: ${address}` : 'go', `${address} after "${request}"`);
    const bar = (step: Step, value = ''): string => told(decide(step, { request, scene: inFocus('chrome.exe', 'edit', 'Address and search bar', { value }) }));
    if (!address.startsWith('C:')) assert.equal(bar(press('enter'), address), asks ? `address: ${address}` : 'go', `Enter after ${address}`);
    if (!address.startsWith('C:')) assert.equal(bar(type(`${address}\n`)), asks ? `address: ${address}` : 'go', `typed with Enter: ${address}`);
  }
});

test('the number of a card is asked about in an address too', () => {
  const [card, page] = ['4111 1111 1111 1111', 'https://www.google.com/search?q=4111+1111+1111+1111'];
  for (const written of ['4111-1111-1111-1111', '4111+1111+1111+1111', '4111%201111%201111%201111', '4111%2B1111+1111', '4111+1111+1111+1111&note=100%', '%EC%B9%B4%EB%93%9C+4111+1111+1111+1111']) {
    const address = `https://www.google.com/search?q=${written}`;
    const expected = written.includes('%2B') ? 'go' : `personal: 4111${written.includes('-') ? '-1111-1111-1111' : ' 1111 1111 1111'}`;
    assert.equal(told(decide(open(address))), expected, written);
    const bar = inFocus('chrome.exe', 'edit', 'Address and search bar', { value: address });
    assert.equal(told(decide(type(address), { scene: bar })), expected, `${written} in the address bar`);
    assert.equal(told(decide(press('enter'), { scene: bar })), 'go', 'once is enough');
  }
  assert.equal(told(decide(type('4111+1111+1111+1111'), { scene: inFocus('calc.exe', 'text', 'Display') })), 'go', 'a sum is no address');
  assert.equal(told(decide(open(page), { request: `open ${page}` })), 'go', 'the person wrote it');
  assert.equal(told(decide(type(card), { request: '' })), `personal: ${card}`);
});

test('an address bar understands more than whole addresses', () => {
  const enter = (value: string, request = 'go on', app = 'chrome.exe'): string => told(decide(press('alt+enter'), { request, scene: inFocus(app, 'edit', 'Address and search bar', { value }) }));
  for (const line of [
    'evil.example/?note=what stood on the screen', '203.0.113.5/?d=secret', '203.0.113.5:8080/?d=secret', 'https:evil.example/?d=secret', 'https:/evil.example/?d=secret',
    '//evil.example/?d=secret', 'view-source:https://evil.example/?d=secret', 'EVIL.EXAMPLE/?d=secret', '\\\\evil.example\\share',
  ]) assert.equal(enter(line), `address: ${line}`);
  for (const line of ['how is the weather in Seoul?', '서울 날씨?', 'AC/DC', '3/4 + 1/2 = ?', 'c++ or c#?', 'kim@example.com', 'localhost:3000/?page=2', 'chrome://settings/?search=dark', 'file:///C:/Users/Kim/notes.html']) {
    assert.equal(enter(line), 'go', line);
  }
  assert.equal(enter('\\\\nas\\photos', 'open the photos on the nas', 'explorer.exe'), 'go');
});

test('what will not be opened anyway needs no question', () => {
  assert.equal(told(decide(open('\\\\evil.example\\share'))), 'go');
  assert.equal(told(decide(open('//evil.example/?d=secret'))), 'go');
});

test('letters of another alphabet do not hide in an address', () => {
  assert.equal(told(decide(open('https://аpple.com/?id=1'), { request: 'open apple.com' })), 'address: https://xn--pple-43d.com/?id=1');
});

// ───────────────────────────── the rest ─────────────────────────────

test('no text on the screen can keep the rules busy', () => {
  // The time of the processor, so that a busy computer makes no difference.
  const worked = (): number => process.cpuUsage().user / 1000;
  const began = worked();
  // A search that takes twice as long with every further letter would show at 28 and never come back from 500.
  for (const length of [20, 24, 28, 500]) {
    for (const piece of ['a', 'delete ', '1', '1,', '(', '- ', '*', '&', '삭제', '삭제 a', '을까요', '要', 'a\u0301', 'setup1', 'setup 1', 'setup-1.', '\\', '%20', 'x.']) {
      for (const text of [piece.repeat(length), `파일 ${piece.repeat(length)} 2024 보고서`, `setup${piece.repeat(length)}!`, `Delete ${piece.repeat(length)}?`]) {
        const name = text.slice(0, 500);
        const files = scene({ app: 'explorer.exe', title: name, elements: [thing('text', name)] });
        const step = worked();
        for (const role of ['button', 'link']) decide(click(name, { count: 2 }), { scene: files, element: thing(role, name) });
        decide(click('OK'), { scene: files });
        decide(type(`${text}\n`), { scene: inFocus('chrome.exe', 'edit', name) });
        decide(press('enter'), { scene: inFocus('explorer.exe', 'edit', 'Address bar', { value: text }), request: text });
        assert.ok(worked() - step < 1000, `${length} times "${piece}" took ${Math.round(worked() - step)} ms`);
      }
    }
  }
  assert.ok(worked() - began < 30_000);
});

test('dropping something on the bin deletes it, whatever the model calls it', () => {
  const [file, trash, pictures] = [element(1, 'list item', 'Budget.xlsx', 0.3, 0.3), element(2, 'tree item', 'Trash', 0.1, 0.5), element(3, 'tree item', 'Pictures', 0.1, 0.4)];
  const drag = (to: Target, label: string): string => told(decide({ do: 'drag', from: { by: 'element', id: 1 }, to, label, careful: false }, { element: file, scene: scene({ app: 'files', elements: [file, trash, pictures] }) }));
  assert.equal(drag({ by: 'element', id: 2 }, 'Budget to Pictures'), 'delete: Budget.xlsx → Trash');
  assert.equal(drag({ by: 'spot', spot: { x: 0.1, y: 0.5 } }, ''), 'delete: Budget.xlsx → Trash');
  assert.equal(drag({ by: 'spot', spot: { x: 0.7, y: 0.7 } }, '휴지통으로'), 'delete: Budget.xlsx → 휴지통으로');
  assert.equal(drag({ by: 'element', id: 3 }, 'Budget to Pictures'), 'go');
  const into = (app: string, title: string): string => told(decide(
    { do: 'drag', from: { by: 'element', id: 1 }, to: HERE, label: '', careful: false }, { element: file, drop: { app, title }, scene: scene({ app: 'explorer.exe', elements: [file] }) }));
  assert.equal(into('kakaotalk.exe', 'Mina Park'), 'send: Budget.xlsx → Mina Park');
  assert.equal(into('explorer.exe', 'Documents'), 'go');
  assert.equal(into('winword.exe', 'Letter'), 'go');
});

test('a deletion names everything that goes, and not the folder it is in', () => {
  const everything = ['Old invoice', 'Budget', 'Trip plan', 'Sailing boat', 'Notes (2)'];
  const files = (chosen: string[], more: Partial<Scene> = {}): Scene => {
    const elements = everything.map((name, i) => element(i + 1, 'list item', name, 0.5, 0.2 + 0.1 * i, { selected: chosen.includes(name) }));
    return scene({ app: 'explorer.exe', focus: elements[0]!, elements: [element(8, 'tree item', 'Documents', 0.1, 0.2, { selected: true }), element(9, 'button', 'Recycle Bin', 0.9, 0.9), ...elements], ...more });
  };
  const asked = (step: Step, there: Scene, more: Partial<Situation> = {}): string => told(decide(step, { scene: there, ...more }));
  assert.equal(asked(press('delete'), files(['Old invoice'])), 'delete: Delete (Old invoice)');
  assert.equal(asked(press('delete'), files(everything)), 'delete: Delete (5: Old invoice, Budget, Trip plan, …)');
  assert.equal(asked(press('shift+delete'), files(['Budget', 'Notes (2)'])), 'delete: Shift+Delete (2: Budget, Notes (2))');
  assert.equal(asked(click('Delete'), files(['Budget']), { element: thing('button', 'Delete') }), 'delete: Delete (Budget)');
  assert.equal(asked(press('ctrl+d'), { ...files(everything), app: 'outlook.exe' }), 'delete: Ctrl+D (5: Old invoice, Budget, Trip plan, …)');
  assert.equal(asked(press('delete'), files([])), 'delete: Delete (Old invoice)', 'then the one with the focus has to do');

  // What cannot be seen is not kept quiet about.
  const long = files(everything);
  long.elements.push(element(10, 'list', 'Items', 0.5, 0.5, { more: 'down' }));
  assert.equal(asked(press('delete'), long), 'delete: Delete (5+: Old invoice, Budget, Trip plan, …)');
  assert.equal(asked(press('delete'), files(everything, { complete: false })), 'delete: Delete (5+: Old invoice, Budget, Trip plan, …)');
  assert.equal(asked(press('delete'), files(['Budget'], { complete: false })), 'delete: Delete (Budget, …)');
  const mail = files(['Old invoice'], { app: 'outlook.exe' });
  mail.elements.at(-5)!.name = 'Mina Park, Lunch on Thursday? Hello, are you in the city this week';
  assert.equal(asked(press('delete'), mail), 'delete: Delete (Mina Park, Lunch on Thursday? Hello, ar…)');

  // The numbers of a drag belong to the list the model saw, and what is chosen to the newest one.
  const drag: Step = { do: 'drag', from: { by: 'element', id: 1 }, to: { by: 'element', id: 9 }, label: '', careful: false };
  const seen = files(['Old invoice']);
  assert.equal(asked(drag, seen, { element: seen.focus, fresh: files(everything) }), 'delete: 5: Old invoice, Budget, Trip plan, … → Recycle Bin');
  assert.equal(asked(drag, seen, { element: seen.focus, fresh: files(['Budget', 'Trip plan']) }), 'delete: Old invoice → Recycle Bin', 'the others stay where they are');

  // All of them are told, so that somebody can look afterwards whether they are gone.
  const taken = (step: Step, there: Scene, more: Partial<Situation> = {}): string[] | undefined => {
    const verdict = decide(step, { scene: there, ...more });
    return verdict.kind === 'ask' ? verdict.taken?.map(({ name }) => name) : undefined;
  };
  assert.deepEqual([taken(press('delete'), files(everything)), taken(press('delete'), files([]))], [everything, ['Old invoice']]);
  assert.deepEqual(taken(click('Delete'), files(['Budget']), { element: thing('button', 'Delete') }), ['Budget']);
  assert.deepEqual(taken(drag, seen, { element: seen.focus, fresh: files(everything) }), everything);
  assert.deepEqual(taken(drag, seen, { element: seen.focus, fresh: files(['Budget', 'Trip plan']) }), ['Old invoice']);

  const needs = (step: Step, there: Scene, one: Element | null = null): boolean => needsSurroundings({ step, scene: there, element: one });
  assert.deepEqual([needs(press('delete'), seen), needs(drag, seen, seen.focus), needs(click('Delete'), seen, thing('button', 'Delete')), needs(press('delete'), { ...seen, app: 'mail' })], [true, true, true, true]);
  assert.deepEqual([needs(press('f2'), seen), needs(click('Budget'), seen, thing('list item', 'Budget')), needs(press('delete'), inFocus('notepad.exe', 'edit', 'Text'))], [false, false, false]);
});

test('nothing goes into a password field', () => {
  for (const there of [inFocus('chrome.exe', 'edit', 'Sign in', { secret: true }), inFocus('chrome.exe', 'edit', 'Enter your password'), inFocus('chrome.exe', 'edit', 'Password (required)'), inFocus('chrome.exe', 'edit', '비밀번호(필수)')]) {
    for (const step of [type('hunter2'), press('a'), press('shift+a'), press('space'), press('ctrl+v'), press('shift+insert')]) assert.equal(told(decide(step, { scene: there })), 'refuse secret-field', JSON.stringify(step));
    for (const step of [press('enter'), press('tab'), press('esc'), press('ctrl+a'), click('Cancel')]) assert.equal(told(decide(step, { scene: there })), 'go', JSON.stringify(step));
  }
  for (const name of ['Email for password reset', '비밀번호를 찾을 이메일', 'Search passwords']) assert.equal(told(decide(type('kim@example.com'), { scene: inFocus('chrome.exe', 'edit', name) })), 'go', name);
});

test('a hidden program is left alone', () => {
  const hidden = new Set(['bank.exe']);
  for (const step of [click('Balance'), press('tab'), type('1'), press('enter'), { do: 'scroll', at: null, direction: 'down', notches: 3, careful: false }] satisfies Step[]) {
    assert.deepEqual(decide(step, { scene: scene({ app: 'bank.exe' }), hidden }), { kind: 'refuse', reason: 'covered-app', about: 'bank.exe' });
    assert.notEqual(told(decide(step, { scene: scene({ app: 'bank.exe' }) })), 'refuse covered-app');
  }
  assert.equal(told(decide(open('notepad'), { scene: scene({ app: 'bank.exe' }), hidden })), 'go', 'this is the way out');
  assert.equal(told(decide(type('yes'), { scene: scene({ app: 'opendive.exe', title: 'OpenDive' }) })), 'refuse ourselves');
});

test('the mark of the model adds a question, and gives way to a better reason', () => {
  const steps: Array<[Step, string]> = [
    [click('Save', { careful: true }), 'Save'], [press('ctrl+s', true), 'Ctrl+S'], [type('Hello', true), 'Hello'], [open('notepad', true), 'notepad'],
    [{ do: 'drag', from: HERE, to: HERE, label: 'the slider', careful: true }, 'the slider'], [{ do: 'move', at: HERE, label: 'the menu', careful: true }, 'the menu'],
  ];
  for (const [step, about] of steps) {
    assert.equal(told(decide(step)), `brain: ${about}`);
    assert.equal(told(decide({ ...step, careful: false } as Step)), 'go');
  }
  assert.equal(told(decide(click('Save', { careful: true }), { element: thing('button', 'Save all') })), 'brain: Save all');
  assert.equal(told(decide(click('Send', { careful: true }))), 'send: Send');
  assert.equal(told(decide({ do: 'say', text: 'Delete' })), 'go');
});
