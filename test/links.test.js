import assert from 'node:assert/strict';
import test from 'node:test';
import { attachmentPath } from '@plaindo/gtdtxt-core';
import { isNetworkPath, linkRanges, localPath, webUrl } from '../src/links.js';

function links(line, file = 'todo.txt') {
  return linkRanges(line, file).map(({ from, to, kind, value }) => [line.slice(from, to), kind, value]);
}

test('finds link fields and bare web addresses at their original offsets', () => {
  assert.deepEqual(links('Read 📞 https://example.org/a url:https://example.org/b. file:files/a%20b.pdf path:C:/Work'), [
    ['https://example.org/a', 'url', 'https://example.org/a'],
    ['url:https://example.org/b.', 'url', 'https://example.org/b.'],
    ['file:files/a%20b.pdf', 'file', 'files/a%20b.pdf'],
    ['path:C:/Work', 'path', 'C:/Work'],
  ]);
});

test('ignores lookalikes, other fields, tags, and the context catalog', () => {
  assert.deepEqual(links('xhttps://a.org note:https://a.org +https://a.org @https://a.org URL:https://a.org'), []);
  assert.deepEqual(links('myfile:a.txt profile:/tmp https:// https://... http:a.org ftp://a.org url: file: path:'), []);
  assert.deepEqual(links('https://a.org file:files/a.pdf', 'contexts.txt'), []);
});

test('excludes surrounding punctuation from bare web addresses and keeps balanced brackets', () => {
  const urls = (line) => links(line).map(([text]) => text);
  assert.deepEqual(urls('(https://a.org/b), <https://a.org/c>. «https://a.org/d»; "https://a.org/e"!'), [
    'https://a.org/b', 'https://a.org/c', 'https://a.org/d', 'https://a.org/e',
  ]);
  assert.deepEqual(urls('https://a.org/wiki/A_(b) (https://a.org/wiki/A_(b)). https://a.org/?q=1&r=2? HTTP://[::1]/'), [
    'https://a.org/wiki/A_(b)', 'https://a.org/wiki/A_(b)', 'https://a.org/?q=1&r=2', 'HTTP://[::1]/',
  ]);
});

test('accepts only well-formed http and https addresses', () => {
  assert.equal(webUrl('https://example.org/a%20b?q=1#c'), 'https://example.org/a%20b?q=1#c');
  assert.equal(webUrl('HTTP://example.org'), 'http://example.org/');
  for (const value of ['example.org', 'javascript:alert(1)', 'file:///C:/a', 'obsidian://open', 'https:///a', 'https://[bad', 'https:a.org']) {
    assert.equal(webUrl(value), undefined, value);
  }
});

test('uses Core rules to keep file links inside the collection', () => {
  assert.equal(attachmentPath('files/a%20b.pdf'), 'files/a b.pdf');
  assert.equal(attachmentPath('files/50%off.pdf'), 'files/50%off.pdf');
  assert.equal(attachmentPath('files/../notes/a.md'), 'notes/a.md');
  for (const value of ['../a.md', 'files/../../a.md', '%2E%2E/a.md', '..%2Fa.md', '..%5Ca.md', '/a.md', 'C:/a.md', '//server/a']) {
    assert.equal(attachmentPath(value), undefined, value);
  }
});

test('accepts absolute local paths for the current operating system', () => {
  assert.equal(localPath('C:/My%20Files/100%25.pdf', true), 'C:/My Files/100%.pdf');
  assert.equal(localPath('/home/user/a%20b', false), '/home/user/a b');
  assert.equal(localPath('/home/user', true), undefined);
  assert.equal(localPath('C:/Work', false), undefined);
  assert.equal(localPath('C:/a.txt:stream', true), undefined);
});

test('rejects relative, network, and URL values in path links', () => {
  const values = ['a/b', '../a', 'C:a', '//server/share', '%2F%2Fserver/share', '%5C%5Cserver%5Cshare', '//?/C:/a', '/%5Cserver', 'file:///C:/a', 'https://a.org', '/a%00b'];
  for (const value of values) {
    assert.equal(localPath(value, true), undefined, value);
    assert.equal(localPath(value, false), undefined, value);
  }
  assert.equal(isNetworkPath('\\\\server\\share'), true);
  assert.equal(isNetworkPath('C:\\Work'), false);
});
