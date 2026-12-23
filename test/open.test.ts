import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDocument, opening } from '../src/core/open.ts';

const kinds = (list: string[], kind: string) => {
  for (const what of list) assert.equal(opening(what).kind, kind, what);
};

test('web addresses are opened as they are', () => {
  kinds(['https://example.com', 'http://example.com/a?b=c#d', 'HTTPS://Example.com/x', 'https://예시.한국/길'], 'address');
  assert.deepEqual(opening(' https://example.com/a b '), { kind: 'address', url: 'https://example.com/a%20b' });
});

test('a name is an app first, and an address when it looks like one', () => {
  assert.deepEqual(opening('메모장'), { kind: 'app', name: '메모장', address: null });
  assert.deepEqual(opening('Visual Studio Code'), { kind: 'app', name: 'Visual Studio Code', address: null });
  assert.deepEqual(opening('Paint.NET'), { kind: 'app', name: 'Paint.NET', address: 'https://Paint.NET' });
  assert.deepEqual(opening('news.example.co.kr/today'), { kind: 'app', name: 'news.example.co.kr/today', address: 'https://news.example.co.kr/today' });
  assert.deepEqual(opening('localhost.example:8080/x'), { kind: 'app', name: 'localhost.example:8080/x', address: 'https://localhost.example:8080/x' });
});

test('the name of a file is no web address, and .exe belongs to no name', () => {
  kinds(['report.docx', 'notes.md', '보고서.hwp', 'photo.JPG', 'setup.bat', 'clip.mov'], 'refused');
  const refused = opening('report.docx');
  assert.match(refused.kind === 'refused' ? refused.why : '', /name of a file/);
  // The same letters with a path behind them are an address.
  assert.equal(opening('example.md/start').kind, 'app');
  assert.deepEqual(opening('notepad.exe'), { kind: 'app', name: 'notepad', address: null });
});

test('paths on this computer are paths', () => {
  assert.deepEqual(opening('C:\\Users\\kim\\notes.txt'), { kind: 'path', path: 'C:\\Users\\kim\\notes.txt' });
  assert.deepEqual(opening('d:/photos'), { kind: 'path', path: 'd:/photos' });
  assert.deepEqual(opening('D:'), { kind: 'path', path: 'D:\\' });
});

test('other computers, devices and hidden streams are not touched', () => {
  kinds(['\\\\server\\share\\a.txt', '//server/share', '\\\\?\\C:\\a.txt', '\\\\.\\pipe\\x', '\\/server/x', 'C:\\a.txt:b.exe', 'C:\\run.exe:.txt'], 'refused');
});

test('no other kind of address gets through', () => {
  kinds([
    'file:///C:/Windows/system32/cmd.exe', 'javascript:alert(1)', 'shell:startup', 'data:text/html,x', 'ms-msdt:/id',
    'search-ms:query=x', 'mailto:a@b.c', 'vbscript:x', 'https:/example.com', 'http://', 'ms-settings:display&x', '', '   ',
  ], 'refused');
  assert.equal(opening('ms-settings:display').kind, 'address');
});

test('only files that are shown count as documents', () => {
  for (const file of ['C:\\a\\Report.PDF', 'c:/x/사진.jpg', 'C:\\v1.2\\notes.md']) assert.equal(isDocument(file), true, file);
  for (const file of ['C:\\a.exe', 'C:\\a.pdf.exe', 'C:\\a.lnk', 'C:\\a.bat', 'C:\\a.docm', 'C:\\a.pdf.', 'C:\\pdf', 'C:\\a.txt\\b', 'C:\\a.html', 'C:\\a.url', 'C:\\a.scr']) {
    assert.equal(isDocument(file), false, file);
  }
});
