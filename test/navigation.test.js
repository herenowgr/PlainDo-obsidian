import assert from 'node:assert/strict';
import test from 'node:test';
import { inboxCandidates, nextSyntaxIssue, nextTagOccurrence, tagTokenAt } from '../src/navigation.js';

const entry = (path) => ({ path, name: path.slice(path.lastIndexOf('/') + 1) });

test('uses only the inbox beside the active list and offers every inbox without one', () => {
  const root = entry('inbox.txt');
  const work = entry('work/inbox.txt');
  const files = [root, entry('todo.txt'), work, entry('work/todo.txt'), entry('home/todo.txt'), entry('my-inbox.txt')];
  assert.deepEqual(inboxCandidates(files, 'work/todo.txt'), [work]);
  assert.deepEqual(inboxCandidates(files, 'todo.txt'), [root]);
  assert.deepEqual(inboxCandidates(files, 'home/todo.txt'), []);
  assert.deepEqual(inboxCandidates(files), [root, work]);
  assert.deepEqual(inboxCandidates([work], 'home/todo.txt'), []);
  assert.deepEqual(inboxCandidates([work]), [work]);
  assert.deepEqual(inboxCandidates([entry('todo.txt')], 'todo.txt'), []);
});

test('moves through syntax issues, skips the current one, and wraps', () => {
  const text = 'Call due:tomorrow\n\nPay t:later id:bad\nPlain';
  const visit = (position) => {
    const issue = nextSyntaxIssue(text, 'todo.txt', position);
    return issue && text.slice(issue.from, issue.to);
  };
  assert.equal(visit(0), 'due:tomorrow');
  assert.equal(visit(text.indexOf('due:')), 't:later');
  assert.equal(visit(text.indexOf('due:') + 'due:tomorrow'.length), 't:later');
  assert.equal(visit(text.indexOf('t:later') + 3), 'id:bad');
  assert.equal(visit(text.length), 'due:tomorrow');
});

test('returns no issue for a clean list or when the only issue is current', () => {
  assert.equal(nextSyntaxIssue('Call due:2026-12-21', 'todo.txt', 0), null);
  assert.equal(nextSyntaxIssue('Call due:tomorrow', 'todo.txt', 8), null);
  assert.deepEqual(nextSyntaxIssue('Call due:tomorrow', 'todo.txt', 0), { from: 5, to: 17 });
});

test('recognizes a complete project or context token at the caret', () => {
  const line = 'Call name@phone +έργο @phone + due:2026-12-21';
  assert.equal(tagTokenAt(line, line.indexOf('+έργο')), '+έργο');
  assert.equal(tagTokenAt(line, line.indexOf(' @phone') + 7), '@phone');
  assert.equal(tagTokenAt(line, 10), null);
  assert.equal(tagTokenAt(line, line.indexOf('+ ') + 1), null);
  assert.equal(tagTokenAt(line, line.length), null);
});

test('finds only exact tag occurrences, including on the same line, and wraps', () => {
  const text = 'A @phone @phone\nB @phones x@phone @Phone\nC @phone';
  const first = text.indexOf('@phone');
  const second = first + 7;
  const third = text.lastIndexOf('@phone');
  assert.deepEqual(nextTagOccurrence(text, '@phone', first), { from: second, to: second + 6 });
  assert.deepEqual(nextTagOccurrence(text, '@phone', second + 6), { from: third, to: third + 6 });
  assert.deepEqual(nextTagOccurrence(text, '@phone', third + 6), { from: first, to: first + 6 });
  assert.equal(nextTagOccurrence(text, '@Phone', text.indexOf('@Phone')), null);
});
