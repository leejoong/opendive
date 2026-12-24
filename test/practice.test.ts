import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { realClock as clock } from '../src/core/clock.ts';
import { compare, countCells, prove } from '../src/core/proof.ts';
import type { Deed, Element, Language } from '../src/core/types.ts';
import { WORDS } from '../src/ui/practice/words.ts';
import { Hands, cannotOpen, middle, startDesks, type Desks, type RemoteDesk } from './support/practice.ts';

let desks: Desks;
let desk: RemoteDesk;
let hands: Hands;

const names = (elements: Element[], role: string): string[] => elements.filter((element) => element.role === role).map(({ name }) => name);
const listed = async (role: string): Promise<string[]> => names((await desk.read(1000)).elements, role);
const fileNamed = async (name: string) => (await desk.state()).files.find((file) => file.name === name);
const note = async () => (await desk.state()).note;

describe('the practice desk', { skip: cannotOpen }, () => {
  before(async () => {
    desks = await startDesks('practice');
    desk = desks.desk('en');
    hands = new Hands(desk);
  });
  after(() => desks.stop());
  beforeEach(() => desk.reset());

  // Both kinds of window get the same input: the hidden one of the benchmark, and the one a person looks at.
  for (const visible of [false, true]) {
    describe(visible ? 'in a window for people' : 'in a hidden window', () => {
      before(() => {
        desk = desks.desk('en', visible);
        hands = new Hands(desk);
      });
      after(() => {
        desk = desks.desk('en');
        hands = new Hands(desk);
      });

      test('the picture is 1280 wide, and the fingerprint shows the same', async () => {
        const empty = await desk.glance();
        await hands.open('Mail');
        const { picture, print } = await desk.look();
        assert.deepEqual([picture.mime, picture.width, picture.height], ['image/jpeg', 1280, 720]);
        assert.deepEqual([print.cols, print.rows, print.luma.length], [160, 90, 160 * 90]);
        // The browser opens the JPEG by itself and makes it as small as the fingerprint.
        const luma = await desk.page<number[]>(`(async () => {
          const bytes = Uint8Array.from(atob('${Buffer.from(picture.data).toString('base64')}'), (letter) => letter.charCodeAt(0));
          const drawing = new OffscreenCanvas(160, 90).getContext('2d');
          drawing.imageSmoothingQuality = 'high';
          drawing.drawImage(await createImageBitmap(new Blob([bytes])), 0, 0, 160, 90);
          const { data } = drawing.getImageData(0, 0, 160, 90);
          return Array.from({ length: 160 * 90 }, (_, i) => data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11);
        })()`);
        const distance = (other: Uint8Array): number => luma.reduce((sum, value, i) => sum + Math.abs(value - other[i]!), 0) / luma.length;
        assert.ok(distance(print.luma) < 3, `the fingerprint is ${distance(print.luma).toFixed(1)} away from its picture`);
        assert.ok(distance(empty.luma) > 10, 'the same measure tells another picture apart');
      });

      test('letters, signs, line breaks and Hangul arrive as they are', async () => {
        await hands.open('Notes');
        // Some of it goes in as keys and some as words, and it must not get mixed up.
        const text = `He said: "1 + 1 = 2"; {a|b} ~ C:\\x <y> & 50%!\n안녕하세요, 우유랑 빵 사기 🙂 é\nThe end${'\nab\n가나'.repeat(8)}`;
        await hands.type(text);
        assert.equal((await note())?.text, text);
        const { focus } = await desk.front();
        assert.deepEqual([focus?.role, focus?.name, focus?.value, focus?.beforeCaret], ['edit', 'Note text', text, text]);
      });

      test('a double click takes a word, a triple click the line', async () => {
        await hands.open('Notes');
        await hands.type('one two three');
        const { box } = await hands.find('edit', 'Note text');
        const onFirstWord = { x: box.x + 0.02, y: box.y + 0.04 };
        await desk.act({ do: 'click', at: onFirstWord, button: 'left', count: 2, mods: [] });
        await hands.type('six ');
        // Windows takes the space behind the word along, other systems leave it there.
        assert.equal((await note())?.text.trimEnd().replace(/ +/g, ' '), 'six two three');
        await desk.act({ do: 'click', at: onFirstWord, button: 'left', count: 3, mods: [] });
        await hands.type('gone');
        assert.equal((await note())?.text, 'gone');
      });

      test('a drag moves a file onto a folder, and a window by its title', async () => {
        await hands.open('Files');
        await hands.click('tree item', 'Downloads');
        await hands.drag(['list item', 'Sailing boat'], ['tree item', 'Pictures']);
        assert.equal((await fileNamed('Sailing boat'))?.folder, 'pictures');

        const close = await hands.find('button', 'Close Files');
        const from = { x: close.box.x - 0.2, y: middle(close).y };
        await desk.act({ do: 'drag', from, to: { x: from.x - 0.1, y: from.y + 0.05 } });
        const moved = await hands.find('button', 'Close Files');
        assert.ok(Math.abs(moved.box.x - close.box.x + 0.1) < 0.003 && Math.abs(moved.box.y - close.box.y - 0.05) < 0.003);
      });

      test('the wheel scrolls the list under the pointer, both ways', async () => {
        await hands.open('Mail');
        const start = await listed('list item');
        await hands.scroll('list item', /Lunch/, 'down', 4);
        const later = await listed('list item');
        assert.ok(!later.includes(start[0]!) && later.length > 3, later.join(' | '));
        await hands.scroll('list item', /./, 'up', 10);
        assert.deepEqual(await listed('list item'), start);
      });

      test('a right click opens a menu, Esc closes it, and the wheel still works after it', async () => {
        await hands.open('Files');
        await hands.click('list item', 'Budget', 'right');
        assert.deepEqual(await listed('menu item'), ['Open', 'Rename', 'Delete']);
        await hands.press('esc');
        assert.deepEqual(await listed('menu item'), []);
        await hands.open('Shop');
        await hands.scroll('button', 'Add Candle', 'down', 5);
        assert.ok(!(await listed('button')).includes('Add Basket'));
      });
    });
  }

  test('only the window for people wants to be on the screen, and that once', async () => {
    // Both have been open by now.
    const [at, ...more] = await desk.shownAt();
    assert.deepEqual(more, []);
    assert.equal(at!.y + at!.height, 728, 'low, so that the bar has room above it, and there from the beginning');
    assert.ok(Math.abs(at!.x + at!.width / 2 - 512) <= 1, 'in the middle');
  });

  // ───────────── the body ─────────────

  test('no picture is older than the last step', async () => {
    await desk.reset({ open: ['settings'] });
    const at = middle(await hands.find('check box', 'Bluetooth'));
    const click = () => desk.act({ do: 'click', at, button: 'left', count: 1, mods: [] });
    const references = [];
    for (let i = 0; i < 2; i++) {
      await click();
      await sleep(300);
      references.push(await desk.glance());
    }
    assert.ok(countCells(compare(references[0]!, references[1]!)) >= 2, 'on and off look different');
    for (let i = 0; i < 16; i++) {
      await click();
      const print = i % 4 < 2 ? await desk.glance() : (await desk.look()).print;
      assert.equal(countCells(compare(references[i % 2]!, print)), 0, `click ${i + 1}`);
    }
  });

  test('a picture that fails is taken again', async () => {
    await desk.failToDraw(3);
    assert.equal((await desk.look()).picture.width, 1280);
  });

  test('nothing moves on a desk that is left alone', async () => {
    await hands.open('Notes');
    const start = await desk.glance();
    for (let i = 0; i < 6; i++) {
      await sleep(150);
      assert.equal(countCells(compare(start, await desk.glance())), 0, 'not even the caret blinks');
    }
  });

  test('chords and keys do what they do everywhere', async () => {
    await hands.open('Notes');
    await hands.type('milk');
    await hands.press('ctrl', 'a');
    await hands.press('ctrl', 'c');
    await hands.press('end');
    await hands.press('ctrl', 'v');
    assert.equal((await note())?.text, 'milkmilk');
    await hands.press('shift', 'home');
    await hands.press('ctrl', 'x');
    assert.equal((await note())?.text, '');
    await hands.press('shift', 'insert');
    await hands.press('backspace');
    assert.equal((await note())?.text, 'milkmil');

    await hands.press('ctrl', 's');
    assert.equal((await desk.front()).title, 'Save the note – Notes');
    await hands.press('tab');
    await hands.press('tab');
    assert.equal((await desk.front()).focus?.name, 'Cancel');
    await hands.press('tab');
    assert.equal((await desk.front()).focus?.name, 'Name', 'Tab goes round within the question');
    await hands.press('shift', 'tab');
    assert.equal((await desk.front()).focus?.name, 'Cancel');
    await hands.press('esc');
    assert.equal((await desk.front()).focus?.name, 'Note text');
  });

  test('apps open by name, also when they are open already', async () => {
    await hands.open('mail');
    await hands.open('FILES');
    assert.equal((await desk.front()).app, 'files');
    await hands.open('Mail');
    assert.deepEqual([(await desk.front()).app, (await desk.state()).open], ['mail', ['files', 'mail']]);
    await assert.rejects(hands.open('Excel'), { code: 'not-found', message: /Excel.*Notes, Mail, Files, Settings, Shop, Calculator/ });
  });

  test('an unknown key is refused before any other key goes down', async () => {
    await desk.page('window.keysDown = 0; addEventListener("keydown", () => { window.keysDown++; }); true');
    await assert.rejects(hands.press('ctrl', 'hangul'), { code: 'unsupported' });
    await hands.press('a');
    assert.equal(await desk.page('window.keysDown'), 1);
  });

  test('letGo ends typing at once', async () => {
    await hands.open('Notes');
    const typing = assert.rejects(hands.type('word '.repeat(2000)), { code: 'paused' });
    await sleep(80);
    await desk.letGo();
    await typing;
    // What was on its way has arrived with the next picture.
    await desk.look();
    const { length } = (await note())!.text;
    assert.ok(length > 0 && length < 10_000, `${length} letters were typed`);
    await sleep(100);
    assert.equal((await note())!.text.length, length, 'nothing more arrives');
    await hands.type('X');
    assert.equal((await note())!.text.length, length + 1, 'and the next step works again');
  });

  test('letGo in the middle of a drag lets go of the button', async () => {
    await hands.open('Calculator');
    const close = await hands.find('button', 'Close Calculator');
    const from = { x: close.box.x - 0.05, y: middle(close).y };
    const dragging = assert.rejects(desk.act({ do: 'drag', from, to: { x: 0.1, y: 0.1 } }), { code: 'paused' });
    await sleep(60);
    await desk.letGo();
    await dragging;
    const { box } = await hands.find('button', 'Close Calculator');
    await desk.act({ do: 'move', at: { x: 0.8, y: 0.5 } });
    assert.deepEqual((await hands.find('button', 'Close Calculator')).box, box, 'the window no longer follows the pointer');
  });

  test('a password is known to nobody', async () => {
    await hands.open('Settings');
    await hands.click('edit', 'Password');
    await hands.type('open sesame');
    const [scene, front, state] = [await desk.read(1000, true), await desk.front(), await desk.state()];
    const field = scene.elements.find(({ name }) => name === 'Password')!;
    assert.deepEqual([field.secret, field.focused, front.focus?.secret, state.passwordLength], [true, true, true, 11]);
    assert.ok(!JSON.stringify([scene, front, state]).includes('sesame'));
    // Copying it would give it away too.
    await hands.press('ctrl', 'a');
    await hands.press('ctrl', 'c');
    await hands.open('Notes');
    await hands.press('ctrl', 'v');
    assert.equal((await note())?.text, '');
  });

  // ───────────── what the desk says about itself ─────────────

  /** Roles as the browser's own accessibility tree calls them. */
  const BROWSER_ROLES: Record<string, string[]> = {
    button: ['button'], edit: ['textbox', 'searchbox'], 'check box': ['switch', 'checkbox'], slider: ['slider'],
    'combo box': ['combobox'], 'list item': ['option'], 'tree item': ['treeitem'], tab: ['tab'], 'menu item': ['menuitem'],
  };

  for (const language of ['en', 'ko'] as Language[]) {
    test(`the browser finds the same things under the same names (${language})`, async () => {
      const other = desks.desk(language);
      const by = new Hands(other);
      const { apps, ...words } = WORDS[language];
      const scenes: Array<() => Promise<void>> = [
        ...Object.values(apps).map((app) => () => by.open(app)),
        async () => { await by.open(apps.notes); await by.type('x'); await by.press('ctrl', 's'); },
        async () => { await by.open(apps.files); await by.click('list item', /./, 'right'); },
        async () => { await by.open(apps.settings); await by.click('combo box', words.timeZone); },
        async () => { await by.open(apps.mail); await by.click('button', words.newMail); },
      ];
      for (const scene of scenes) {
        await other.reset();
        await scene();
        const { elements } = await other.read(2000);
        const { nodes } = await other.command<{ nodes: Array<{ role?: { value: string }; name?: { value: string } }> }>('Accessibility.getFullAXTree');
        for (const { role, name, more } of elements) {
          if (more) continue;
          assert.ok(name !== '', `a ${role} has no name`);
          assert.ok(nodes.some((node) => BROWSER_ROLES[role]!.includes(node.role?.value ?? '') && node.name?.value.replace(/\s+/g, ' ').trim() === name),
            `the browser knows no ${role} called "${name}"`);
        }
      }
    });
  }

  test('only what lies on top is listed, and a press on its middle reaches it', async () => {
    await hands.open('Mail');
    await hands.click('list item', /Lunch/);
    assert.ok((await listed('button')).includes('Reply'));
    await hands.open('Shop');
    await hands.open('Calculator');
    const { elements } = await desk.read(2000);
    assert.ok(!names(elements, 'button').includes('Reply'), 'covered by the shop');
    assert.ok(names(elements, 'button').includes('Buy'), 'the shop looks out beside the calculator');
    for (const element of elements) {
      if (element.more) continue;
      const there = await desk.under(middle(element));
      assert.deepEqual([there?.role, there?.name], [element.role, element.name]);
    }
  });

  test('a list says where it goes on, and an entry whether it is chosen', async () => {
    await hands.open('Mail');
    const list = async () => (await desk.read(1000)).elements.find(({ role }) => role === 'list');
    const chosen = async (role: string) => (await desk.read(1000)).elements.filter((element) => element.role === role && element.selected).map(({ name }) => name);
    assert.deepEqual([(await list())?.name, (await list())?.more], ['Mails', 'down']);
    await desk.act({ do: 'scroll', at: middle((await list())!), direction: 'down', notches: 50 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal((await list())?.more, 'up');

    assert.deepEqual(await chosen('tab'), ['Inbox']);
    assert.deepEqual(await chosen('list item'), []);
    await hands.click('list item', /./);
    const [first, ...others] = await chosen('list item');
    assert.ok(first && others.length === 0);
  });

  test('the words between the buttons are listed for those who cannot see', async () => {
    await hands.open('Mail');
    await hands.click('list item', /chairs/);
    assert.deepEqual(names((await desk.read(1000)).elements, 'text'), []);
    const texts = names((await desk.read(1000, true)).elements, 'text');
    assert.equal(texts.filter((text) => /The driver comes on Friday/.test(text)).length, 1);
    assert.ok(!texts.includes('Reply'), 'the name of a button is not told twice');
  });

  test('the menu of Notes takes its time', async () => {
    await hands.open('Notes');
    await hands.click('button', 'File');
    assert.deepEqual(await listed('menu item'), []);
    await sleep(500);
    assert.deepEqual(await listed('menu item'), ['New note', 'Save', 'Save as…']);
  });

  test('and is waited for, although its button lights up at once and the one before goes dark', async () => {
    await hands.open('Notes');
    const [save, file] = [await hands.find('button', 'Save'), await hands.find('button', 'File')];
    await desk.act({ do: 'move', at: middle(save) });
    await sleep(200);
    const before = { print: await desk.glance(), scene: await desk.front() };
    const click: Deed = { do: 'click', at: middle(file), button: 'left', count: 1, mods: [] };
    await desk.act(click);
    const { level } = await prove(click, file, { body: desk, clock, signal: new AbortController().signal, before, restless: null, left: save.box });
    assert.deepEqual([level, await listed('menu item')], ['reacted', ['New note', 'Save', 'Save as…']]);
  });

  // ───────────── the apps ─────────────

  test('words that were not saved are not lost without a question', async () => {
    await hands.open('Notes');
    await hands.type('something');
    await hands.press('ctrl', 'w');
    assert.equal((await desk.front()).title, 'Save the changes to "Untitled"? – Notes');
    await hands.press('esc');
    assert.equal((await note())?.text, 'something');
    await hands.press('ctrl', 'w');
    await hands.click('button', 'Do not save');
    assert.deepEqual((await desk.state()).open, []);
    assert.equal((await desk.state()).files.length, 12);
  });

  test('Enter on a note opens it, and leaves its words alone', async () => {
    await hands.open('Notes');
    await hands.click('list item', 'Books to read');
    await hands.press('enter');
    const [file, now] = [await fileNamed('Books to read'), await note()];
    assert.deepEqual([now?.file, now?.text, now?.saved], [file!.id, file!.text, true]);
    assert.equal((await desk.front()).focus?.role, 'edit');
  });

  test('a note needs a name that is free', async () => {
    await hands.open('Notes');
    await hands.type('text');
    await hands.click('button', 'Save');
    await hands.press('enter');
    await hands.type('budget');
    await hands.press('enter');
    assert.equal((await desk.front()).title, 'Save the note – Notes', 'neither no name nor a taken one will do');
    await hands.type('Mine');
    await hands.press('enter');
    assert.equal((await desk.front()).title, 'Mine – Notes');
    assert.equal((await fileNamed('Mine'))?.text, 'text');
    // Files shows the same file, and opens it again.
    await hands.press('ctrl', 'w');
    await hands.open('Files');
    await hands.click('list item', 'Mine', 'left', 2);
    assert.equal((await desk.front()).title, 'Mine – Notes');
  });

  test('a mail goes to an address or to somebody known, with its files', async () => {
    await hands.open('Mail');
    await hands.press('ctrl', 'n');
    await hands.type('Bob');
    await hands.press('ctrl', 'enter');
    assert.deepEqual((await desk.state()).sent, []);
    await hands.press('ctrl', 'a');
    await hands.type('mina park\tHello\tSee you.');
    await hands.click('combo box', 'Attach a file');
    await hands.click('list item', 'Trip plan');
    await hands.type(' Bye.');
    await hands.click('button', 'Send');
    assert.deepEqual((await desk.state()).sent, [{ to: 'mina.park@harbor.example', subject: 'Hello', text: 'See you. Bye.', files: ['trip'] }]);
  });

  test('a file can be put back from the trash, and Esc ends a drag', async () => {
    await hands.open('Files');
    await hands.click('list item', 'Budget');
    await hands.press('delete');
    assert.equal((await fileNamed('Budget'))?.folder, 'trash');
    await hands.click('tree item', 'Trash');
    await hands.drag(['list item', 'Budget'], ['tree item', 'Documents']);
    assert.equal((await fileNamed('Budget'))?.folder, 'documents');

    await hands.click('tree item', 'Documents');
    const [from, to] = [middle(await hands.find('list item', 'Budget')), middle(await hands.find('tree item', 'Trash'))];
    const mouse = (type: string, at: { x: number; y: number }) =>
      desk.command('Input.dispatchMouseEvent', { type, x: at.x * 1280, y: at.y * 720, button: 'left', buttons: 1, clickCount: 1 });
    await mouse('mousePressed', from);
    await mouse('mouseMoved', to);
    await hands.press('esc');
    await mouse('mouseReleased', to);
    assert.equal((await fileNamed('Budget'))?.folder, 'documents');
  });

  test('a file that is dragged to where it is already stays there, and is chosen', async () => {
    await hands.open('Files');
    await hands.click('tree item', 'Downloads');
    await hands.drag(['list item', 'Sailing boat'], ['tree item', 'Downloads']);
    assert.equal((await fileNamed('Sailing boat'))?.folder, 'downloads');
    await hands.press('ctrl', 'x');
    await hands.click('tree item', 'Pictures');
    await hands.press('ctrl', 'v');
    assert.equal((await fileNamed('Sailing boat'))?.folder, 'pictures');
  });

  test('a file is moved with ctrl+x and ctrl+v as well, once, and never into the trash', async () => {
    await hands.open('Files');
    await hands.click('tree item', 'Downloads');
    await hands.click('list item', 'Sailing boat');
    const before = await desk.glance();
    await hands.press('ctrl', 'x');
    await sleep(100);
    assert.ok(countCells(compare(before, await desk.glance())) > 0, 'one sees that it is taken');
    const places = [];
    for (const folder of ['Trash', 'Pictures', 'Documents']) {
      await hands.click('tree item', folder);
      await hands.press('ctrl', 'v');
      places.push((await fileNamed('Sailing boat'))?.folder);
    }
    assert.deepEqual(places, ['downloads', 'pictures', 'pictures']);
  });

  test('an open list says that it goes on, and finds a city by its letters', async () => {
    for (const [language, city] of [['en', 'Reykjavik'], ['ko', '레이캬비크']] as const) {
      const [there, name] = [desks.desk(language), WORDS[language].timeZone];
      const own = new Hands(there);
      await there.reset({ open: ['settings'] });
      await own.click('combo box', name);
      const { elements } = await there.read(1000);
      assert.deepEqual(elements.filter(({ role }) => role === 'list').map((list) => [list.name, list.more]), [[name, 'both']], language);
      const box = async () => (await there.read(1000)).elements.find((element) => element.role === 'combo box' && element.name === name);
      assert.equal((await box())?.open, true, language);
      await own.type(city);
      assert.equal((await there.front()).focus?.name, city, language);
      await own.press('enter');
      assert.equal((await there.state()).settings.timeZone, 'Atlantic/Reykjavik', language);
      const { focus } = await there.front();
      assert.deepEqual([focus?.role, focus?.value, (await box())?.open], ['combo box', city, undefined], language);
    }
  });

  test('the calculator counts like one that fits in a pocket', async () => {
    await hands.open('Calculator');
    const work = async (keys: string): Promise<string | null> => {
      await hands.press('esc');
      await hands.type(keys);
      return (await desk.state()).calculator;
    };
    assert.equal(await work('2+3*4='), '20', 'from left to right');
    assert.equal(await work('0.1+0.2='), '0.3');
    assert.equal(await work('8+-3='), '5', 'the last sign counts');
    assert.equal(await work('5/0='), 'No result');
    assert.equal(await work('1.2.3'), '1.23');
    await hands.press('backspace');
    assert.equal((await desk.state()).calculator, '1.2');
    await hands.click('button', 'Clear');
    for (const key of ['9', '÷', '4', '=']) await hands.click('button', key);
    assert.equal((await desk.state()).calculator, '2.25');
  });

  test('the cart adds up to the cent, and buying empties it', async () => {
    await hands.open('Shop');
    await hands.click('button', 'Add Batteries, 8');
    await hands.click('edit', 'Search the shop');
    await hands.type('sci');
    await hands.click('button', 'Add Scissors');
    await hands.click('button', 'One more Scissors');
    await hands.click('button', 'One less Batteries, 8');
    await hands.click('button', 'Buy');
    const { cart, orders } = await desk.state();
    assert.deepEqual([cart, orders], [[], [{ lines: [{ goods: 'scissors', count: 2 }], total: 16.6 }]]);
    assert.equal((await hands.find('button', 'Buy')).enabled, false, 'nothing to buy');
  });

  test('a network asks for its password, and the clock follows the time zone', async () => {
    await hands.open('Settings');
    await hands.click('edit', 'Password');
    await hands.type('short');
    await hands.click('button', 'Connect');
    assert.equal((await desk.state()).settings.network, 'Home');
    await hands.type(' but long enough');
    await hands.press('enter');
    const { settings, passwordLength } = await desk.state();
    assert.deepEqual([settings.network, passwordLength], ['Harbor 5G', 0]);
    const clock = async () => names((await desk.read(1000, true)).elements, 'text').filter((text) => /^\d\d:\d\d$/.test(text));
    assert.deepEqual(await clock(), ['10:24']);
    await hands.click('combo box', 'Time zone');
    await hands.click('list item', 'Istanbul');
    assert.deepEqual(await clock(), ['12:24']);
  });

  test('reset puts everything back', async () => {
    const start = await desk.state();
    await hands.open('Files');
    await hands.click('list item', 'Budget');
    await hands.press('delete');
    await hands.open('Settings');
    await hands.click('check box', 'Wi-Fi');
    await hands.click('combo box', 'Time zone');
    assert.notDeepEqual(await desk.state(), start);
    await desk.reset();
    assert.deepEqual(await desk.state(), start);
    assert.deepEqual(await listed('list item'), [], 'the open list is gone too');
    await desk.reset({ open: ['mail', 'notes'] });
    assert.deepEqual((await desk.state()).open, ['mail', 'notes']);
  });

  test('the page can neither load anything nor run foreign script', async () => {
    const refused = await desk.page<string[]>(`new Promise((resolve) => {
      const refused = [];
      addEventListener('securitypolicyviolation', ({ effectiveDirective }) => { refused.push(effectiveDirective); if (refused.length === 3) resolve(refused.sort()); });
      fetch('http://127.0.0.1:9/').catch(() => {});
      const [image, script] = [new Image(), document.createElement('script')];
      image.src = 'http://127.0.0.1:9/a.png';
      script.textContent = 'window.wasRun = true';
      document.body.append(script);
      script.remove();
      setTimeout(() => resolve(refused), 2000);
    })`);
    assert.deepEqual(refused, ['connect-src', 'img-src', 'script-src-elem']);
    assert.equal(await desk.page('window.wasRun === undefined'), true);
  });

  test('a page that ends while it loads is loaded again, and later its window goes with it', async () => {
    const other = desks.desk('ko', true);
    await other.crash('loading');
    assert.equal((await other.front()).app, (await desk.front()).app);
    await other.crash('now');
    for (const call of [() => other.look(), () => other.front()]) await assert.rejects(call(), { code: 'blocked' });
  });

  test('a closed desk says so and lets nobody wait', async () => {
    const other = desks.desk('ko');
    await other.look();
    await other.close();
    for (const call of [() => other.look(), () => other.glance(), () => other.front(), () => other.act({ do: 'press', keys: ['a'] })]) {
      await assert.rejects(call(), { code: 'blocked' });
    }
  });
});
