import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unescape, unescapePath } from '../src/core/escapes.ts';

const raw = String.raw;

test('what is written as it should be comes out as it was meant', () => {
  for (const text of [
    'Dear Kim,\nsee you at 8.\n', 'a\tb', '"Yes," she said', 'C:\\new\\table.txt', 'cd C:\\Users\\Kim\\notes\n', '\\\\server\\new\\table', '%TEMP%\\new\\readme.txt',
    'It\'s at C:\\temp\nPlease look', '안녕하세요\n반갑습니다', 'a/b\\c', '\\', 'Q:\nwho?',
  ]) assert.equal(unescape(JSON.stringify(text).slice(1, -1)), text);
  assert.equal(unescape(raw`caf\u00e9 \u0041`), 'café A');
});

test('a bare path stays whole, wherever it stands', () => {
  for (const [written, meant] of [
    [raw`C:\Users\Kim\report.txt`, 'C:\\Users\\Kim\\report.txt'],
    [raw`C:\My Documents\new plan\table 2.txt\n`, 'C:\\My Documents\\new plan\\table 2.txt\n'],
    [raw`cd C:\new\table\n`, 'cd C:\\new\\table\n'],
    [raw`the file is C:\Users\Kim\notes.txt`, 'the file is C:\\Users\\Kim\\notes.txt'],
    [raw`%APPDATA%\npm`, '%APPDATA%\\npm'],
    [raw`dir %TEMP%\new\n`, 'dir %TEMP%\\new\n'],
    [raw`dir \\server\new\n`, 'dir \\\\server\\new\n'],
    [raw`\\server\reports\table.xlsx`, '\\\\server\\reports\\table.xlsx'],
    [raw`cd \"C:\Program Files\nodejs\"\n`, 'cd "C:\\Program Files\\nodejs"\n'],
    [raw`\"C:\My Files\new\readme.txt\" /s\n`, '"C:\\My Files\\new\\readme.txt" /s\n'],
    [raw`cd C:\Program Files (x86)\new\n`, 'cd C:\\Program Files (x86)\\new\n'],
    [raw`copy C:\temp\a.txt D:\news\b.txt\n`, 'copy C:\\temp\\a.txt D:\\news\\b.txt\n'],
  ] as const) assert.equal(unescape(written), meant, written);
});

test('a new line behind or before a path is still one', () => {
  for (const [written, meant] of [
    [raw`C:\temp\a.txt\nD:\news\b.txt\nthird line`, 'C:\\temp\\a.txt\nD:\\news\\b.txt\nthird line'],
    [raw`It is in C:\Users\Kim\nPlease have a look`, 'It is in C:\\Users\\Kim\nPlease have a look'],
    [raw`Group C:\n1. Korea\n2. Mexico`, 'Group C:\n1. Korea\n2. Mexico'],
    [raw`Option D:\n- wait`, 'Option D:\n- wait'],
    [raw`C:\n1.txt`, 'C:\\n1.txt'],
    [raw`위치는 C:\temp\n확인해 주세요`, '위치는 C:\\temp\n확인해 주세요'],
    [raw`cd C:\new\n\ndir\n`, 'cd C:\\new\n\ndir\n'],
    [raw`Q:\nwho is it?\nA:\nnobody`, 'Q:\nwho is it?\nA:\nnobody'],
    [raw`Note:\nbuy milk\n`, 'Note:\nbuy milk\n'],
  ] as const) assert.equal(unescape(written), meant, written);
});

test('what is opened holds no keys', () => {
  for (const [written, meant] of [
    [raw`D:\reports\notes.pdf`, 'D:\\reports\\notes.pdf'], [raw`D:\\reports\\notes.pdf`, 'D:\\reports\\notes.pdf'],
    [raw`\\server\new\table`, '\\\\server\\new\\table'], [raw`\\\\server\\new`, '\\\\server\\new'],
    [raw`%APPDATA%\npm`, '%APPDATA%\\npm'], ['https://example.org/a?b=c', 'https://example.org/a?b=c'], [raw`https:\/\/example.org`, 'https://example.org'],
    [raw`\"Notepad\"`, '"Notepad"'],
  ] as const) assert.equal(unescapePath(written), meant, written);
});
