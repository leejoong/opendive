import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ScriptReader, type Line } from '../src/core/script.ts';
import { stepLine } from '../src/core/prompt.ts';

const SIZE = { width: 1000, height: 500 };

/** The answer in our own script, letter by letter as it would arrive. Places are parts of 1000. */
function heard(answer: string): string[] {
  const reader = new ScriptReader({ measure: 'pixels', ...SIZE });
  const lines: Line[] = [...answer].flatMap((letter) => reader.push(letter));
  return [...lines, ...reader.end()].flatMap((line) => {
    if ('problem' in line) return line.known ? [`? ${line.problem}`] : [];
    if ('over' in line) return [];
    const { step } = line;
    const places = 'from' in step ? [step.from, step.to] : 'at' in step && step.at ? [step.at] : [];
    const at = places.map((place) => ` @${place.by === 'spot' ? `${Math.round(place.spot.x * SIZE.width)},${Math.round(place.spot.y * SIZE.height)}` : place.by === 'element' ? `#${place.id}` : `"${place.name}"`}`);
    return [stepLine(step).replace(/ at \d+% \d+%/g, '') + at.join('')];
  });
}

const computer = (args: object): string => `<tool_call>\n${JSON.stringify({ name: 'computer_use', arguments: args })}\n</tool_call>`;

test('calls that mix their way with ours', () => {
  assert.deepEqual(heard('right_click(#4, "File")'), ['right "File" @#4']);
  assert.deepEqual(heard('left_click(#4)\ndouble_click("File")'), ['click @#4', 'double "File" @"File"']);
});

describe('models that answer as they were trained', () => {
  const cases: Array<[string, string, string[]]> = [
    ['Qwen-VL and GUI-Owl', computer({ action: 'left_click', coordinate: [512, 300] }), ['click @512,300']],
    ['with a word on what comes', `Action: Click the "File" menu.\n${computer({ action: 'double_click', coordinate: [512, 300] })}`, ['double @512,300']],
    ['a key with others held', computer({ action: 'key', keys: ['ctrl', 'shift', 's'] }), ['press ctrl+shift+s']],
    ['keys one after the other', computer({ action: 'key', keys: ['Down', 'Down', 'Enter'] }), ['press down', 'press down', 'press enter']],
    ['a drag that only tells its end', `${computer({ action: 'mouse_move', coordinate: [100, 100] })}\n${computer({ action: 'left_click_drag', coordinate: [400, 200] })}`, ['move @100,100', 'drag @100,100 @400,200']],
    ['the wheel in pixels, minus is down', computer({ action: 'scroll', pixels: -500, coordinate: [512, 300] }), ['scroll down 5 @512,300']],
    ['the end of it', computer({ action: 'terminate', status: 'success' }), ['done ""']],
    ['the end in vain', computer({ action: 'terminate', status: 'failure' }), ['stuck ""']],
    ['Fara, all in one', computer({ action: 'type', coordinate: [512, 300], text: 'kim@example.com', press_enter: true }), ['click @512,300', 'type "kim@example.com"', 'press enter']],
    ['Fara, an address', computer({ action: 'visit_url', url: 'https://example.com' }), ['open "https://example.com"']],
    ['Holo', '{"thought": "The menu is closed.", "action": {"action": "click_element", "element": "File menu", "x": 20, "y": 10}}', ['click "File menu" @20,10']],
    ['Claude', '{"action": "scroll", "coordinate": [512, 300], "scroll_direction": "down", "scroll_amount": 3}', ['scroll down 3 @512,300']],
    ['Claude, a drag', '{"action": "left_click_drag", "start_coordinate": [1, 2], "coordinate": [300, 400]}', ['drag @1,2 @300,400']],
    ['OpenAI', '[{"type": "click", "x": 512, "y": 300, "button": "right"}, {"type": "keypress", "keys": ["CTRL", "S"]}]', ['right @512,300', 'press ctrl+s']],
    ['OpenAI, a path', '{"type": "drag", "path": [{"x": 1, "y": 2}, {"x": 50, "y": 60}, {"x": 300, "y": 400}]}', ['drag @1,2 @300,400']],
    ['over several lines', '```json\n{\n  "action": "type",\n  "text": "two words"\n}\n```', ['type "two words"']],
    ['with a real line break in a text', '{"action": "type", "text": "one\ntwo"}', ['type "one\\ntwo"']],
    ['without the last bracket', '<tool_call>\n{"name": "click", "arguments": {"x": 512, "y": 300}', ['click @512,300']],
    ['as Qwen 3.5 calls its tools', '<tool_call>\n<function=computer>\n<parameter=action>\nleft_click\n</parameter>\n<parameter=coordinate>\n[512, 300]\n</parameter>\n</function>\n</tool_call>', ['click @512,300']],
    ['with a number of our list', '{"action": "click", "element": 7}', ['click @#7']],
    ['with a text of more than one line', 'Action: type(content="one\ntwo")', ['type "one\\ntwo"']],
    ['Python with three quotes', "pyautogui.write('''It's one,\nor two''')\npyautogui.press('enter')", ['type "It\'s one,\\nor two"', 'press enter']],
    ['Gemini', '{"name": "drag_and_drop", "args": {"x": 1, "y": 2, "destination_x": 300, "destination_y": 400}}', ['drag @1,2 @300,400']],
    ['Gemini, a text', '{"name": "type_text_at", "args": {"x": 512, "y": 300, "text": "42", "press_enter": false, "clear_before_typing": true}}', ['click @512,300', 'press ctrl+a', 'type "42"']],
    ['our own steps as JSON', '{"action": "say", "text": "Saving it"}\n{"action": "click", "target": "#7", "label": "Save"}', ['say "Saving it"', 'click "Save" @#7']],
    ['our own steps as calls', 'say("Saving it")\nclick("Save", 512, 300)\npress("ctrl++")', ['say "Saving it"', 'click "Save" @512,300', 'press ctrl+shift+=']],
    ['our own line in a box', '{"thought": "…", "action": "click #7 \\"Save\\""}', ['click "Save" @#7']],

    ['UI-TARS', "Thought: The menu is closed. I click(it).\nAction: click(start_box='<|box_start|>(512,300)<|box_end|>')", ['click @512,300']],
    ['UI-TARS, a box', "Action: left_double(start_box='[500,290,520,310]')", ['double @510,300']],
    ['UI-TARS, points', "Action: drag(start_point='<point>1 2</point>', end_point='<point>300 400</point>')", ['drag @1,2 @300,400']],
    ['UI-TARS, keys', "Action: hotkey(key='ctrl c')\n\nhotkey(key='page_down')", ['press ctrl+c', 'press pagedown']],
    ['UI-TARS, a text', String.raw`Action: type(content='It\'s "here"\n')`, [String.raw`type "It's \"here\"\n"`]],
    ['UI-TARS, a text with an arrow', "Action: type(content='const ids = users.map(u => u.id);')", ['type "const ids = users.map(u => u.id);"']],
    ['UI-TARS, the wheel', "Action: scroll(point='<point>512 300</point>', direction='down')", ['scroll down 5 @512,300']],
    ['UI-TARS, the end', "Action: finished(content='All done')", ['done "All done"']],
    ['UI-TARS, at its wits’ end', 'Action: call_user()', ['stuck ""']],

    ['OpenCUA', '## Action:\nClick on the save button.\n\n## Code:\n```python\npyautogui.click(x=512, y=300)\n```', ['click @512,300']],
    ['OpenCUA, parts of the whole', 'pyautogui.rightClick(x=0.512, y=0.6)', ['right @512,300']],
    ['OpenCUA, a text', `pyautogui.write(message="It's (not) here, yet", interval=0.05)`, ['type "It\'s (not) here, yet"']],
    ['OpenCUA, keys', "pyautogui.hotkey(['ctrl', 'v'])\npyautogui.press('down', presses=2)", ['press ctrl+v', 'press down', 'press down']],
    ['OpenCUA, the wheel', 'pyautogui.scroll(-5)', ['scroll down 5']],
    ['OpenCUA, two on a line', 'pyautogui.moveTo(1, 2); pyautogui.dragTo(300, 400, button="left")', ['move @1,2', 'drag @1,2 @300,400']],
    ['OpenCUA, the end', "computer.terminate(status='success')", ['done ""']],
  ];
  for (const [who, answer, wanted] of cases) test(who, () => assert.deepEqual(heard(answer), wanted));

  test('our own script stays what it is', () => {
    const script = ['say {"action": "click"}', 'type "{\\"action\\": \\"click\\", \\"x\\": 1, \\"y\\": 2}"', 'type "pyautogui.click(1, 2)"', 'note "f(x=1)"', 'click 512,300 "print(x)"', 'press ctrl+s'];
    assert.deepEqual(heard(script.join('\n')), ['say {"action": "click"}', ...script.slice(1, 4), 'click "print(x)" @512,300', 'press ctrl+s'].map((line, i) => (i === 0 ? 'say "{\\"action\\": \\"click\\"}"' : line)));
  });

  test('a text in several lines may hold what looks like a call', () => {
    assert.deepEqual(heard('type "first\n{"action": "click", "x": 1, "y": 2}\nlast"'), ['type "first\\n{\\"action\\": \\"click\\", \\"x\\": 1, \\"y\\": 2}\\nlast"']);
  });

  test('a call that never ends does not swallow the script after it', () => {
    assert.deepEqual(heard('{\n  "thought": "I will\nclick #7 "Save"\npress enter\n'), ['click "Save" @#7', 'press enter']);
  });

  test('what is no act does nothing', () => {
    assert.deepEqual(heard('{"thought": "Hm."}\nprint("hello")\nimport pyautogui\nweb_search(query="cats")\n'), []);
  });

  test('a click without a place is reported, and not carried out somewhere', () => {
    for (const nowhere of ['pyautogui.click()', '{"action": "click", "coordinate": [-5, 300]}', 'click("Save")\nclick()']) {
      assert.equal(heard(nowhere).at(-1), '? that needs a place: an element like #4, or a spot like 512,300', nowhere);
    }
    // With a name it can be looked up in the list, and there it is found or not.
    assert.deepEqual(heard('click #4\nclick("Save")'), ['click @#4', 'click "Save" @"Save"']);
  });
});
