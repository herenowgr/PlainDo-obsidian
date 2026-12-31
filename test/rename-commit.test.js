import assert from 'node:assert/strict';
import test from 'node:test';
import { commitRename } from '../src/rename-commit.js';

const changes = [
  { name: 'projects.txt', before: 'Plan +old', after: 'Plan +new' },
  { name: 'todo.txt', before: 'Book +old', after: 'Book +new' },
  { name: 'done.txt', before: 'x Call +old', after: 'x Call +new' },
];

function fixture() {
  const contents = new Map(changes.map(({ name, before }) => [name, before]));
  const writes = [];
  async function write(name, expected, replacement) {
    writes.push({ name, expected, replacement });
    if (contents.get(name) !== expected) throw new Error(`${name} changed`);
    contents.set(name, replacement);
  }
  return { contents, writes, write };
}

test('writes the reviewed changes in order', async () => {
  const { contents, writes, write } = fixture();
  await commitRename(changes, write);
  assert.deepEqual(writes.map(({ name }) => name), ['projects.txt', 'todo.txt', 'done.txt']);
  assert.deepEqual([...contents.values()], changes.map(({ after }) => after));
});

test('restores completed writes in reverse when a later file changes', async () => {
  const { contents, writes, write } = fixture();
  contents.set('done.txt', 'x Call +external');
  await assert.rejects(commitRename(changes, write), (error) => {
    assert.equal(error.cause.message, 'done.txt changed');
    assert.deepEqual(error.unrestored, []);
    return true;
  });
  assert.deepEqual(writes.map(({ name }) => name), [
    'projects.txt', 'todo.txt', 'done.txt', 'todo.txt', 'projects.txt',
  ]);
  assert.deepEqual([...contents.values()], ['Plan +old', 'Book +old', 'x Call +external']);
});

test('preserves a concurrent edit during rollback and keeps restoring other files', async () => {
  const { contents, writes, write } = fixture();
  const failure = new Error('Write failed');
  await assert.rejects(commitRename(changes, async (name, expected, replacement) => {
    if (name === 'done.txt') {
      contents.set('todo.txt', 'Book +new with new details');
      throw failure;
    }
    await write(name, expected, replacement);
  }), (error) => {
    assert.equal(error.cause, failure);
    assert.deepEqual(error.unrestored, ['todo.txt']);
    return true;
  });
  assert.deepEqual(writes.map(({ name }) => name), [
    'projects.txt', 'todo.txt', 'todo.txt', 'projects.txt',
  ]);
  assert.deepEqual([...contents.values()], ['Plan +old', 'Book +new with new details', 'x Call +old']);
});
