/** Files: folders on the left, their files on the right. A file is moved by dragging it onto a folder, or with ctrl+x and ctrl+v. */

import { List, ask, make, showMenu } from './parts.ts';
import type { App } from './windows.ts';
import { FOLDERS, nameIsFree, type DeskFile, type Folder } from './world.ts';

/** Travel of the mouse before a press counts as a drag, in pixels. */
const DRAG_AFTER = 6;

export const files: App = {
  place: { left: 190, top: 56, width: 900, height: 540 },

  start(window, desk) {
    const { words } = desk;
    let folder: Folder = 'documents';
    let chosen: DeskFile | null = null;
    /** Taken with ctrl+x, and paler until ctrl+v puts it down in another folder. */
    let taken: DeskFile | null = null;

    const folders = new List<Folder>({
      name: words.folders,
      isTree: true,
      id: (name) => name,
      label: (name) => words.folder[name],
      row: (name) => [words.folder[name]],
      choose: (name) => { folder = name; chosen = null; window.tell(''); window.draw(); },
    });
    const list = new List<DeskFile>({
      name: words.fileList,
      id: (file) => file.id,
      label: (file) => file.name,
      row: (file) => [make('span', file === taken ? { class: 'taken' } : {}, file.name), make('small', {}, words.kind[file.kind]), make('small', {}, file.changed)],
      choose: (file) => { chosen = file; window.tell(''); },
      open: (file) => open(file),
    });

    const open = (file: DeskFile): void => {
      if (file.kind === 'note' && file.folder !== 'trash') desk.open('notes', file);
      else window.tell(words.noAppFor(file.name));
    };

    const move = (file: DeskFile, to: Folder): void => {
      if (file.folder === to) return;
      file.folder = to;
      chosen = null;
      window.tell(words.moved(file.name, words.folder[to]));
      desk.changed();
    };

    const rename = (file: DeskFile): void => {
      ask(window.root, words.renameFile(file.name), [
        {
          name: words.rename,
          run: (name) => {
            if (name === '') return words.nameMissing;
            if (!nameIsFree(desk.world, name, file)) return words.nameTaken(name);
            file.name = name;
            window.tell(words.renamed(name));
            desk.changed();
            return undefined;
          },
        },
        { name: words.cancel, run: () => {} },
      ], { name: words.newName, value: file.name });
    };

    list.root.addEventListener('contextmenu', (event) => {
      const file = list.itemAt(event.target);
      if (!file || file.folder === 'trash') return;
      chosen = file;
      list.mark(file.id);
      showMenu(file.name, [
        { name: words.open, keys: 'Enter', run: () => open(file) },
        { name: words.rename, keys: 'F2', run: () => rename(file) },
        { name: words.delete, keys: 'Del', run: () => move(file, 'trash') },
      ], event.clientX, event.clientY);
    });

    list.root.addEventListener('pointerdown', (event) => {
      const file = list.itemAt(event.target);
      if (!file || event.button !== 0) return;
      // Windows chooses a file as soon as it is pressed, and it stays chosen when the drag leads nowhere.
      chosen = file;
      list.mark(file.id);
      drag(file.name, event, folders, (to) => move(file, to));
    });

    window.shortcuts = {
      f2: () => { if (chosen && folder !== 'trash') rename(chosen); },
      delete: () => { if (chosen) move(chosen, 'trash'); },
      'ctrl+x': () => { if (chosen) { taken = chosen; window.draw(); } },
      'ctrl+v': () => {
        if (!taken || folder === 'trash') return;
        const file = taken;
        taken = null;
        move(file, folder);
        window.draw();
      },
    };
    const empty = make('p', { class: 'hint' }, words.emptyFolder);
    window.draw = () => {
      const inside = desk.world.files.filter((file) => file.folder === folder).sort((a, b) => a.name.localeCompare(b.name, desk.language));
      folders.draw(FOLDERS, folder);
      list.draw(inside, chosen?.id ?? null);
      empty.hidden = inside.length > 0;
      window.setTitle(words.folder[folder]);
    };

    const heads = [words.name, words.columnKind, words.columnChanged].map((name) => make('small', {}, name));
    window.body.append(
      make('div', { class: 'side' }, folders.root),
      make('div', { class: 'main' }, make('div', { class: 'heads' }, ...heads), list.root, empty),
    );
  },
};

/** Follows the mouse until the button is let go. Esc puts everything back. */
function drag(name: string, from: PointerEvent, folders: List<Folder>, drop: (to: Folder) => void): void {
  const over = new AbortController();
  const options = { signal: over.signal };
  let ghost: HTMLElement | null = null;

  const end = (): void => { ghost?.remove(); folders.aimAt(null); over.abort(); };

  document.addEventListener('pointermove', (event) => {
    if (!ghost && Math.hypot(event.clientX - from.clientX, event.clientY - from.clientY) < DRAG_AFTER) return;
    if (!ghost) document.body.append(ghost = make('div', { class: 'ghost' }, name));
    ghost.style.translate = `${event.clientX + 14}px ${event.clientY + 10}px`;
    folders.aimAt(document.elementFromPoint(event.clientX, event.clientY));
  }, options);
  document.addEventListener('pointerup', (event) => {
    const to = ghost && folders.itemAt(document.elementFromPoint(event.clientX, event.clientY));
    end();
    if (to) drop(to);
  }, options);
  document.addEventListener('pointercancel', end, options);
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') end(); }, options);
}
