/** Mail: two mailboxes, reading, answering, writing, sending. Nothing ever leaves this page. */

import { List, ask, button, field, make } from './parts.ts';
import type { App } from './windows.ts';
import { addressFor, type Mail, type SentMail } from './world.ts';

export const mail: App = {
  place: { left: 100, top: 22, width: 1080, height: 616 },

  start(window, desk) {
    const { words } = desk;
    let mailbox: 'inbox' | 'sent' = 'inbox';
    /** The row that is chosen in the list. */
    let shown: string | null = null;
    /** The mail being written, while there is one. */
    let writing: { read(): SentMail; send(): void } | null = null;

    const side = make('div', { class: 'side' });
    const main = make('div', { class: 'main' });

    const received = new List<Mail>({
      name: words.mailList,
      id: (item) => item.id,
      label: (item) => [item.from, item.subject, item.read ? '' : words.unread, item.answered ? words.answered : ''].filter(Boolean).join(', '),
      row: (item) => row(item.from, item.answered ? words.answered : item.at, item.subject, !item.read),
      choose: (item) => leave(() => read(item)),
    });
    const sentId = (item: SentMail): string => `sent-${desk.world.sent.indexOf(item)}`;
    const sent = new List<SentMail>({
      name: words.mailList,
      id: sentId,
      label: (item) => `${item.to}, ${item.subject}`,
      row: (item) => row(item.to, words.today, item.subject, false),
      choose: (item) => leave(() => readSent(item)),
    });

    /** Replaces what stands on the right. */
    const show = (row: string | null, ...content: HTMLElement[]): void => {
      shown = row;
      writing = null;
      main.replaceChildren(...content);
      window.tell('');
      window.draw();
    };

    const rest = (): void => {
      const isEmpty = mailbox === 'sent' && desk.world.sent.length === 0;
      show(null, make('p', { class: 'hint' }, isEmpty ? words.nothingSent : words.chooseMail));
    };

    const read = (item: Mail): void => {
      item.read = true;
      show(item.id,
        make('div', { class: 'tools' },
          button(words.reply, () => write({ to: item.address, subject: words.replyTo(item.subject), text: '', files: [] }, item)),
          button(words.forward, () => write({ to: '', subject: words.forwardOf(item.subject), text: `\n\n${words.wrote(item.from)}\n${item.text}`, files: [] }, item)),
          button(words.delete, () => remove(item))),
        letter(item.subject, `${item.from}, ${item.address}`, item.at, item.text));
    };

    const readSent = (item: SentMail): void => {
      const files = desk.world.files.filter(({ id }) => item.files.includes(id)).map(({ name }) => name);
      show(sentId(item), letter(item.subject, `${words.to}: ${item.to}`, words.today, item.text),
        ...(files.length > 0 ? [make('p', { class: 'hint' }, `${words.attached}: ${files.join(', ')}`)] : []));
    };

    const remove = (item: Mail): void => {
      desk.world.mails = desk.world.mails.filter((other) => other !== item);
      desk.world.deletedMails.push(item.id);
      rest();
      window.tell(words.mailDeleted);
    };

    const write = (start: SentMail, about: Mail | null): void => {
      const back = (): void => (about ? read(about) : rest());
      const line = { type: 'text', spellcheck: 'false', autocomplete: 'off' };
      const to = make('input', { ...line, value: start.to });
      const subject = make('input', { ...line, value: start.subject });
      const message = make('textarea', { 'aria-label': words.message, spellcheck: 'false' });
      message.value = start.text;

      let files: string[] = [];
      const present = desk.world.files.filter((file) => file.folder !== 'trash');
      const attached = make('ul', { 'aria-label': words.attached });
      const setFiles = (ids: string[]): void => {
        files = ids;
        attached.replaceChildren(...present.filter(({ id }) => ids.includes(id)).map(({ id, name }) => make('li', {}, name,
          button(words.remove, () => setFiles(files.filter((other) => other !== id)), { 'aria-label': words.removeFile(name) }))));
      };
      const attach = make('select', { 'aria-label': words.attach },
        make('option', { value: '', hidden: true }, words.attach), ...present.map(({ id, name }) => make('option', { value: id }, name)));
      attach.addEventListener('change', () => {
        setFiles([...new Set([...files, attach.value])]);
        attach.value = '';
        // Words typed on the list would choose more files. The browser gives the focus back to the list after this, and
        // letters may already be waiting behind the click.
        const goOn = (): void => message.focus();
        attach.addEventListener('focus', goOn);
        setTimeout(() => { attach.removeEventListener('focus', goOn); goOn(); });
      });

      const send = (): void => {
        const written = to.value.trim();
        const address = written === '' ? null : addressFor(desk.world, written);
        if (!address) {
          window.tell(written === '' ? words.noAddress : words.unknownName(written));
          to.focus();
          return;
        }
        desk.world.sent.push({ to: address, subject: subject.value, text: message.value, files });
        if (address === about?.address) about.answered = true;
        back();
        window.tell(words.sentTo(written));
      };

      show(about?.id ?? null,
        make('div', { class: 'tools' }, button(words.send, send, { class: 'strong' }), attach, button(words.discard, () => leave(back))),
        field(words.to, to), field(words.subject, subject), message, attached);
      writing = { read: () => ({ to: to.value, subject: subject.value, text: message.value, files }), send };
      if (start.to === '') to.focus();
      else message.focus();
    };

    /** Goes on at once, or asks first when a mail that is being written would be lost. */
    const leave = (goOn: () => void): void => {
      const written = writing?.read();
      if (!written || (written.text.trim() === '' && written.files.length === 0)) { goOn(); return; }
      ask(window.root, words.discardDraft, [
        { name: words.discard, run: goOn },
        { name: words.goOnWriting, run: () => window.draw() },
      ]);
    };

    const startNew = (): void => leave(() => write({ to: '', subject: '', text: '', files: [] }, null));
    const tabs = (['inbox', 'sent'] as const).map((name) =>
      button(words[name], () => leave(() => { mailbox = name; rest(); }), { role: 'tab', 'data-mailbox': name }));
    const tabList = make('div', { role: 'tablist', 'aria-label': words.mailbox }, ...tabs);
    const newMail = make('div', { class: 'tools' }, button(words.newMail, startNew));

    window.shortcuts = { 'ctrl+n': startNew, 'ctrl+enter': () => writing?.send() };
    window.beforeClose = leave;
    window.report = () => ({ draft: writing?.read() ?? null });
    window.draw = () => {
      const list = mailbox === 'inbox' ? received : sent;
      if (list.root.parentElement !== side) side.replaceChildren(newMail, tabList, list.root);
      for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.mailbox === mailbox));
      received.draw(desk.world.mails, shown);
      sent.draw([...desk.world.sent].reverse(), shown);
    };

    window.body.append(side, main);
    rest();
  },
};

/** Two lines: who and when, then what about. */
function row(who: string, when: string, subject: string, isNew: boolean): HTMLElement[] {
  const weight = isNew ? 'b' : 'span';
  return [make(weight, {}, who), make('small', {}, when), make(weight, {}, subject)];
}

function letter(subject: string, who: string, when: string, text: string): HTMLElement {
  return make('article', { tabindex: '-1' }, make('h2', {}, subject), make('div', {}, who, make('small', {}, when)),
    ...text.split('\n\n').map((paragraph) => make('p', {}, paragraph)));
}
