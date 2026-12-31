import assert from 'node:assert/strict';
import test from 'node:test';
import { planTagRename } from '../src/tag-rename.js';

test('previews exact project replacements across live and archived lists', () => {
  const todo = '\uFEFFCall  +café +café\r\n\rRead +caféteria +Café label:+café\nSend +café';
  const result = planTagRename({
    'todo.txt': todo,
    'done.txt': 'x Completed +café\r',
    'projects.txt': 'Launch +café',
    'contexts.txt': '@café\n',
    'notes.txt': 'Leave +café here',
  }, '+café', '+studio');

  assert.equal(result.to, '+studio');
  assert.deepEqual(result.changes.map(({ name, count }) => [name, count]), [
    ['todo.txt', 3], ['projects.txt', 1], ['done.txt', 1],
  ]);
  assert.deepEqual(result.changes[0], {
    name: 'todo.txt',
    before: todo,
    after: '\uFEFFCall  +studio +studio\r\n\rRead +caféteria +Café label:+café\nSend +studio',
    lines: [
      { number: 1, before: 'Call  +café +café', after: 'Call  +studio +studio' },
      { number: 4, before: 'Send +café', after: 'Send +studio' },
    ],
    count: 3,
  });
});

test('renames context entries in place without reformatting the catalog', () => {
  const catalog = '\uFEFF\t@phone \r\n# keep @phone\r@Phone\n@phone';
  const result = planTagRename({
    'inbox.txt': 'Call\u00a0@phone @phone @phone-bill From name@phone',
    'done.txt': 'x Replied @phone',
    'contexts.txt': catalog,
  }, '@phone', 'calls');
  assert.equal(result.to, '@calls');
  assert.equal(result.changes[0].after, 'Call\u00a0@calls @calls @phone-bill From name@phone');
  assert.deepEqual(result.changes.at(-1), {
    name: 'contexts.txt',
    before: catalog,
    after: '\uFEFF\t@calls \r\n# keep @phone\r@Phone\n@calls',
    lines: [
      { number: 1, before: '\t@phone ', after: '\t@calls ' },
      { number: 4, before: '@phone', after: '@calls' },
    ],
    count: 2,
  });
  assert.equal(planTagRename({ 'contexts.txt': '@saved' }, '@saved', 'renamed').changes[0].after, '@renamed');
});

test('rejects collisions, invalid names, energy context changes and missing tags', () => {
  const collection = { 'todo.txt': 'Call +home @phone @lowenergy', 'contexts.txt': '@saved\n' };
  assert.match(planTagRename(collection, '@phone', 'saved').error, /already exists/u);
  assert.match(planTagRename(collection, '+other', 'home').error, /already exists/u);
  assert.match(planTagRename(collection, '+home', '@work').error, /without spaces/u);
  assert.match(planTagRename(collection, '+home', 'two names').error, /without spaces/u);
  assert.match(planTagRename(collection, '+home', 'home').error, /different/u);
  assert.match(planTagRename(collection, '@phone', '@lowenergy').error, /Energy/u);
  assert.match(planTagRename(collection, '@lowenergy', '@calls').error, /Energy/u);
  assert.match(planTagRename(collection, '@missing', '@calls').error, /not found/u);
  assert.equal(planTagRename(collection, '+home', 'Home').changes[0].after, 'Call +Home @phone @lowenergy');
});

test('keeps phone numbers in descriptions and renames mixed project tags', () => {
  const collection = { 'todo.txt': 'Call +30 210 1234567 +home @phone' };
  assert.match(planTagRename(collection, '+30', 'office').error, /Choose a project/u);
  assert.match(planTagRename(collection, '+home', '+30').error, /only digits/u);
  assert.equal(planTagRename(collection, '+home', '+2027Plan').changes[0].after, 'Call +30 210 1234567 +2027Plan @phone');
  assert.equal(planTagRename(collection, '@phone', '30').changes[0].after, 'Call +30 210 1234567 +home @30');
});
