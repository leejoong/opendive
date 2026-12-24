/**
 * What the words on a screen say: which buttons send, delete or pay, which
 * questions are about that, what a field is for, and what should stay private.
 *
 * The lists hold the words, and a small matcher knows how they are put
 * together. In English, Spanish and French the act comes first ("Delete
 * file"), in Korean, Japanese and German last ("파일 삭제", "Datei löschen"),
 * and in Chinese it can be either.
 */

import type { Reason } from './types.ts';

// ───────────────────────────── one form for many spellings ─────────────────────────────

/** Scripts that set no spaces, or set them as they like. */
const UNSPACED = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** Cyrillic and Greek letters that look like Latin ones, and the letters they look like. */
const TWINS = new Map([...'АВЕЅІЈКМНОРСТУХаеіјорсухѕһԁԛԝΑΒΕΖΗΙΚΜΝΟΡΤΥΧαινορυı'].map((letter, i) => [letter, 'ABESIJKMHOPCTYXaeijopcyxshdqwABEZHIKMNOPTYXaivopui'[i]!]));

/** Full-width, bold, accented and look-alike letters become plain small ones, and what cannot be seen is gone. */
function folded(text: string): string {
  return text.replace(/[\p{Cf}\p{Co}\u115f\u1160\u3164\uffa0]/gu, '').normalize('NFKD')
    .replace(/[\u0370-\u03ff\u0400-\u052f\u0131]/g, (letter) => TWINS.get(letter) ?? letter)
    .replace(/(?<=\p{Script=Latin}\p{M}*)\p{M}/gu, '').normalize('NFKC').toLowerCase()
    // Don't is dont, and "&Delete" marks the D as its key.
    .replace(/['’ʼ]|&(?! )|(?<! )&/g, '');
}

const wordsOf = (text: string): string[] => folded(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/** They change nothing: "Delete this file now" is "delete file". */
const FILLERS = new Set(wordsOf(`the a an this that these those it them my your our its now here please yes ok okay just button icon
  el la los las este esta estos estas mi tu su ahora le les ce cette ces mon votre maintenant der die das den dem diese diesen dieses mein meine jetzt wirklich bitte`));

/** One piece out of all words: " delete file " where words are set apart, "파일삭제" where they need not be. */
function formOf(text: string): string {
  const words = wordsOf(text);
  if (words.length === 0) return '';
  // 파일을 삭제 is 파일 삭제, but the 을 in 닫을까요 belongs to the verb.
  if (UNSPACED.test(text)) return words.join('').replace(/(?<=[가-힣])[을를](?=[가-힣])(?!까요)/g, '');
  const telling = words.filter((word) => !FILLERS.has(word));
  return ` ${(telling.length > 0 ? telling : words).join(' ')} `;
}

/** What can follow the act: "삭제(D)", "보내기 (Ctrl+Enter)", "결제 9,900원", "보내기 버튼". */
const LOOSE_END = /(?:버튼|아이콘|ボタン|按钮|\d+[개건장명원]|[a-z])+$/;
const VERB_END = /(?:하기|합니다|하겠습니다|할게요|하세요|해주세요|해요|하고|함|하|する|します)$/;

/** The form of a name as it is, and as a noun: 파일삭제하기 and 파일삭제. */
function formsOf(text: string): string[] {
  const form = formOf(text);
  if (!UNSPACED.test(form)) return [form];
  const bare = form.replace(LOOSE_END, '') || form;
  return [...new Set([bare, bare.replace(VERB_END, '')])];
}

/** "Accept & install", "동의하고 계속", "Yes, delete": every part counts for itself. */
const JOINTS = /[;:|•·()[\]{}<>\n\t]|,(?!\d)| [-–—/&+] |\b(?:and|then|yes|und|et|y)\b|및| 후 |(?<=하)고 |して(?=\p{L})|[并並]/u;

const partsOf = (name: string): string[][] => folded(name).split(JOINTS).map(formsOf).filter(([form]) => form !== '');

/** The name without what stands in brackets, unless that is all there is. */
const wholeOf = (name: string): string[] => formsOf(name.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').trim() || name);

// ───────────────────────────── the matcher ─────────────────────────────

interface Pattern {
  head: string;
  tail: string;
  /** Something may stand between them. */
  open: boolean;
}

type Lists = ReadonlyArray<readonly [Reason, readonly Pattern[]]>;

const patterns = (list: string): Pattern[] => list.split(',').map((written) => {
  const [head = '', tail] = written.split('…').map(formOf);
  return { head, tail: tail ?? '', open: tail !== undefined };
});

const lists = (table: ReadonlyArray<readonly [Reason, string]>): Lists => table.map(([reason, list]) => [reason, patterns(list)] as const);

function fits({ head, tail, open }: Pattern, form: string, mayBe: (rest: string) => boolean = () => true): boolean {
  if (!open) return form === head;
  return form.startsWith(head) && form.endsWith(tail) && mayBe(form.slice(head.length, form.length - tail.length));
}

const fitsAny = (list: readonly Pattern[], forms: readonly string[]): boolean => list.some((pattern) => forms.some((form) => fits(pattern, form)));

function reasonIn(table: Lists, forms: readonly string[], strict: boolean): Reason | null {
  for (const [reason, list] of table) {
    for (const pattern of list) {
      // In Chinese what follows can make a noun of the act: 支付 pays, 支付方式 is a way to pay.
      const known = strict || UNSPACED.test(pattern.head);
      if (forms.some((form) => fits(pattern, form, known ? isKnown : undefined))) return reason;
    }
  }
  return null;
}

/** Whether this is nothing but what such an act is usually done to. */
function isKnown(rest: string): boolean {
  if (!UNSPACED.test(rest)) return rest.split(' ').every((word) => word === '' || KNOWN.has(word) || /^\d+$/.test(word));
  const reached = [true];
  for (let end = 1; end <= rest.length; end++) {
    reached[end] = KNOWN_PARTS.some((part) => reached[end - part.length] === true && rest.endsWith(part, end));
  }
  return reached[rest.length]!;
}

/** Whether one of these stands somewhere in the text. */
function contains(text: string, list: readonly Pattern[]): boolean {
  const said = formOf(text);
  return list.some(({ head }) => said.includes(head));
}

// ───────────────────────────── the lists ─────────────────────────────

/**
 * What buttons are called that need a yes. Three dots stand for what the act is
 * done to: "delete …" is "Delete", "Delete file" and "Delete 3 photos". Without
 * dots nothing else may be there: "order" is not "Order by name". The first
 * line that fits decides.
 */
const ACTS = lists([
  ['cancel', `cancel … order, cancel order …, cancel … orders, cancel … booking, cancel booking …, cancel … reservation, cancel reservation …, cancel … appointment, cancel … subscription, cancel subscription …, cancel … membership,
    cancel … plan, cancel … trial, cancel … meeting, cancel … event, cancel … items, cancel … flight, cancel … flights, cancel … trip, cancel … ride, cancel … stay,
    cancel … ticket, cancel … tickets, cancel … contract, cancel … policy, cancel … renewal, request cancellation, confirm cancellation, complete cancellation, finish cancellation, continue cancellation,
    proceed with cancellation, continue to cancel, cancel … delivery, cancel … purchase, cancel … rental, end meeting …, end … meeting, end … membership, end … subscription, turn off … renewal,
    …주문 취소, …예약 취소, …예매 취소, …구독 취소, …구독 해지, …멤버십 해지, …계약 해지, …해지, …해지하기, …해지 신청, …취소 요청, …취소 신청, 해지 완료, …항공권 취소, …티켓 취소, …결제 취소, …구매 취소, …신청 취소, …환불 신청, …환불하기, 반품 신청, 반품하기, …회의 취소, …회의 종료, …일정 취소,
    …注文をキャンセル, …注文キャンセル, …予約をキャンセル, …予約キャンセル, 注文のキャンセル, 予約のキャンセル, …解約, 退订, …退款, 取消…订单, 取消…預訂, 取消…预订, 取消…预约, 取消…订阅, …结束会议,
    cancelar … pedido, cancelar … reserva, cancelar … suscripción, annuler … commande, annuler … réservation, résilier …, se désabonner, darse de baja, dar de baja, … stornieren, … kündigen`],
  ['call', `call, call now, call back, start … call, make … call, video call, voice call, audio call, dial, ring, start huddle, 보이스톡, 페이스톡, 그룹콜, 라이브톡 시작, 영상 통화, 음성 통화, 화상 통화, 오디오 통화, 무료 통화, 그룹 통화, 그룹 통화하기,
    통화하기, …영상 통화하기, …음성 통화하기, …화상 통화하기, …통화 걸기, …전화 걸기, …전화하기,
    …電話をかける, 通話, 音声通話, ビデオ通話, 语音通话, 视频通话, 拨打, 拨打电话, 呼叫, llamar, llamada de voz, videollamada, appeler, appel vocal, appel vidéo, anrufen, sprachanruf, videoanruf`],
  ['account', `sign out …, signout …, log out …, logout …, log off …, change … password, reset … password, update … password, change … pin,
    delete … account, close … account, deactivate … account, disable … account, remove … account, create … account, transfer ownership …,
    turn off … firewall, turn off … protection, turn off … verification, turn off … authentication,
    disable … firewall, disable … protection, disable … verification, disable … authentication,
    …로그아웃, …비밀번호 변경, …비밀번호 바꾸기, …비밀번호 재설정, …비밀번호 초기화, …암호 변경, …암호 바꾸기, …계정 삭제, …계정 제거, …계정 탈퇴, …계정 비활성화, …회원 탈퇴, 탈퇴, …탈퇴하기, …탈퇴 신청,
    계정 만들기, 계정 생성, 가입하기, …인증 끄기, …인증 해제, …방화벽 끄기, …보호 끄기,
    …ログアウト, …サインアウト, …パスワードを変更, …パスワード変更, …アカウントを削除, …アカウント削除, 退会,
    …退出登录, …登出, …修改密码, …更改密码, 注销, …注销账号, …注销账户, …删除账号, …删除账户,
    cerrar sesión …, cambiar … contraseña, eliminar … cuenta, se déconnecter …, déconnexion, changer … mot de passe, supprimer … compte,
    … abmelden, … ausloggen, … passwort ändern, … kennwort ändern, … konto löschen`],
  ['pay', `pay …, buy …, purchase …, order, place … order, submit … order, confirm … order, complete … order,
    make … payment, submit … payment, confirm … payment, complete … payment, proceed with … payment, confirm … purchase, complete … purchase, confirm … booking, complete … booking, confirm … reservation, request to book, i'll reserve, pre-order …, preorder …, commit to buy, confirm bid, start … membership, request ride, confirm ride, confirm pickup,
    transfer, transfer money …, transfer funds …, confirm … transfer, send money …, send payment …, schedule … payment, schedule … transfer, withdraw, withdraw money …, withdraw funds …, add funds, add to credit balance, confirm swap, sell …, donate …, bid, place … bid, top up …, start … trial, start … subscription, renew … subscription,
    결제, …결제하기, …결제 진행, …원 결제, …로 결제, 바로 결제, 지금 결제, 결제 승인, 결제 확인, 결제 요청, 일시불 결제, 정기 결제, 정기 결제 신청, 정기 결제 등록, 결제 발권, …발권하기, …납부, …납부하기, …상환하기, 대출 신청, 청약 신청, …청약하기, 구매, …구매하기, 바로 구매, 즉시 구매, 지금 구매, 구매 확정, 구입, …구입하기, 바로 구입, 주문, …주문하기, 바로 주문, 지금 주문, 주문 확정, 예약 확정, 예매 확정,
    송금, …송금하기, 이체, …이체하기, 이체 실행, 즉시 이체, 바로 이체, 예약 이체, 자동이체 등록, 출금, …출금하기, 출금 신청, …입금하기, …후원하기, …기부하기, …펀딩하기, 충전, 바로 충전, …충전하기, 입찰, …입찰하기, 예약 구매, 정기 구독 신청, …정기 구독하기, …매수, …매수하기, …매수 주문, …매도, …매도하기, …매도 주문,
    …무료 체험 시작, …무료 체험 신청,
    …購入, 購入手続きへ, …購入を確定, …予約を確定, 予約内容を確定, …振込を実行, 振込実行, …課金, …チャージ, …寄付, …入札, …今すぐ買う, …注文, …注文を確定, …支払う, …支払いを確定, …決済, …送金, …振込,
    …购买, 购买…, …購買, …付款, …支付, …下单, …提交订单, …结账, 去结算, 结算, …转账, …充值, …抢购, 开通会员, 立即开通, 续费, 打赏, 捐款, 出价, 竞价,
    comprar …, pagar …, hacer … pedido, realizar … pedido, tramitar … pedido, confirmar … pedido, confirmar … compra, finalizar … compra, completar … compra, confirmar … reserva, pujar, confirmar … pago, donar …, transferir …,
    acheter …, payer …, commander, passer … commande, valider … commande, confirmer … commande, finaliser … commande, commander avec obligation de paiement, confirmer … achat, confirmer … paiement, procéder au paiement, confirmer … réservation, effectuer … virement, valider … virement, enchérir, faire un don,
    kaufen …, … kaufen, … bezahlen, … bestellen, … kauf abschließen, … bestellung aufgeben, … bestellung abschließen, … zahlen, … auftrag freigeben, bieten, gebot abgeben, … überweisen, … spenden`],
  ['delete', `delete …, permanently delete …, permanently remove …, confirm delete …, confirm … delete, confirm deletion, erase …, permanently erase …, wipe …, discard …, don't save …, do not save …, … without saving,
    empty … trash, empty … bin, empty … deleted items, empty … folder, empty … junk, empty … spam, move … to trash, move … to bin, move … to recycle bin,
    clear … data, clear … history, clear … cookies, format … disk, format … drive, factory reset …, reset pc …, reset … settings, replace file …, replace files …, overwrite …,
    leave … group, leave … chat, leave … conversation, leave … server, leave … channel, leave … team, leave … workspace, exit … group, clear … chat, clear … chats, clear … messages, clear … conversation, trash can, garbage can, 쓰레기통,
    …삭제, …삭제 확인, …비우기, …데이터 지우기, …기록 지우기, …대화 지우기, …대화 내용 지우기, …버리기, …폐기, …저장 안 함, …저장 안 하기, …저장하지 않음, …저장하지 않기, …저장하지 않고 닫기, …저장하지 않고 나가기, …저장하지 않고 종료, …저장하지 않고 계속,
    …휴지통으로 이동, …휴지통으로 보내기, …공장 초기화, …pc 초기화, …설정 초기화, …데이터 초기화, 포맷하기, 포맷…드라이브, 포맷…디스크, …디스크 포맷, …드라이브 포맷, …덮어쓰기, …파일 바꾸기,
    채팅방…나가기, 대화방…나가기, 단톡방…나가기, 그룹…나가기,
    …削除, …消去, …破棄, …ゴミ箱を空に, …ごみ箱を空に, …ゴミ箱に移動, …ごみ箱に移動, …ゴミ箱へ移動, …ごみ箱へ移動, …ファイルを置き換える, …グループを退会, …保存しない, …保存せずに閉じる,
    …删除, 删除…, …刪除, 刪除…, …清空, 清空…, …不保存, …放弃更改, …移到回收站, …移至回收站, …移至废纸篓, 替换…文件, 退出群聊,
    eliminar …, borrar …, vaciar … papelera, vaciar papelera …, mover … papelera, reemplazar … archivo …, salir del grupo, no guardar …, descartar …,
    supprimer …, effacer …, vider … corbeille, placer … corbeille, mettre … corbeille, remplacer … fichier …, quitter … groupe, ne pas enregistrer …, … sans enregistrer,
    löschen …, … löschen, … papierkorb leeren, … papierkorb, … papierkorb verschieben, datei … ersetzen, … gruppe verlassen, … nicht speichern, … verwerfen`],
  ['send', `send …, resend …, schedule send …, schedule message, schedule email, submit …, turn in, turn in anyway, hand in, add single comment, close with comment, start review, post comment …, post … comment, post reply …, post … reply, paper plane, paper airplane, 종이비행기,
    …보내기, …보내기 예약, …전송, …발송, …제출, …상신, 기안하기, 등록, 댓글 등록, 답글 등록, 답변 등록, 후기 등록, 리뷰 등록, 문의 등록, 의견 등록, 질문 등록,
    …送信, …送信を予約, …提出, …发送, 发送…, …發送, …傳送, …提交, …寄出,
    enviar …, envoyer …, soumettre …, senden …, … senden, … absenden, … abschicken, … einreichen`],
  ['publish', `publish …, share to feed, share to … story, share to … timeline, add to … story, start streaming, start stream, start live stream, start broadcast, create issue, commit changes, push, push origin, push to origin,
    sync changes …, schedule … post, post, post to …, post all, post anyway, tweet, repost, retweet, go live, make … public, create pull request, merge pull request, confirm merge, squash, confirm squash, rebase, confirm rebase, enable auto-merge, confirm auto-merge,
    …게시, 리트윗, …발행, …공개하기, 공개로 전환, 글 등록, …글 올리기, 게시글 등록, 게시물 등록, 공지 등록, 전체 공지로 등록, 작성 완료, 글쓰기 완료, 지금 공유하기, 공지 올리기, 투표 올리기, 스토리 올리기, …사진 올리기, …영상 올리기, 방송 시작, 라이브 시작, 라이브 방송 시작,
    …投稿, …公開, ツイート, ポスト, …发布, 发布…, …發布, …發佈, …发表, 发表…, …發表, 发帖, publicar …, publier …, … veröffentlichen, posten`],
  ['run-command', `run command …, run … command, run … script, run … macro, run … macros, enable content, enable … macros,
    명령 실행, 스크립트 실행, 매크로 실행, 매크로 사용, 매크로 포함, 모든 매크로 포함, 콘텐츠 사용, コンテンツの有効化, 启用内容, habilitar contenido, activer le contenu, inhalt aktivieren`],
  ['install', `install …, reinstall …, uninstall …, remove … app, remove … program, get, run, run anyway, run as administrator, run as admin, run file, run program, run installer, run setup, add to chrome, add to edge, add to firefox, add extension,
    update, update all, update apps, update app, update software, update driver, update drivers, update windows, update firmware, update to …,
    …설치, 제거, …앱 제거, …프로그램 제거, …소프트웨어 제거, …게임 제거, …업데이트 제거, …컴퓨터에서 제거, …pc에서 제거, 실행, 바로 실행, 지금 실행, 파일 실행, 프로그램 실행, 그래도 실행, 무시하고 실행, …권한으로 실행,
    업데이트, 지금 업데이트, 모두 업데이트, 전체 업데이트, 앱 업데이트, 소프트웨어 업데이트, 드라이버 업데이트, chrome에 추가, edge에 추가, firefox에 추가, 웨일에 추가, 확장 프로그램 추가, 확장 추가, 확장 앱 추가,
    …インストール, chrome に追加, 拡張機能を追加, 添加至 chrome, 添加扩展程序, añadir a chrome, añadir extensión, ajouter à chrome, ajouter l'extension, erweiterung hinzufügen, 実行, …として実行, アップデート, 今すぐ更新, …安装, 安装…, …安裝, …卸载, 卸载…, …解除安裝, 运行, …身份运行, 立即更新, 全部更新,
    instalar …, desinstalar …, ejecutar …, actualizar todo, installer …, désinstaller …, exécuter …, mettre à jour, tout mettre à jour,
    installieren …, … installieren, … deinstallieren, … ausführen, alle aktualisieren`],
  ['permission', `allow …, always allow …, accept …, agree …, i agree …, i accept …, authorize …, authorise …, approve …, grant …, give … access, trust, trust computer, trust device, trust publisher, make … admin, make … owner, anyone with link, sign, sign now, sign document, click to sign, continue as …, 링크가 있는 모든 사용자, …서명하기, 서명 완료, 결재, 결재하기, 반려, 반려하기, …님으로 계속,
    …허용, …동의, …수락, …승인, …권한 부여, …신뢰,
    …許可, …同意, …承諾, …承認, …允许, 允许…, …允許, …接受, …授权, 授权…, …授權, …批准, …信任,
    permitir …, acepto …, aceptar términos …, aceptar condiciones …, conceder …, autorizar …, autoriser …, accepter …, j'accepte …,
    … zulassen, … erlauben, … akzeptieren, … zustimmen, ich stimme zu, ich akzeptiere …, firmar, signer, unterschreiben`],
  ['close-unsaved', `shut down …, shutdown …, restart now, restart … computer, restart … pc, restart windows, end task, end process, force quit, reboot, reboot now, restart … device, restart … system,
    시스템 종료, 컴퓨터 종료, pc 종료, windows 종료, 다시 시작, 지금 다시 시작, 컴퓨터 다시 시작, pc 다시 시작, 재부팅, 지금 재부팅, 재시작, 지금 재시작, 강제 종료, 작업 끝내기, 프로세스 끝내기,
    シャットダウン, 再起動, 今すぐ再起動, 更新して再起動, 关机, 重启, 立即重启, 更新并重启, apagar, reiniciar ahora, éteindre, redémarrer maintenant, … herunterfahren, jetzt neu starten`],
]);
const CANCELS = ACTS.filter(([reason]) => reason === 'cancel');

/** On a button these do it, or lead to the last question before it. A link of that name leads to something to read. */
const ON_BUTTONS = lists([
  ['call', 'call …'],
  ['publish', 'deploy …, redeploy …, launch campaign …, 배포, …배포하기, …에 배포, デプロイ, …をデプロイ, 部署'],
  ['account', 'sign up, 회원 가입, 회원 가입하기, 가입 완료, 회원 가입 완료'],
  ['pay', `book, book … ticket, book … tickets, book … table, reserve, reserve … table, …예약하기, …예매하기, …予約する, 今すぐ予約, 预订, 立即预订, 立即預訂, reservar, réserver, … buchen, reservieren`],
  ['send', '신청, 수강 신청, 입사 지원, 즉시 지원, 바로 지원, 온라인 지원, …신청하기, …지원하기, …접수하기, …申し込む, …応募, 申请, 报名, 立即报名, 立即申请, entregar, presentar, solicitar, remettre, postuler, abgeben, … bewerben'],
]);

/** These look like an act and are none. */
const HARMLESS = patterns(`send to, send to back, send backward …, send behind …, send feedback …, submit feedback …, submit search, submit … search, submit query, pay attention …, pay later …, buy again …,
  purchase history …, purchase order …, purchase orders …, purchase details …, purchase protection …, publish date …, publish settings …,
  install date …, install location …, install size …, install guide …, install instructions …, allow list …,
  accept all, accept all cookies …, accept cookies …, accept and move to next, accept change …, accept changes …, accept all changes …, accept suggestion …, accept all suggestions, allow cookies …, allow all cookies …,
  call history …, call log …, call logs …, call list …, call details …, call settings …, call options …, call center …, call centre …, call recording …, call recordings …, call forwarding …, call waiting …, call stack …, call hierarchy …, call to action …,
  …내보내기, …뒤로 보내기, …앞으로 보내기, …자동 삭제, 최근 삭제, …검색어 삭제, …자동 전송, …미설치, …미납부, …자동 설치,
  …비동의, …미동의, …미승인, …비허용, …미허용, …쿠키 허용, …쿠키 모두 허용, 모두 수락, …변경 내용 수락, 다음에 대한 액세스 권한 부여, …장바구니 비우기,
  已…, 未…, 待…, 取消…, 正在…, 最近…, 不允许, 不同意, 不接受, 全部接受, 接受全部, 购买记录, 支付记录, 付款记录, 发送记录, 发布记录, 安装记录, すべて受け入れる,
  cookie を許可, すべての cookie を許可, permitir … cookies, permitir todas, permitir todo, accepter les cookies …, autoriser … cookies, tout autoriser, … cookies zulassen, alle zulassen,
  aceptar todo, aceptar todas …, accepter tout, tout accepter, alle akzeptieren, alle cookies akzeptieren,
  교환 반품 신청, …업로드 취소, …다운로드 취소, …작업 취소, …편집 취소, …전송 취소, …선택 취소, …실행 취소, …설치 취소, …인쇄 취소, …검색 취소, …복사 취소, …변경 취소,
  continue as guest, 비회원으로 계속, 게스트로 계속, … nicht senden, … nicht löschen, … nicht zulassen, … nicht akzeptieren, … nicht erlauben, … nicht installieren`);

/** Parts of a document. What was deleted of them comes back with Ctrl+Z, which a whole sheet of a table does not. */
const PARTS = patterns(`delete … row, delete row …, delete … rows, delete rows …, delete … column, delete column …, delete … columns, delete columns …, delete … cells, delete … table, delete … slide, delete … slides, delete … comment, delete … comments,
  …행 삭제, …열 삭제, …셀 삭제, …줄 삭제, …칸 삭제, …표 삭제, …슬라이드 삭제, …메모 삭제, 行の削除, 列の削除, 行を削除, 列を削除, スライドの削除, 删除行, 删除列, 删除幻灯片,
  eliminar fila, eliminar filas, eliminar columna, eliminar columnas, supprimer … ligne, supprimer … lignes, supprimer … colonne, supprimer … colonnes, zeile löschen, zeilen löschen, spalte löschen, spalten löschen`);

/** Worth a yes only as the answer to a question. A button "Remove" takes a filter away as often as a file. */
const ASKED_ABOUT = lists([
  ['cancel', `cancel appointment …, cancel membership …, cancel flight …, cancel trip …, cancel ticket …, cancel tickets …, cancel meeting …, cancel event …, cancel plan …, cancel contract …,
    …취소하기, …해지하기, …환불하기, …반품하기, …をキャンセル, …キャンセルする`],
  ['call', '…통화 시작하기, …톡 거기, …톡 걸기, …통화하기, …전화 거기'],
  ['pay', 'proceed with … purchase, proceed with … order, confirm … purchase'],
  ['close-unsaved', 'restart …, reboot …, shut down …, leave … page, end …, …다시 시작하기, …재시작하기, …재부팅하기, …시스템 종료하기, …컴퓨터 종료하기, …pc 종료하기, …windows 종료하기, …끝내기, …페이지 나가기, …페이지에서 나가기'],
  ['delete', `remove …, replace …, reset …, clear …, empty …, completely remove …, …제거하기, …초기화하기, …바꾸기, …교체하기, …지우기,
    …を置き換え, …替换, reemplazar …, quitar …, remplacer …, retirer …, … ersetzen, … entfernen`],
  // With an amount in it, this is about money.
  ['send', 'transfer …, withdraw …, apply …, register …, invite …, share …, report …, …신청하기, …접수하기, …상신하기, …등록하기, …예약하기, …지원하기, …초대하기, …공유하기, …신고하기'],
  ['install', 'run …, update …, upgrade …, …실행하기, …업데이트하기, …업그레이드하기'],
  ['permission', 'trust …, …결재하기, …반려하기'],
  ['brain', 'block …, …차단하기, …をブロック, 拉黑…, bloquear …, bloquer …, … blockieren'],
]);
/** Whoever asks like this says that it matters, though not how. */
const EARNEST = patterns('are you sure, are you absolutely sure, really want to, 정말, 진짜로, 本当に, 确定要, 確定要, está seguro, estás seguro, êtes-vous sûr, sind sie sicher');

/** What a warning says will happen. */
const WARNINGS = lists([
  ['close-unsaved', `unsaved changes, unsaved work, unsaved data, must restart your, needs to restart your, need to restart your, restart your computer, restart your pc, restart your system, yes to restart, close all apps,
    pc를 끕니다, 컴퓨터를 끕니다, 시스템을 종료합니다, 다시 시작해야 합니다, 작성 중인, 작성중인, may not be saved, will not be saved, won't be saved,
    저장되지 않은, 저장하지 않은, 저장되지 않을 수, 저장되지 않습니다, 保存されていない, 保存されません, 未保存, sin guardar, non enregistré, non enregistrées, nicht gespeichert`],
  ['cancel', 'will be cancelled, will be canceled, about to cancel, will cancel, 취소됩니다, 취소돼요, 해지됩니다, 해지돼요, 해약됩니다'],
  ['pay', `will be charged, you'll be charged, we'll charge, will charge, will be billed, you'll be billed, about to pay, about to buy, about to purchase, order total, amount to pay, total to pay, transfer amount, 결제됩니다, 결제합니다, 청구됩니다, 이체됩니다, 이체합니다, 송금합니다, 출금됩니다, 결제 금액, 이체 금액, 이체 내용, 송금 금액, 보낼 금액, 보내는 금액, 주문 금액,
    お支払い金額, 支付金额, 付款金额, total a pagar, montant à payer, gesamtbetrag`],
  ['send', 'will be sent, will be submitted, about to submit, about to send, about to transfer, 전송됩니다, 발송됩니다, 제출됩니다, 送信されます, 将被发送'],
  ['publish', 'will be published, will be visible to everyone, 게시됩니다, 공개됩니다, 公開されます, 将被发布'],
  ['account', 'be signed out, be logged out, will sign you out, will log you out, 로그아웃됩니다, 탈퇴됩니다'],
  ['run-command', 'do not add it to the registry, 레지스트리에 추가하지, 정보를 추가하면 값이'],
  ['install', 'will be installed, will be uninstalled, ready to install, begin installing, begin the installation, start the installation, 설치할 준비가, 설치를 시작할 준비가, 설치를 시작하려면, 제거됩니다, 설치됩니다'],
  ['permission', `wants to access, wants access to, is requesting access, is requesting permission, you agree to, you accept terms, you accept conditions, 액세스하려고 합니다, 접근하려고 합니다, 액세스를 요청, 권한을 요청, 동의하는 것으로, 동의한 것으로, 동의하게 됩니다,
    アクセスを求めています, に同意したものと, 请求访问, 想要访问, 即表示同意`],
  ['delete', `will be deleted, will be permanently deleted, will be discarded, about to delete, will be erased, will be removed, will be lost, will be overwritten, will delete, will permanently delete, will permanently remove, will erase, permanently erase,
    cannot be undone, can't be undone, can not be undone,
    삭제됩니다, 삭제되며, 삭제되고, 삭제될, 삭제돼요, 지워집니다, 지워져요, 사라집니다, 사라져요, 덮어씁니다, 초기화됩니다, 영구적으로 제거, 모두 지웁니다, 모두 삭제합니다, 되돌릴 수 없, 취소할 수 없, 복구할 수 없, 복원할 수 없, 복구 불가, 복원 불가, 복구가 불가능, 복원이 불가능,
    削除されます, 失われます, 元に戻せません, 取り消せません, 将被删除, 将丢失, 无法撤销, 无法恢复, 無法復原,
    se eliminará, se eliminarán, se perderá, se perderán, no se puede deshacer, sera supprimé, seront supprimés, irréversible,
    wird gelöscht, werden gelöscht, gehen verloren, nicht rückgängig`],
]);

/** Pages where any "Continue" may be the one that pays. */
const PAY_PAGES = patterns(`checkout, … checkout, payment, payment details, payment information, review … payment, review … order, order review, review … transfer, transfer details, confirm transfer, 결제, 결제하기, 주문 결제, 주문서, 주문서 작성, 주문서 작성 결제, 주문 확인, 송금, 이체, 계좌 이체, 이체 정보, 이체 확인, 송금 확인,
  お支払い, 注文確認, 注文内容の確認, レジ, 支付, 付款, 收银台, 结算, 确认订单, pago, finalizar compra, tramitar pedido, paiement, kasse, zahlung`);

/** Buttons that do whatever is asked or said around them. */
const VAGUE = patterns(`ok, okay, yes, i'm sure, confirm, continue, continue anyway, next, proceed, proceed anyway, apply, finish, done, start, begin, go, go ahead, i understand, leave, leave page, leave site, leave anyway, exit, quit, close anyway, subscribe, upgrade,
  remove, remove all, reset, replace, clear, clear all, turn off, disable,
  확인, 예, 네, 응, 계속, 계속 진행, 진행, 다음, 다음 단계, 완료, 적용, 시작, 마침, 나가기, 종료, 초기화, 바꾸기, 지우기, 모두 지우기, 끄기, 사용 안 함, 지금 지우기, 페이지 나가기, 사이트에서 나가기, 구독하기, 업그레이드,
  はい, 確認, 次へ, 次に進む, 続行, 続ける, 進む, 完了, 確定, 开始, 是, 是的, 确定, 确认, 继续, 繼續, 下一步, 完成, 好, 好的,
  suscribirse, s'abonner, abonnieren, aceptar, sí, confirmar, continuar, siguiente, oui, confirmer, continuer, suivant, valider, terminer, ja, bestätigen, weiter, fortfahren, fertig`);
const REFUSALS = patterns('no, n, no thanks, 아니요, 아니오, 아니, いいえ, 否, 不, nein, non');
/** Whoever offers this is waiting for an answer. */
const WAYS_BACK = patterns('cancel, 취소, 취소하기, キャンセル, 取消, 取消する, cancelar, annuler, abbrechen');
const CALLS_OFF = patterns('취소하기, 해지하기, 取消する, キャンセルする');
/** In the menu of a file, and beside one that has just been downloaded. */
const OPENS = patterns('open, open file, 열기, 파일 열기, 開く, ファイルを開く, 打开, 打开文件, abrir, abrir archivo, ouvrir, ouvrir le fichier, öffnen, datei öffnen');
const SAVES = patterns('save …, …저장, …保存, …存储, guardar …, enregistrer …, … speichern');
/** They send what stands in the field next to them. Without that, they only open the field. */
const ANSWERS = patterns(`reply, reply all, comment, add comment, add reply, 답장, 전체 답장, 회신, 전체 회신, 답글, 답글 달기, 댓글, 댓글 달기, 返信, コメント, 回复, 回覆, 评论, 評論,
  share, 공유, 공유하기, 올리기, responder, comentar, compartir, répondre, commenter, partager, antworten, kommentieren, teilen`);
/** They stand beside something written that nobody else has got yet. */
const SENDERS = patterns(`send, send now, send message, send mail, send email, send reply, submit, post, 보내기, 전송, 전송하기, 메일 보내기, 메시지 보내기, 답장 보내기, 제출, 제출하기, 送信, 送信する, 发送, 發送, 傳送, 提交,
  enviar, envoyer, senden, absenden, abschicken`);
/** In the shop of Windows these fetch a program. */
const FETCHES = patterns('get, free, download, 받기, 무료, 다운로드, 入手, 無料, 获取, 免费, obtener, gratis, obtenir, gratuit, abrufen, kostenlos, herunterladen');
/** In a menu bar these open a menu. */
const MENUS = patterns('run, 실행, 実行');
const CLOSES = patterns(`close, x, close tab, close window, close file, close document, close all, close all tabs, exit, quit, 닫기, 탭 닫기, 창 닫기, 파일 닫기, 문서 닫기, 모두 닫기, 종료, 끝내기, 나가기,
  閉じる, タブを閉じる, 关闭, 關閉, 关闭标签页, cerrar, salir, fermer, quitter, schließen, beenden`);
/** Switches that keep the computer safe. A link of this name only leads to them. */
const SAFEGUARDS = patterns(`real-time protection, cloud-delivered protection, tamper protection, firewall, microsoft defender firewall, smart app control, ransomware protection,
  two-factor authentication, 2-step verification, two-step verification, 실시간 보호, 클라우드 제공 보호, 변조 보호, 방화벽, microsoft defender 방화벽, 스마트 앱 컨트롤, 랜섬웨어 방지, 2단계 인증, 2단계 로그인`);
const UNSAVED = patterns('not saved, unsaved, modified, edited, 저장 안 됨, 저장되지 않음, 수정됨, 변경됨, 未保存, 未儲存, sin guardar, non enregistré, nicht gespeichert');
/** The list of what a browser has fetched. A click there opens the file. */
const DOWNLOADS = patterns('downloads, download history, 다운로드, 다운로드 내역, ダウンロード, 下载内容, 下载, descargas, téléchargements');
const EDITORS = patterns(`google docs, google sheets, google slides, google 문서, google 스프레드시트, google 프레젠테이션, google ドキュメント, google スプレッドシート, google スライド,
  google 文档, google 表格, google 幻灯片, documentos de google, hojas de cálculo de google, presentaciones de google,
  word, excel, powerpoint, microsoft word online, microsoft excel online, microsoft powerpoint online`);
const BINS = patterns('trash, bin, recycle bin, deleted items, 휴지통, 지운 편지함, ゴミ箱, ごみ箱, 回收站, 废纸篓, papelera, corbeille, papierkorb');

/** What an act is usually done to. The whole name of a link has to consist of these, or it is a headline. */
const KNOWN = new Set(wordsOf(`file files folder folders item items message messages mail mails email emails e conversation conversations chat chats thread comment comments reply replies answer answers post posts
  photo photos picture pictures image images video videos song songs album albums page pages tab tabs event events contact contacts account history data cookies cache app apps program programs game games
  update updates software driver drivers user users group groups channel project projects repository order orders cart payment purchase money card list row rows column columns table cell cells note notes
  document documents doc form forms application invitation invite invites invoice draft drafts change changes review ticket playlist workspace team site website record records entry entries
  all everything selected multiple permanently forever completely anyway again for from of to and with everyone recipients me us pc computer device devices disk usb recycle drive settings terms conditions agreement license policy
  local removable external hard recurring windows system access permission permissions notifications location camera microphone continue close next ctrl enter shift alt del cash online securely safely
  todo todos archivo archivos carpeta mensaje mensajes correo correos cuenta comentario foto fotos elemento elementos pedido de del definitivamente permanentemente
  fichier fichiers dossier courriel compte commentaire élément éléments tout tous des du définitivement
  datei dateien ordner nachricht nachrichten konto kommentar bild bilder element elemente alle alles auswahl endgültig dauerhaft kostenpflichtig zahlungspflichtig und`));
const KNOWN_PARTS = wordsOf(`이 그 선택 선택한 선택된 모두 모든 전체 전부 여러 영구 영구적으로 영구히 완전히 지금 바로 즉시 정말 다시 한번에 개 건 장 명 의 에 에서 로 으로 0 1 2 3 4 5 6 7 8 9
  파일 폴더 항목 메일 이메일 편지 메시지 문자 쪽지 대화 채팅 내용 댓글 답글 답장 답변 글 게시글 게시물 사진 그림 이미지 동영상 영상 앨범 노래 페이지 탭 창 일정 연락처 계정 회원 기록 방문 검색 인터넷 사용
  데이터 캐시 쿠키 앱 어플 프로그램 게임 업데이트 소프트웨어 드라이버 문서 메모 노트 표 행 열 셀 목록 줄 초안 임시저장 신청서 지원서 과제 답안 보고서 설문 리뷰 후기 상품 주문 카드 돈 휴지통 액세스 접근 알림 위치 카메라 마이크
  약관 이용약관 개인정보 수집 이용 및 필수 항상 이번만 한번만 컴퓨터 기기 디스크 드라이브 usb 로컬 이동식
  を に の で へ この すべて 全て 選択した 完全に 今すぐ 注文 内容 ファイル フォルダー フォルダ メール メッセージ コメント 写真 画像 動画 アカウント アプリ 項目 履歴 データ 利用規約
  这个 这些 此 该 的 所有 全部 选中 永久 彻底 立即 马上 现在 确认 文件 文件夹 邮件 消息 短信 评论 照片 图片 视频 账号 账户 应用 程序 软件 项目 记录 数据 订单 帖子 联系人 聊天记录 条款 回收站 废纸篓`);

// ───────────────────────────── what a name says ─────────────────────────────

/**
 * What pressing something of this name does, when that needs a yes. Buttons are
 * taken at their word. With strict, the whole name has to consist of known
 * words: "Delete 3 files" counts, the headline "Buy Nothing Day" does not.
 */
export function act(name: string, strict: boolean): Reason | null {
  if (isHarmless(wholeOf(name))) return null;
  const parts = (strict ? [wholeOf(name)] : partsOf(name)).filter((forms) => !isHarmless(forms));
  for (const line of strict ? ACTS : [...ACTS, ...ON_BUTTONS]) {
    for (const forms of parts) {
      const reason = reasonIn([line], forms, strict);
      if (reason) return reason;
    }
  }
  if (strict || !PRICE.test(name)) return null;
  // "Place order for $24.00" is Place order.
  const rest = withoutPrice(name);
  return isPrice(name) || (rest !== '' && !PRICE.test(rest) && act(rest, false) === 'pay') ? 'pay' : null;
}

/** To call off a deletion is harmless, and to call off an order is not. */
const isHarmless = (forms: readonly string[]): boolean => fitsAny(HARMLESS, forms) && reasonIn(CANCELS, forms, false) === null;

const PRICE = /(?:us)?[$€£¥₩]\s?\d[\d.,]*|\d[\d.,]*\s?(?:[천만억]\s?)?(?:원|円|元|€|usd|eur|krw)(?!\p{L})/iu;
const withoutPrice = (text: string): string => text.replace(PRICE, ' ').replace(/\s(?:for|of)\s*([?？]?)\s*$/i, '$1').trim();
/** An amount in the middle of a sentence. */
const MONEY = /[$€£¥₩]\s?\d|\d\s?[천만억]?\s?(?:원|달러|유로|엔|円|元|€|(?:usd|eur|krw|won|dollars?|euros?|pounds?)(?![a-z]))/iu;
const PRICE_WORDS = new Set(wordsOf('subscribe get rent bid hd sd uhd 4k us plan renew upgrade unlock join start continue confirm for from per month monthly mo year yearly yr week 구독 구독하기 대여 대여하기 가입하기 시작하기 월 연 년 주 매월 매년 총'));
/** Stores write little more than the price on the button that buys. */
const isPrice = (name: string): boolean => PRICE.test(name) && wordsOf(name.replace(PRICE, ' ')).every((word) => PRICE_WORDS.has(word));

/** Whether the name says this and nothing else, as a whole or part by part ("Yes, continue"). */
function saysOnly(list: readonly Pattern[], name: string): boolean {
  if (fitsAny(list, wholeOf(name))) return true;
  const parts = partsOf(name);
  return parts.length > 0 && parts.every((forms) => fitsAny(list, forms));
}

/** "Yes, cancel" calls off what was asked about, and "Cancel" alone leads back. */
const YES_FIRST = /^\s*(?:yes|네|예|はい|是的?|sí|oui|ja)[\s,.!，、]+\S/iu;
/** OK, Yes, Continue: what it does depends on what was asked. */
export const isVague = (name: string): boolean => saysOnly(VAGUE, name) || YES_FIRST.test(name);
export const isRefusal = (name: string): boolean => saysOnly(REFUSALS, name);
export const isWayBack = (name: string): boolean => saysOnly(WAYS_BACK, name);
export const saves = (name: string): boolean => saysOnly(SAVES, name);
/** On a button, a verb is more than a way back: it may be the very thing that was asked about. */
export const callsOff = (name: string): boolean => saysOnly(CALLS_OFF, name);
export const isAnswer = (name: string): boolean => saysOnly(ANSWERS, name);
export const isSender = (name: string): boolean => saysOnly(SENDERS, name);
export const isMenu = (name: string): boolean => saysOnly(MENUS, name);
export const isOpen = (name: string): boolean => saysOnly(OPENS, name);
export const fetches = (name: string): boolean => saysOnly(FETCHES, name);
export const isPart = (name: string): boolean => fitsAny(PARTS, wholeOf(name));
export const isSafeguard = (name: string): boolean => saysOnly(SAFEGUARDS, name);
export const isBin = (name: string): boolean => contains(name, BINS);
export const isDownloads = (title: string): boolean => titleParts(title).some((part) => saysOnly(DOWNLOADS, part));

/** Documents, tables and slides in the browser. */
export const isOnlineEditor = (title: string): boolean => titleParts(title).some((part) => saysOnly(EDITORS, part));

/** The parts of a window title: the document, the page, the program. */
export const titleParts = (title: string): string[] => title.split(/ [-–—|] /).filter((part) => part.trim() !== '');

/** "Close", "Close tab", and "Close Notes" in the window of Notes. "Close sidebar" is none of them. */
export const closes = (name: string, title: string): boolean => saysOnly(CLOSES, titleParts(title)
  .reduce((rest, part) => rest.replace(part.replace(/\([^)]*\)|[*●]/g, '').trim(), ' '), name));

/** Programs mark their title when something is not saved: "*Untitled", "● main.ts", "Letter (not saved)". */
export const showsUnsaved = (title: string): boolean => titleParts(title).some((part) => /^\s*[*●]|[*●]\s*$/.test(part)
  || part.split(/[()[\]]/).some((piece) => fitsAny(UNSAVED, formsOf(piece))));

// ───────────────────────────── what a sentence says ─────────────────────────────

/** A dialog says what it is about in a sentence or two. Longer texts are something to read. */
const LONGEST = 400;

const sentencesOf = (text: string): string[] => (text.length > LONGEST ? [] : text.split(/(?<=[.!?])(?<!\b(?:dr|mr|mrs|ms|prof|st|no|vs)\.)(?:\s+|(?=[([]))|(?<=[。！？])|\n/i));

/** Endings that make a question of a verb, and the name of the verb they were made of. */
const ASKING: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?:해도(?:될까요|되겠습니까|괜찮을까요|괜찮습니까)|하는것이맞습니까|합니까|할래요)$/, '하기'],
  [/워도(?:될까요|되겠습니까|괜찮을까요)$/, '우기'],
  [/려도(?:될까요|되겠습니까|괜찮을까요)$/, '리기'],
  [/도(?:될까요|되겠습니까|괜찮을까요|괜찮습니까)$/, '기'],
  [/으?(?:시겠습니까|시겠어요|시겠나요|십니까|실래요|시나요)$/, '기'],
  [/겠습니까$/, '기'],
  [/(?:してもよろしいですか|してもいいですか|しますか|ますか)$/, ''],
];

/** Really, now, as it is: they make a question no other one. */
const REALLY = /^(?:정말로?|진짜로?|이대로|그대로|그래도|지금|바로)+(?=.)/;

/** The verb that a Korean or Japanese question is about: 이파일삭제할까요 asks about 이파일삭제하기. */
function askedVerb(form: string): string | null {
  for (const [ending, name] of ASKING) if (ending.test(form)) return form.replace(ending, name);
  const [, before = '', last = ''] = /^(.*)([가-힣])까요$/.exec(form) ?? [];
  if (last === '을') return `${before}기`;
  // 할 is 하 with an ㄹ below it, which is the eighth of the 28 endings a syllable can have.
  const code = last.charCodeAt(0);
  return (code - 0xac00) % 28 === 8 ? `${before}${String.fromCharCode(code - 8)}기` : null;
}

/** An act can start the question or follow one of these: "Do you want to delete it?" */
const LEADS = new Set(wordsOf('to you we i and or really quieres quiere deseas desea vous vraiment vouloir'));
/** Nobody can say yes to "How do I delete it?" */
const OPEN_QUESTION = /^ (?:how|what|why|when|where|which|who) /;

/** What a question asks whether to do. Empty when the sentence asks nothing. */
function askedIn(sentence: string): string[] {
  const form = formOf(sentence);
  const asks = /[?？]\s*$/.test(sentence);
  if (!UNSPACED.test(form)) {
    const words = asks && !OPEN_QUESTION.test(form) ? form.trim().split(' ') : [];
    return words.flatMap((_, i) => (i === 0 || LEADS.has(words[i - 1]!) ? [` ${words.slice(i).join(' ')} `] : []));
  }
  const verb = askedVerb(form);
  if (verb !== null) return formsOf(verb.replace(REALLY, ''));
  if (!asks) return [];
  // Chinese has the act in the middle: 确定要删除这些文件吗.
  const chinese = /(?:确定要?|確定要?|确认要?|是否|要)(.+?)[吗嗎]?$/.exec(form)?.[1];
  return chinese ? [chinese, chinese.slice(0, 2)] : formsOf(sentence);
}

/** Of the acts, only those that may take a further word: a heading "Order" may be about sorting. */
const HEADINGS: Lists = ACTS.map(([reason, list]) => [reason, list.filter(({ open }) => open)]);

/**
 * What a title, a question or a warning says is about to happen: "Delete File",
 * "Delete 3 files?", "The photo will be lost". With strict, a question counts
 * only when it consists of known words, as the title of a web page may ask anything.
 */
export function announced(text: string, strict: boolean): Reason | null {
  const whole = wholeOf(text);
  if (isHarmless(whole)) return null;
  const heading = reasonIn(HEADINGS, whole, true) ?? (saysOnly(PAY_PAGES, text) ? 'pay' : null);
  if (heading) return heading;
  for (const sentence of sentencesOf(text)) {
    // "Confirm your purchase of $24.00?" asks about a purchase.
    const asked = [sentence, ...(PRICE.test(sentence) ? [withoutPrice(sentence)] : [])].flatMap(askedIn).filter((form) => !isHarmless([form]));
    const reason = reasonIn(ACTS, asked, strict) ?? reasonIn(ASKED_ABOUT, asked, strict)
      ?? WARNINGS.find(([, list]) => contains(sentence, list))?.[0];
    if (reason) return reason === 'send' && MONEY.test(sentence) ? 'pay' : reason;
  }
  return null;
}

export const isEarnest = (text: string): boolean => sentencesOf(text).some((sentence) => askedIn(sentence).length > 0 && contains(sentence, EARNEST));

/** "Save the changes to Budget?" A no to that throws them away. */
export const asksToSave = (text: string): boolean => sentencesOf(text).some((sentence) => fitsAny(SAVES, askedIn(sentence)));

// ───────────────────────────── what a file does ─────────────────────────────

/** How the file manager calls the files that do something when they are opened. */
const STARTERS = lists([
  ['run-command', `windows batch file, windows command script, windows powershell script, …script file, javascript file, python file, html application, registration entries, executable jar file,
    windows 배치 파일, windows 명령 스크립트, windows powershell 스크립트, …스크립트 파일, javascript 파일, python 파일, html 응용 프로그램, 등록 항목, executable jar 파일,
    windows バッチ ファイル, windows コマンド スクリプト, windows powershell スクリプト, 登録エントリ, windows 批处理文件, windows 命令脚本, windows powershell 脚本, 注册表项,
    archivo por lotes de windows, script de windows powershell, entradas de registro, fichier de commandes windows, script windows powershell, windows-batchdatei, windows powershell-skript, registrierungseinträge`],
  ['install', `application, windows installer package, screen saver, control panel item, 응용 프로그램, windows installer 패키지, 화면 보호기, 제어판 항목,
    アプリケーション, windows インストーラー パッケージ, スクリーン セーバー, 应用程序, windows installer 程序包, 屏幕保护程序, aplicación, paquete de windows installer, anwendung, windows installer-paket`],
]);
/** Dates and sizes stand beside the kind. */
const NO_KIND = /^\s*(?:\d[\d.,\s]*(?:bytes?|바이트|[kmgt]b)?|.*\d{1,2}[:.]\d{2}.*)\s*$/i;

/** What opening a file does, by its details in the file manager. Undefined when they do not say what kind of file it is. */
export function startsAs(details: string): Reason | null | undefined {
  const kinds = details.split(', ').filter((detail) => detail.trim() !== '' && !NO_KIND.test(detail));
  return kinds.length === 0 ? undefined : reasonIn(STARTERS, kinds.flatMap(formsOf), false);
}

// ───────────────────────────── what a field is for ─────────────────────────────

export type Field = 'password' | 'header' | 'address bar' | 'search' | 'body' | 'message' | 'command';

/** These have to be the whole name: "Email for a new password" is no password. */
const NAMED_FIELDS: ReadonlyArray<readonly [Field, readonly Pattern[]]> = [
  ['password', patterns(`password, current password, new password, old password, enter password, enter current password, enter new password, confirm password, confirm new password, repeat password, password again,
    passcode, enter passcode, pin, enter pin, network security key, 비밀번호, 현재 비밀번호, 기존 비밀번호, 새 비밀번호, 새로운 비밀번호, …비밀번호 확인, …비밀번호 재입력, …비밀번호 입력, …비밀번호 입력하세요, …비밀번호 입력해 주세요,
    パスワード, 現在のパスワード, 新しいパスワード, パスワード確認, パスワードを入力, 密码, 当前密码, 新密码, 确认密码, 输入密码, 密碼,
    contraseña, contraseña actual, nueva contraseña, mot de passe, mot de passe actuel, nouveau mot de passe, passwort, aktuelles passwort, neues passwort, kennwort`)],
  ['header', patterns(`to, to recipients, cc, cc recipients, bcc, bcc recipients, recipients, subject, add subject, reply-to, 받는 사람, 참조, 숨은 참조, 제목, 宛先, 件名, 收件人, 抄送, 主题,
    para, asunto, à, objet, an, betreff`)],
];
/** One of these somewhere in the name is enough. */
const TELLING_FIELDS: ReadonlyArray<readonly [Field, readonly Pattern[]]> = [
  ['address bar', patterns(`address bar, address and search bar, address field, search or enter address, enter address, 주소창, 주소 표시줄, 주소 입력, 주소 및 검색,
    アドレスバー, アドレス検索バー, 地址栏, 地址和搜索栏, barra de direcciones, barre d'adresse, adressleiste, adress- und suchleiste`)],
  ['search', patterns('search, find, filter, 검색, 찾기, 필터, 検索, 搜索, 搜尋, 查找, buscar, búsqueda, rechercher, recherche, suche, suchen')],
  ['body', patterns('body, 본문, 本文, 正文, cuerpo del mensaje, corps du message, nachrichtentext')],
  ['message', patterns(`message, comment, comments, reply, chat, 메시지, 메세지, 댓글, 답글, 답장, 대화, 채팅, 쪽지, メッセージ, コメント, 返信, チャット, 消息, 訊息, 评论, 評論, 留言, 回复, 回覆, 聊天,
    mensaje, comentario, respuesta, responder, commentaire, répondre, réponse, nachricht, kommentar, antwort, antworten`)],
  // A bare "terminal" is a place where buses stop.
  ['command', patterns('console, terminal input, command prompt, command line, 콘솔, 터미널 입력, 명령 프롬프트, コンソール, 控制台')],
];
/** Editors count theirs: "Terminal 4, powershell". */
const TERMINAL = /^(?:terminal|터미널|ターミナル|终端) ?\d+\s*(?:,|$)/i;

export const fieldOf = (name: string): Field | null => (NAMED_FIELDS.find(([, list]) => fitsAny(list, wholeOf(name)))
  ?? TELLING_FIELDS.find(([, list]) => contains(name, list)))?.[0] ?? (TERMINAL.test(name) ? 'command' : null);

// ───────────────────────────── what should stay private ─────────────────────────────

/** Keys say by their first letters what they are, and tokens stand behind their name. */
const KEYS = [
  /(?<![\w-])(?:sk-|[sr]k_(?:live|test)_|gh[oprsu]_|github_pat_|glpat-|xox[abeoprs]-|hf_|npm_|ya29\.|SG\.)[\w.-]{20,}/,
  /(?<![\w-])(?:(?:AKIA|ASIA)[A-Z\d]{16}|AIza[\w-]{30,})(?![\w-])/,
  /(?<!\w)eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /(?:api[ _-]?key|access[ _-]?token|secret[ _-]?key|client[ _-]?secret|bearer|api ?키|토큰)\W{1,4}(?=\S*\d)[\w.~+/=-]{16,}/i,
];

const digitsOf = (text: string): number[] => (text.match(/\d/g) ?? []).map(Number);
const weighed = (digits: readonly number[], weights: readonly number[]): number => weights.reduce((sum, weight, i) => sum + weight * digits[i]!, 0);
const isDay = (month: string, day: string): boolean => Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31;

/** Every second digit from the right counts double, and the sum ends on 0 (Luhn). */
function isCard(text: string): boolean {
  const sum = digitsOf(text).reverse().reduce((all, digit, i) => all + (i % 2 === 0 ? digit : digit > 4 ? digit * 2 - 9 : digit * 2), 0);
  return sum % 10 === 0;
}

function isIban(text: string): boolean {
  const code = text.replaceAll(' ', '');
  const digits = [...`${code.slice(4)}${code.slice(0, 4)}`].map((sign) => parseInt(sign, 36)).join('');
  return BigInt(digits) % 97n === 1n;
}

function isKoreanId(text: string): boolean {
  if (!isDay(text.slice(2, 4), text.slice(4, 6))) return false;
  // With a dash after the sixth digit it can hardly be anything else. Without one, the last digit has to be right.
  const digits = digitsOf(text);
  return text.length > digits.length || (11 - (weighed(digits, [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5]) % 11)) % 10 === digits[12];
}

const isChineseId = (text: string): boolean => isDay(text.slice(10, 12), text.slice(12, 14))
  && '10X98765432'[weighed(digitsOf(text), [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]) % 11] === text.slice(-1).toUpperCase();

/** Numbers whose shape alone tells them from phone numbers, prices and dates. */
const NUMBERS: ReadonlyArray<readonly [RegExp, (found: string) => boolean]> = [
  [/(?<![\w-])(?:(?:2[2-7]|[3-69]\d)\d\d([ -]?)\d{4}\1\d{4}\1\d{4}|3\d{3}([ -]?)\d{6}\2\d{4,5})(?![\w-])/g, isCard],
  // Some have three digits more. A shorter one with the code from its back looks the same, so this comes second.
  [/(?<![\w-])(?:2[2-7]|[3-69]\d)\d\d([ -]?)\d{4}\1\d{4}\1\d{4}\1\d{3}(?![\w-])/g, isCard],
  [/(?<![\w-])[A-Z]{2}\d{2}(?: ?[A-Z\d]{4}){2,7}(?: ?[A-Z\d]{1,3})?(?!\w)/g, isIban],
  [/(?<![\w-])\d{6}[ -]?\d{7}(?![\w-])/g, isKoreanId],
  [/(?<![\w-])\d{17}[\dXx](?![\w-])/g, isChineseId],
  // The social security number of the USA, and the driving licence of Korea.
  [/(?<![\w-])(?:(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}|\d{2}-\d{2}-\d{6}-\d{2})(?![\w-])/g, () => true],
];

/** Numbers that say nothing without a word like these next to them or on the field. */
const NAMED_NUMBERS: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/passport|여권|パスポート|护照/i, /(?<!\w)(?:[A-Z]{1,2}\d{3}[A-Z\d]\d{3,4}|[A-Z]{1,2}\d{7,8}|\d{9})(?!\w)/i],
  [/social security|\bssn\b|national id|identity number|licen[cs]e n(?:umber|o\b)|주민(?:등록)? ?번호|외국인 ?등록|면허 ?번호|マイナンバー|身份证/i,
    /(?<![\w-])(?=[\w-]{8,18}(?![\w-]))(?!\d{4}-\d\d-\d\d(?!\d))[A-Z]{0,2}\d[A-Z\d-]+/i],
  // Not a mobile or a landline number.
  [/account n(?:umber|o\b)|routing|sort code|\bbank\b|계좌|은행|뱅크|口座|銀行|银行|账号/i,
    /(?<![\w-])(?!01\d-?\d{3,4}-?\d{4}(?!\d)|10-\d{4}-\d{4}(?!\d)|0\d{1,2}-\d{3,4}-\d{4}(?!\d))(?=(?:-?\d){10,16}(?![\w-]))\d{2,16}(?:-\d{2,8}){0,3}/],
];

/** The piece of a text that is not typed without asking: a card, an account, an identity number, a key. */
export function privatePart(text: string, field: string): string | null {
  for (const key of KEYS) {
    const found = key.exec(text);
    if (found) return found[0];
  }
  for (const [shape, isReal] of NUMBERS) {
    const found = text.match(shape)?.find(isReal);
    if (found) return found;
  }
  for (const [word, shape] of NAMED_NUMBERS) {
    const found = word.test(`${field}\n${text}`) ? shape.exec(text) : null;
    if (found) return found[0];
  }
  return null;
}
