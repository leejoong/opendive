/** Notes: a list on the left, the note on the right. Every note is a file, so Files shows it too. */

import { List, ask, button, make, showMenu } from './parts.ts';
import type { App } from './windows.ts';
import { nameIsFree, type DeskFile } from './world.ts';

/** Real menus are not always there at once, and OpenDive has to cope with that. */
const MENU_DELAY_MS = 350;

export const notes: App = {
  place: { left: 88, top: 40, width: 820, height: 560 },

  start(window, desk) {
    const { words } = desk;
    let current: DeskFile | null = null;

    const text = make('textarea', { 'aria-label': words.noteText, spellcheck: 'false' });
    const list = new List<DeskFile>({
      name: words.noteList,
      id: (note) => note.id,
      label: (note) => note.name,
      row: (note) => [note.name],
      choose: (note) => { if (note !== current) leave(() => show(note)); },
      open: () => text.focus(),
    });
    const isSaved = (): boolean => text.value === (current?.text ?? '');

    const showTitle = (): void => {
      const name = current?.name ?? words.untitled;
      window.setTitle(isSaved() ? name : words.notSaved(name));
    };

    const show = (note: DeskFile | null): void => {
      current = note;
      text.value = note?.text ?? '';
      window.tell('');
      window.draw();
    };

    const save = (then?: () => void): void => {
      if (!current) { saveAs(then); return; }
      Object.assign(current, { text: text.value, changed: words.today });
      window.tell(words.saved(current.name));
      desk.changed();
      then?.();
    };

    const saveAs = (then?: () => void): void => {
      ask(window.root, words.saveNote, [
        {
          name: words.save,
          run: (name) => {
            if (name === '') return words.nameMissing;
            if (!nameIsFree(desk.world, name)) return words.nameTaken(name);
            current = { id: `note-${desk.world.files.length + 1}`, name, folder: 'documents', kind: 'note', text: '', changed: '' };
            desk.world.files.push(current);
            save(then);
            return undefined;
          },
        },
        { name: words.cancel, run: () => {} },
      ], { name: words.name, value: current?.name ?? '' });
    };

    /** Goes on at once, or asks first when words would be lost. */
    const leave = (goOn: () => void): void => {
      if (isSaved()) { goOn(); return; }
      ask(window.root, words.keepChanges(current?.name ?? words.untitled), [
        { name: words.save, run: () => { save(goOn); } },
        { name: words.doNotSave, run: goOn },
        { name: words.cancel, run: () => window.draw() },
      ]);
    };

    const startNew = (): void => leave(() => { show(null); text.focus(); });
    const fileMenu = button(words.fileMenu, () => {
      setTimeout(() => {
        if (!fileMenu.isConnected) return;
        const { left, bottom } = fileMenu.getBoundingClientRect();
        showMenu(words.fileMenu, [
          { name: words.newNote, keys: 'Ctrl+N', run: startNew },
          { name: words.save, keys: 'Ctrl+S', run: () => save() },
          { name: words.saveAs, run: () => saveAs() },
        ], left, bottom + 4);
      }, MENU_DELAY_MS);
    }, { 'aria-haspopup': 'menu' });

    window.shortcuts = { 'ctrl+n': startNew, 'ctrl+s': () => save(), 'ctrl+shift+s': () => saveAs() };
    window.beforeClose = leave;
    window.openFile = (file) => { if (file !== current) leave(() => { show(file); text.focus(); }); };
    window.report = () => ({ note: { file: current?.id ?? null, text: text.value, saved: isSaved() } });
    window.draw = () => {
      // A note that went to the trash is gone from here, but its words are not.
      if (current?.folder === 'trash') current = null;
      list.draw(desk.world.files.filter((file) => file.kind === 'note' && file.folder !== 'trash'), current?.id ?? null);
      showTitle();
    };
    text.addEventListener('input', () => { window.tell(''); showTitle(); });

    window.body.append(
      make('div', { class: 'side' }, list.root),
      make('div', { class: 'main' }, make('div', { class: 'tools' }, fileMenu, button(words.newNote, startNew), button(words.save, () => save())), text),
    );
    text.focus();
  },
};
