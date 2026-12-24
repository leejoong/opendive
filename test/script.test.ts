import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { chord, keyName } from '../src/core/keys.ts';
import { isChatter, ScriptReader, type Line, type ReaderOptions } from '../src/core/script.ts';
import type { Step } from '../src/core/types.ts';

const OPTIONS: ReaderOptions = { measure: 'pixels', width: 1000, height: 500 };

function read(text: string, options = OPTIONS): Line[] {
  const reader = new ScriptReader(options);
  return [...reader.push(text), ...reader.end()];
}

function steps(text: string, options = OPTIONS): Step[] {
  return read(text, options).map((line) => {
    assert.ok('step' in line, `not understood: ${JSON.stringify(line)}`);
    return line.step;
  });
}

function problem(text: string): Extract<Line, { problem: string }> {
  const [line, ...more] = read(text);
  assert.equal(more.length, 0);
  assert.ok(line && 'problem' in line, `was understood: ${JSON.stringify(line)}`);
  return line;
}

const click = (over: Partial<Extract<Step, { do: 'click' }>>): Step =>
  ({ do: 'click', at: { by: 'element', id: 4 }, button: 'left', count: 1, mods: [], label: '', careful: false, ...over });

describe('every step of the script', () => {
  const cases: Array<[string, Step[]]> = [
    ['say Opening the file menu', [{ do: 'say', text: 'Opening the file menu' }]],
    ['click #4 "File"', [click({ label: 'File' })]],
    ['click 500,250 "Save as"', [click({ at: { by: 'spot', spot: { x: 0.5, y: 0.5 } }, label: 'Save as' })]],
    ['double #4', [click({ count: 2 })]],
    ['triple #4', [click({ count: 3 })]],
    ['right #4', [click({ button: 'right' })]],
    ['ctrl+click #4', [click({ mods: ['ctrl'] })]],
    ['ctrl+shift+click #4 "b.txt"', [click({ mods: ['ctrl', 'shift'], label: 'b.txt' })]],
    ['click #4 "Send" !', [click({ label: 'Send', careful: true })]],
    ['move #4', [{ do: 'move', at: { by: 'element', id: 4 }, label: '', careful: false }]],
    ['drag #4 -> 500,250 "photo"', [{
      do: 'drag', from: { by: 'element', id: 4 }, to: { by: 'spot', spot: { x: 0.5, y: 0.5 } }, label: 'photo', careful: false,
    }]],
    ['scroll #4 down 5', [{ do: 'scroll', at: { by: 'element', id: 4 }, direction: 'down', notches: 5, careful: false }]],
    ['scroll up', [{ do: 'scroll', at: null, direction: 'up', notches: 3, careful: false }]],
    ['type "a\\nb \\"c\\" 가"', [{ do: 'type', text: 'a\nb "c" 가', careful: false }]],
    ['press ctrl+s', [{ do: 'press', keys: ['ctrl', 's'], careful: false }]],
    ['press Tab x2', [{ do: 'press', keys: ['tab'], careful: false, isCounted: true }, { do: 'press', keys: ['tab'], careful: false, isCounted: true }]],
    ['open "Notepad"', [{ do: 'open', what: 'Notepad', careful: false }]],
    ['wait 700', [{ do: 'wait', ms: 700 }]],
    ['look', [{ do: 'look' }]],
    ['point #4 "this one"', [{ do: 'point', at: { by: 'element', id: 4 }, text: 'this one' }]],
    ['note "total 48,200"', [{ do: 'note', text: 'total 48,200' }]],
    ['ask "Which folder?"', [{ do: 'ask', question: 'Which folder?' }]],
    ['done "Saved"', [{ do: 'done', text: 'Saved' }]],
    ['stuck "It wants a password"', [{ do: 'stuck', text: 'It wants a password' }]],
  ];
  for (const [line, expected] of cases) test(line, () => assert.deepEqual(steps(line), expected));
});

test('a step is there as soon as its line is over, however the text is cut', () => {
  const text = 'click #4 "File"\r\ntype "안녕 \\"하세요\\""\npress enter';
  for (const size of [1, 2, 3, 7, 100]) {
    const reader = new ScriptReader(OPTIONS);
    const found: Array<{ step: string; after: number }> = [];
    for (let at = 0; at < text.length; at += size) {
      for (const line of reader.push(text.slice(at, at + size))) {
        assert.ok('step' in line);
        found.push({ step: line.step.do, after: at + size });
      }
    }
    assert.deepEqual(found.map(({ step }) => step), ['click', 'type']);
    assert.ok(found[0]!.after < text.indexOf('\n') + 1 + size);
    assert.deepEqual(reader.end(), [{ step: { do: 'press', keys: ['enter'], careful: false } }]);
  }
});

describe('small sloppiness is forgiven', () => {
  const same: Array<[string, string]> = [
    ['```\nclick #4 "File"\n```', 'click #4 "File"'],
    ['```text\nclick #4 "File"\n```', 'click #4 "File"'],
    ['1. click #4 "File"', 'click #4 "File"'],
    ['- click #4 "File"', 'click #4 "File"'],
    ['`click #4 "File"`', 'click #4 "File"'],
    ['Click: # 4 "File"', 'click #4 "File"'],
    ['click "File" #4', 'click #4 "File"'],
    ['click (500, 250)', 'click 500,250'],
    ['click [500, 250]', 'click 500,250'],
    ['click 0.5,0.5', 'click 500,250'],
    ['drag from #4 to #5', 'drag #4 -> #5'],
    ['drag #4 onto #5', 'drag #4 -> #5'],
    ['move #4 "photo" -> #5 "Album"', 'drag #4 -> #5 "photo to Album"'],
    ['move #4 to #5', 'drag #4 -> #5'],
    ['move "photo -> 2" to "Album"', 'drag "photo -> 2" -> "Album"'],
    ['move(#4, #5)', 'drag #4 -> #5'],
    ['move #4, "photo"', 'move #4 "photo"'],
    ['move 500, 250', 'move 500,250'],
    ['move to #4 "from 1 -> 2"', 'move #4 "from 1 -> 2"'],
    ['drag #4 "photo" 100,20 to #5 "album" 600,40', 'drag #4 -> #5 "photo to album"'],
    ['drag #4 "photo" -> 500,250', 'drag #4 -> 500,250 "photo"'],
    ['right click #4 "File"', 'right #4 "File"'],
    ['Right-click #4', 'right #4'],
    ['right_click(#4, "File")', 'right #4 "File"'],
    ['double click #4', 'double #4'],
    ['left click #4', 'click #4'],
    ['ctrl+left click #4', 'ctrl+click #4'],
    ['click on #4 "File"', 'click #4 "File"'],
    ['click at 500, 250', 'click 500,250'],
    ['press #4 "File"', 'click #4 "File"'],
    ['click #4 "File" 512,300', 'click #4 "File"'],
    ['click #4 "File" (the one in "More")', 'click #4 "File"'],
    ['click #4 "Open "a.txt" now"', 'click #4 "Open \\"a.txt"'],
    ['drag 10,10 500,250', 'drag 10,10 -> 500,250'],
    ['scroll down 5 at #4', 'scroll #4 down 5'],
    ['scroll down 300', 'scroll down 3'],
    ['type "no closing quote', 'type "no closing quote"'],
    ['type "two\nlines"', 'type "two\\nlines"'],
    ['press Control+S', 'press ctrl+s'],
    ['press ctrl-s', 'press ctrl+s'],
    ['press "enter"', 'press enter'],
    ['press Page Down', 'press pagedown'],
    ['wait 2', 'wait 2000'],
    ['wait 1.5s', 'wait 1500'],
    ['Done.', 'done'],
    ['click(500, 250)', 'click 500,250'],
    ['click(500, 250, "Save (all)")', 'click 500,250 "Save (all)"'],
    ['click(#4, "Send")!', 'click #4 "Send" !'],
    ['drag(#4, #5)', 'drag #4 -> #5'],
    ['scroll(#4, "down", 5)', 'scroll #4 down 5'],
    ['type("a (b) c")', 'type "a (b) c"'],
    ['press("ctrl+s")', 'press ctrl+s'],
    ['look()', 'look'],
    ['done("Saved")', 'done "Saved"'],
  ];
  for (const [sloppy, clean] of same) test(JSON.stringify(sloppy), () => assert.deepEqual(steps(sloppy), steps(clean)));
});

test('marks that a model or a server leaves around the answer are no part of it', () => {
  assert.deepEqual(steps('<answer>click #4 "File"\nlook</answer>'), [click({ label: 'File' }), { do: 'look' }]);
  assert.deepEqual(steps('<|START_TEXT|>look\ndone "Saved"<|im_end|>'), [{ do: 'look' }, { do: 'done', text: 'Saved' }]);
  assert.deepEqual(steps('<|open|>response<|sep|>look\ndone "Saved"<|close|>response<|sep|><|end_of_msg|>'), [{ do: 'look' }, { do: 'done', text: 'Saved' }]);
  assert.deepEqual(steps('<|im_start|>\ntype "a"</s>\n<turn|>'), [{ do: 'type', text: 'a', careful: false }]);
  // But they can be what somebody wants to have typed.
  assert.deepEqual(steps('type "<s>old</s>"\nlook'), [{ do: 'type', text: '<s>old</s>', careful: false }, { do: 'look' }]);
  assert.deepEqual(steps('type "<s>old</s>\n<answer>42</answer>\nend"'), [{ do: 'type', text: '<s>old</s>\n<answer>42</answer>\nend', careful: false }]);
  assert.deepEqual(steps('type "Answer like this:\n<answer>42</answer>"\n'), [{ do: 'type', text: 'Answer like this:\n<answer>42</answer>', careful: false }]);
});

test('chatter is neither a step nor an attempt at one', () => {
  for (const line of ['I will open the file menu first.', 'Sure!', 'The user wants to save']) assert.equal(isChatter(line), true, line);
  for (const line of ['click #4 "File"', 'click the button', '```', '', '1. look', 'type "a', 'say Opening the menu', '{"action": "click"}', '<tool_call>', 'Action: click #4']) {
    assert.equal(isChatter(line), false, line);
  }
});

test('what was written since the last whole line can be asked for', () => {
  const reader = new ScriptReader(OPTIONS);
  reader.push('look\ncli');
  assert.equal(reader.unfinished, 'cli');
  reader.push('ck #4\n');
  assert.equal(reader.unfinished, '');
  reader.push('type "Dear Ms Kim,\nthank you');
  assert.equal(reader.unfinished, 'type "Dear Ms Kim,\nthank you');
});

test('a name can stand for the thing itself', () => {
  const named = (name: string) => ({ by: 'name', name }) as const;
  assert.deepEqual(steps('click "Save"'), [click({ at: named('Save'), label: 'Save' })]);
  assert.deepEqual(steps('double "report (2).txt" !'), [click({ at: named('report (2).txt'), label: 'report (2).txt', count: 2, careful: true })]);
  assert.deepEqual(steps('drag "photo" -> "Album"'), [{ do: 'drag', from: named('photo'), to: named('Album'), label: 'photo to Album', careful: false }]);
  assert.deepEqual(steps('scroll #6 "Left pane" down 5'), steps('scroll #6 down 5'));
  assert.deepEqual(steps('scroll "Mails" down 5'), [{ do: 'scroll', at: named('Mails'), direction: 'down', notches: 5, careful: false }]);
  assert.deepEqual(steps('point "Help"'), [{ do: 'point', at: named('Help'), text: 'Help' }]);
});

describe('what stays unclear is reported, not guessed', () => {
  test('a drag with more places than two', () => {
    assert.match(problem('drag #1 "Volume" 574,199 left until #2 "100" changes to "30"').problem, /which two places/);
  });
  test('a step without a place', () => {
    assert.match(problem('click the blue button').problem, /needs a place/);
    assert.equal(problem('click the blue button').known, true);
  });
  test('a spot outside the picture', () => assert.match(problem('click 1400,200').problem, /outside the picture/));
  test('text to type without quotes', () => assert.match(problem('type the message').problem, /double quotes/));
  test('a key that does not exist', () => assert.match(problem('press the save button').problem, /is not a key/));
  test('chatter around the script is told apart from a broken step', () => {
    assert.equal(problem('Sure, here are the steps').known, false);
    assert.equal(problem("I'll open the menu first").known, false);
  });
  test('a forgotten quote never types the rest of the script', () => {
    const lines = read('type "Dear Jane\npress enter\ntype "Regards"\nclick #4');
    assert.ok('problem' in lines[0]!);
    assert.deepEqual(lines.slice(1).map((line) => 'step' in line && line.step.do), ['press', 'type', 'click']);
  });
  test('nor does one before a press on something by its name', () => {
    const lines = read('type "Dear Jane\nclick "Send" !\nlook');
    assert.deepEqual(lines.map((line) => 'step' in line && line.step.do), [false, 'click', 'look']);
    // But this is a letter about buttons.
    assert.deepEqual(steps('type "Dear Jane,\nclick "Send" and wait."'), [{ do: 'type', text: 'Dear Jane,\nclick "Send" and wait.', careful: false }]);
  });
  test('one number alone, which may be anything', () => assert.match(problem('click 4').problem, /needs a place/));
  test('a text cut off in the middle is not typed', () => {
    const [line] = read('type "Dear Jane,\nI hope this finds you');
    assert.ok(line && 'problem' in line);
  });
});

test('beside a label, a number in brackets is that of an element, and a bare one may be anything', () => {
  for (const line of ['click [4] "File"', 'click "File" [4]', 'click [4]: "File"', 'click "File" #4']) {
    assert.deepEqual(steps(line), [click({ label: 'File' })], line);
  }
  // Somebody wants to click "+" three times, and #3 may be "Empty the basket".
  for (const line of ['click "+" 3', 'click 3 "+"', 'click "+"']) assert.deepEqual(steps(line), [click({ at: { by: 'name', name: '+' }, label: '+' })], line);
  assert.deepEqual(steps('click 500 250 "File"'), [click({ at: { by: 'spot', spot: { x: 0.5, y: 0.5 } }, label: 'File' })]);
  assert.deepEqual(steps('click [500, 250]'), [click({ at: { by: 'spot', spot: { x: 0.5, y: 0.5 } } })]);
});

describe('what only the computer can know', () => {
  const kinds = (text: string): string[] => read(text).map((line) => ('step' in line ? line.step.do : 'over' in line ? 'over' : `? ${line.problem}`));

  test('what came of a step is not for the brain to write, and nothing behind it counts', () => {
    const [step, ...more] = read('click "File"  => reacted: now in front: "Files" (files).\nclick #7 "Trip plan"\ndone "Renamed."');
    assert.deepEqual([step, more], [{ step: click({ at: { by: 'name', name: 'File' }, label: 'File' }) }, [{ over: 'click "File"' }]]);
    const made: Record<string, string[]> = {
      type: ['type "Lisbon" => shown: the edit "City" holds "Lisbon"', 'type "Lisbon" => the edit "City" holds "Lisbon"', 'type "Wi-Fi" => the text field "Wi-Fi" is now focused'],
      press: ['press ctrl+s => "reacted: the screen changed"', 'press ctrl+s => **Nothing** happens'],
      look: ['look => reacted: the screen'],
      done: ['done "It is there" => shown: "Saved"'],
      note: ['note total 27 => shown: noted'],
      scroll: ['1. scroll down 5  => nothing: nothing moved', 'scroll down 5 => nothing: it was list "Goods"'],
      click: ['left click #4 => failed: 2 windows', 'ctrl+click #4 => shown', 'click(#4) => reacted: "Fil'],
      drag: ['drag #1 "a" => #2 "b"  => shown: moved', 'move #1 => #2 => reacted: the screen changed'],
    };
    for (const [kind, lines] of Object.entries(made)) {
      for (const line of lines) assert.deepEqual(kinds(`${line}\nclick #4`), [kind, 'over'], line);
    }
    assert.deepEqual(kinds('click #4 "File" => shown: it is open'), ['click', 'over'], 'also at the very end');
    assert.deepEqual(read('type "Lisbon" => shown: the edit "City" holds "Lisbon"')[0], { step: { do: 'type', text: 'Lisbon', careful: false } });
  });

  test('a remark on what a step is for is no result', () => {
    for (const line of ['type "30"  => slider changes to 30.', 'type "Lisbon" => writes the city into the edit "City"', 'press ctrl+s => saved', 'click "File" => "Files" opens', 'left click #4 => 2 new windows', 'wait 1000 => the page has loaded', 'drag #1 => #2 => moves it']) {
      const [first, ...more] = kinds(`${line}\nclick #4`);
      assert.deepEqual(more, ['click'], line);
      assert.deepEqual(read(line), read(line.slice(0, line.lastIndexOf('=>'))), `${line}: ${first}`);
    }
  });

  test('an arrow may stand in a text, and between two places', () => {
    assert.deepEqual(steps('say "a => b"'), [{ do: 'say', text: 'a => b' }]);
    assert.deepEqual(steps('type "const f = x => shown;"'), [{ do: 'type', text: 'const f = x => shown;', careful: false }]);
    for (const text of ['$x["a"] => y', 'print("a => b")', 'a" => "b']) assert.deepEqual(steps(`type "${text}"`), [{ do: 'type', text, careful: false }]);
    assert.deepEqual(steps('click #4 "a => b"'), [click({ label: 'a => b' })]);
    // Only straight quotes tell where the words end.
    for (const text of ['It is under Settings => Display.', '“x => x + 1”']) assert.deepEqual(kinds(`done ${text}`), ['done'], text);
    assert.deepEqual(kinds('done It is there => shown: "Saved"\nclick #4'), ['done', 'over']);
    assert.deepEqual(kinds('drag #1 "a" => #2 "b"\ndrag #1 => #2\nmove #3 "photo" => 200,300\nFiles => opens\nlook'), ['drag', 'drag', 'drag', '? there is no step called "Files"', 'look']);
  });

  test('nor does it write the next question', () => {
    for (const line of ['REQUEST', 'SO FAR', 'SCREEN', 'in front: "Files" (files)', 'keyboard focus: unknown', '#4 list item "Trip plan" 120,300', 'Next steps:', 'Is the request fulfilled by now? Then write done.']) {
      assert.deepEqual(kinds(`click #4\n${line}\nclick #5`), ['click', 'over'], line);
      assert.deepEqual(kinds(`say "On it."\n${line}\nclick #5`), ['say', 'click'], `${line}, before it has begun`);
    }
    assert.deepEqual(kinds('press ctrl+c\nIs the request fulfilled by now? Not yet.\nclick #5').filter((kind) => !kind.startsWith('?')), ['press', 'click'], 'that is an answer to it');
    assert.deepEqual(steps('type "SCREEN\nELEMENTS"'), [{ do: 'type', text: 'SCREEN\nELEMENTS', careful: false }]);
  });
});

test('places are counted the way the model counts', () => {
  const at = (line: string, measure: ReaderOptions['measure']) => {
    const [step] = steps(line, { ...OPTIONS, measure });
    return step!.do === 'click' && step.at.by === 'spot' ? step.at.spot : null;
  };
  assert.deepEqual(at('click 250,250', 'pixels'), { x: 0.25, y: 0.5 });
  assert.deepEqual(at('click 250,250', 'thousand'), { x: 0.25, y: 0.25 });
  assert.deepEqual(at('click 1000,1000', 'thousand'), { x: 0.9999, y: 0.9999 });
});

test('an exclamation mark inside the text is only a character', () => {
  assert.deepEqual(steps('type "Hello!"'), [{ do: 'type', text: 'Hello!', careful: false }]);
  assert.deepEqual(steps('type "Hello!" !'), [{ do: 'type', text: 'Hello!', careful: true }]);
  assert.deepEqual(steps('click #4 "Buy now!"'), [click({ label: 'Buy now!' })]);
  assert.deepEqual(steps('type "Hello!'), [{ do: 'type', text: 'Hello!', careful: false }]);
  for (const line of ['click "Buy" #4 !', 'click "Buy" #4!', 'click #4 "Buy" !']) assert.deepEqual(steps(line), [click({ label: 'Buy', careful: true })], line);
});

test('the mark is found in every form, also with a remark in front of it or behind it', () => {
  const careful = (text: string): boolean[] => read(text).flatMap((line) => ('step' in line ? ['careful' in line.step && line.step.careful === true] : []));
  for (const line of [
    'click #4 "Launch" ！', 'click #4 "Launch"！', 'click #4 "Launch" (!)', 'click #4 "Launch" [!]', 'click #4 "Launch" ! // starts it', 'click #4 ! "Launch"',
    'click #4 "Launch" => starts it !', 'click #4 => "Launched" !', 'click #4 "Launch" ! => shown: launched', 'press delete => deletes it !', 'press delete ! # deletes it', 'press delete ! (deletes it)', 'click ! #4',
    'type "bye" => sends it !', 'drag #1 "a" ! => #2 "b"', 'drag #1 "a" => #2 "b" => moves it !',
    'click("Launch", #4, !)', 'type("bye", !)', 'press("delete", !)', 'click #4 "Launch" **!**', 'click #4 "Launch" !.', 'click #4 "Launch" !!', 'open Yahoo!',
  ]) assert.deepEqual(careful(line), [true], line);
  assert.deepEqual(careful('click #4 => it starts!'), [true], 'better one question too many');
  for (const line of ['click #4 "Buy ! now"', 'click #4 "Launch" => shown: "Launched!"', 'type "a ! b"', 'type "a !', 'type "Il dit "Bonjour !" et part"', 'type "Bonjour !\nMerci !"', "type(content='Bonjour !')"]) {
    assert.deepEqual(careful(line), [false], line);
  }
  assert.deepEqual(careful('type "Dear Jane,\nplease wait." !'), [true]);
  for (const line of ['say "Look!" => shown !', 'look => nice !', 'wait 500 => there !']) assert.equal(read(line).some((one) => 'problem' in one), false, line);
});

test('Windows paths survive', () => {
  for (const path of ['C:\\new\\table.txt', 'D:\\temp\\reports\\update.docx', 'C:\\Users\\Kim\\notes\\', 'C:\\\\new\\\\table.txt']) {
    const [step] = steps(`open "${path}"`);
    assert.equal(step?.do === 'open' && step.what, path.replaceAll('\\\\', '\\'), path);
  }
  const typed = (text: string): unknown => { const [step] = steps(`type "${text}"`); return step?.do === 'type' && step.text; };
  assert.equal(typed('C:\\temp\\new.txt\\n'), 'C:\\temp\\new.txt\n', 'the Enter at its end is one');
  assert.equal(typed('C:\\temp\\new\\n'), 'C:\\temp\\new\n');
  assert.equal(typed('C:\\temp\\a.txt\\nD:\\news\\b.txt'), 'C:\\temp\\a.txt\nD:\\news\\b.txt');
  assert.equal(typed('Dear Kim,\\nC:\\\\temp\\\\a.txt'), 'Dear Kim,\nC:\\temp\\a.txt');
  assert.deepEqual(steps(String.raw`type "C:\\Users\\Kim\\notes.txt"`), [{ do: 'type', text: String.raw`C:\Users\Kim\notes.txt`, careful: false }]);
  assert.deepEqual(steps(String.raw`open "C:\Users\Kim"`), [{ do: 'open', what: String.raw`C:\Users\Kim`, careful: false }]);
});

test('key names', () => {
  assert.equal(keyName('Return'), 'enter');
  assert.equal(keyName('PageDown'), 'pagedown');
  assert.equal(keyName('F12'), 'f12');
  assert.equal(keyName('F25'), null);
  assert.deepEqual(chord('s + Ctrl'), ['ctrl', 's']);
  assert.deepEqual(chord('ctrl++'), ['ctrl', 'shift', '=']);
  assert.deepEqual(chord('ctrl+-'), ['ctrl', '-']);
  assert.deepEqual(chord('win'), ['win']);
  assert.equal(chord('a+b'), null);
  assert.equal(chord(''), null);
});
