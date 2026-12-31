import assert from 'node:assert/strict';
import { posix, win32 } from 'node:path';
import test from 'node:test';
import { safeFileInCollection, safeLocalOpenTarget } from '../src/local-open-policy.js';

// Entries: 'file', 'dir', 'special', { link }, { error } or { type, mode }.
function fakeFs(entries) {
  const calls = [];
  const find = value => {
    const entry = entries[value];
    if (!entry || entry.error) throw Object.assign(new Error('fake'), { code: entry?.error ?? 'ENOENT' });
    return entry;
  };
  return {
    calls,
    async realpath(value) {
      calls.push(value);
      const entry = find(value);
      return typeof entry === 'object' && entry.link ? entry.link : value;
    },
    async stat(value) {
      calls.push(value);
      const entry = find(value);
      const type = entry.type ?? entry;
      return { mode: entry.mode ?? 0o644, isFile: () => type === 'file', isDirectory: () => type === 'dir' };
    },
  };
}

test('accepts regular files inside the collection', async () => {
  const fs = fakeFs({
    'C:\\gtd': 'dir', 'C:\\gtd\\next.txt': 'file', 'C:\\gtd\\..notes.txt': 'file', 'c:\\GTD\\next.txt': { link: 'C:\\gtd\\next.txt' },
  });
  assert.equal(await safeFileInCollection(fs, win32, 'C:\\gtd', 'C:\\gtd\\next.txt'), 'C:\\gtd\\next.txt');
  assert.equal(await safeFileInCollection(fs, win32, 'C:\\gtd', 'c:\\GTD\\next.txt'), 'C:\\gtd\\next.txt');
  assert.equal(await safeFileInCollection(fs, win32, 'C:\\gtd', 'C:\\gtd\\..notes.txt'), 'C:\\gtd\\..notes.txt');
});

test('compares canonical paths when the collection itself is a link', async () => {
  const fs = fakeFs({ '/home/me/gtd': { link: '/data/gtd' }, '/home/me/gtd/a.txt': { link: '/data/gtd/a.txt' }, '/data/gtd/a.txt': 'file' });
  assert.equal(await safeFileInCollection(fs, posix, '/home/me/gtd', '/home/me/gtd/a.txt'), '/data/gtd/a.txt');
});

test('rejects files outside the collection, including sibling prefixes and escaping links', async () => {
  const fs = fakeFs({
    '/gtd': 'dir', '/gtd-old/a.txt': 'file', '/secret.txt': 'file', '/gtd/link.txt': { link: '/secret.txt' },
    'C:\\gtd': 'dir', 'D:\\a.txt': 'file', 'C:\\gtd\\link.txt': { link: 'D:\\a.txt' },
  });
  for (const candidate of ['/gtd-old/a.txt', '/secret.txt', '/gtd/link.txt']) {
    assert.equal(await safeFileInCollection(fs, posix, '/gtd', candidate), undefined, candidate);
  }
  for (const candidate of ['D:\\a.txt', 'C:\\gtd\\link.txt']) {
    assert.equal(await safeFileInCollection(fs, win32, 'C:\\gtd', candidate), undefined, candidate);
  }
});

test('rejects folders, special files, relative paths and file system errors in the collection', async () => {
  const fs = fakeFs({ '/gtd': 'dir', '/gtd/sub': 'dir', '/gtd/pipe': 'special', '/gtd/denied.txt': { error: 'EACCES' }, 'a.txt': 'file' });
  for (const candidate of ['/gtd', '/gtd/sub', '/gtd/pipe', '/gtd/denied.txt', '/gtd/missing.txt', 'a.txt', '/gtd/a\0.txt', undefined]) {
    assert.equal(await safeFileInCollection(fs, posix, '/gtd', candidate), undefined, String(candidate));
  }
  assert.equal(await safeFileInCollection(fs, posix, '/missing', '/gtd/sub'), undefined);
});

test('supports a network collection without contacting unrelated servers', async () => {
  const root = '\\\\nas\\share\\gtd';
  const fs = fakeFs({ [root]: 'dir', [`${root}\\a.txt`]: 'file' });
  assert.equal(await safeFileInCollection(fs, win32, root, `${root}\\a.txt`), `${root}\\a.txt`);
  fs.calls.length = 0;
  assert.equal(await safeFileInCollection(fs, win32, root, '\\\\evil\\share\\a.txt'), undefined);
  assert.equal(await safeFileInCollection(fs, win32, root, `${root}\\a.txt:stream`), undefined);
  assert.deepEqual(fs.calls, []);
});

test('opens ordinary files and folders by canonical path', async () => {
  const fs = fakeFs({
    'C:\\docs': 'dir', 'C:\\site.com': 'dir', 'C:/docs/a.pdf': { link: 'C:\\docs\\a.pdf' }, 'C:\\docs\\a.pdf': 'file',
    '/docs': { type: 'dir', mode: 0o755 }, '/docs/a:b.pdf': 'file',
  });
  assert.deepEqual(await safeLocalOpenTarget(fs, win32, 'C:\\docs'), { path: 'C:\\docs', kind: 'open' });
  assert.deepEqual(await safeLocalOpenTarget(fs, win32, 'C:\\site.com'), { path: 'C:\\site.com', kind: 'open' });
  assert.deepEqual(await safeLocalOpenTarget(fs, win32, 'C:/docs/a.pdf'), { path: 'C:\\docs\\a.pdf', kind: 'open' });
  assert.deepEqual(await safeLocalOpenTarget(fs, posix, '/docs'), { path: '/docs', kind: 'open' });
  assert.deepEqual(await safeLocalOpenTarget(fs, posix, '/docs/a:b.pdf'), { path: '/docs/a:b.pdf', kind: 'open' });
});

test('reveals executables, installers, scripts and shortcuts', async () => {
  for (const name of ['a.exe', 'A.EXE', 'a.com', 'a.msi', 'a.scr', 'a.bat', '.bat', 'a.pdf.ps1', 'a.js', 'a.hta', 'a.lnk', 'a.url', 'a.exe. ', 'a.{20D04FE0-3AEA-1069-A2D8-08002B30309D}']) {
    const target = `C:\\docs\\${name}`;
    assert.deepEqual(await safeLocalOpenTarget(fakeFs({ [target]: 'file' }), win32, target), { path: target, kind: 'reveal' }, name);
  }
  for (const name of ['a.desktop', 'a.command', 'a.dmg', 'a.sh']) {
    const target = `/docs/${name}`;
    assert.deepEqual(await safeLocalOpenTarget(fakeFs({ [target]: 'file' }), posix, target), { path: target, kind: 'reveal' }, name);
  }
});

test('reveals macOS bundles and Unix files with an execute bit', async () => {
  const fs = fakeFs({ '/Applications/A.app': 'dir', '/Applications/A.app/': { link: '/Applications/A.app' }, '/bin/tool': { type: 'file', mode: 0o755 } });
  for (const target of ['/Applications/A.app', '/Applications/A.app/']) {
    assert.deepEqual(await safeLocalOpenTarget(fs, posix, target), { path: '/Applications/A.app', kind: 'reveal' });
  }
  assert.deepEqual(await safeLocalOpenTarget(fs, posix, '/bin/tool'), { path: '/bin/tool', kind: 'reveal' });
});

test('checks both the spelled and the canonical name', async () => {
  const fs = fakeFs({
    '/a.pdf': { link: '/b.command' }, '/b.command': 'file', '/c.desktop': { link: '/d.txt' }, '/d.txt': 'file',
    '/folder': { link: '/B.app' }, '/B.app': 'dir',
  });
  assert.deepEqual(await safeLocalOpenTarget(fs, posix, '/a.pdf'), { path: '/b.command', kind: 'reveal' });
  assert.deepEqual(await safeLocalOpenTarget(fs, posix, '/c.desktop'), { path: '/d.txt', kind: 'reveal' });
  assert.deepEqual(await safeLocalOpenTarget(fs, posix, '/folder'), { path: '/B.app', kind: 'reveal' });
});

test('rejects unsafe spellings before touching the file system', async () => {
  const fs = fakeFs({});
  const windows = [
    '\\\\server\\share\\a.txt', '//server/share/a.txt', '\\/server\\share', '\\\\?\\C:\\a.txt', '\\\\.\\PhysicalDrive0',
    '\\??\\C:\\a.txt', '\\a.txt', '/a.txt', 'C:a.txt', 'C:', 'a.txt', '..\\a.txt', 'file:///C:/a.txt', 'C:\\a.txt:stream',
    'C:\\a.txt::$DATA', 'C:\\a\n.txt', 'C:\\a\0.txt', 'C:\\NUL', 'C:\\docs\\con.txt', 'C:\\COM1', '', undefined, null,
  ];
  for (const target of windows) assert.equal(await safeLocalOpenTarget(fs, win32, target), undefined, String(target));
  const unix = ['a.txt', './a.txt', '~/a.txt', '//server/share', '/dev/null', '/tmp/../dev/fd/3', '/proc/self/exe', '/net/host/a', '/a\0b', 'C:\\a.txt'];
  for (const target of unix) assert.equal(await safeLocalOpenTarget(fs, posix, target), undefined, target);
  assert.deepEqual(fs.calls, []);
});

test('rejects links to remote or device paths, special files and file system errors', async () => {
  const fs = fakeFs({
    'Z:\\a.txt': { link: '\\\\server\\share\\a.txt' }, '\\\\server\\share\\a.txt': 'file',
    'C:\\pipe': { link: '\\\\.\\pipe\\x' }, '\\\\.\\pipe\\x': 'file',
    '/null': { link: '/dev/null' }, '/dev/null': 'file', '/socket': 'special', '/denied': { error: 'EACCES' },
  });
  for (const target of ['Z:\\a.txt', 'C:\\pipe', 'C:\\missing.txt']) {
    assert.equal(await safeLocalOpenTarget(fs, win32, target), undefined, target);
  }
  for (const target of ['/null', '/socket', '/denied', '/missing']) {
    assert.equal(await safeLocalOpenTarget(fs, posix, target), undefined, target);
  }
});
