import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyCollection, readRecords } from '@plaindo/gtdtxt-core';
import { completionTags, highlightRanges, isGtdTextFile, isListFile, prerequisiteRanges, resolvePrerequisite, tagAtCursor } from '../src/records.js';
import { syntaxDiagnostics } from '../src/diagnostics.js';
import { readTextFormat, restoreTextFormat, updateLineEndings } from '../src/text-format.js';

test('only canonical list filenames qualify', () => {
  assert.equal(isListFile('todo.txt'), true);
  assert.equal(isListFile('contexts.txt'), false);
  assert.equal(isListFile('notes.txt'), false);
});

test('opens the context catalog for highlighting without treating notes as records', () => {
  assert.equal(isGtdTextFile('todo.txt'), true);
  assert.equal(isGtdTextFile('contexts.txt'), true);
  assert.equal(isGtdTextFile('notes.txt'), false);
  assert.deepEqual(highlightRanges('  @phone ', 'contexts.txt'), [{ from: 2, to: 8, role: 'context' }]);
  const note = 'Note @office after:t1 due:tomorrow';
  assert.deepEqual(highlightRanges(note, 'contexts.txt'), []);
  assert.deepEqual(prerequisiteRanges(note, 'contexts.txt'), []);
  assert.deepEqual(syntaxDiagnostics(note, 'contexts.txt'), []);
});

test('highlights complete grammatical tokens using their original offsets', () => {
  const line = 'x (A) 2026-12-10 Call\u00a0+έργο @τηλ. due:2026-12-22 (B) name@example.org';
  const highlights = highlightRanges(line, 'todo.txt').map(
    ({ from, to, role }) => [line.slice(from, to), role],
  );
  assert.deepEqual(highlights, [
    ['x', 'metadata'], ['(A)', 'priority'], ['2026-12-10', 'metadata'],
    ['+έργο', 'project'], ['@τηλ.', 'context'], ['due:2026-12-22', 'due'],
  ]);
});

test('suggests complete existing tags and replaces the whole active token', () => {
  assert.deepEqual(tagAtCursor('Call @phone after lunch', 8), { from: 5, to: 11, prefix: '@ph' });
  assert.deepEqual(tagAtCursor('Call\u00a0@', 6), { from: 5, to: 6, prefix: '@' });
  assert.equal(tagAtCursor('Call name@ph', 12), null);
  assert.deepEqual(completionTags(['+project', '@phone', '@ph', '@phone', '@Phone'], '@ph'), ['@phone']);
});

test('links each valid after ID and ignores lookalike tags and URL text', () => {
  const line = 'Pay +after:t1 https://example.com/after:t2 after:w5,T1,t03';
  const links = prerequisiteRanges(line, 'todo.txt');
  assert.deepEqual(links.map(({ from, to }) => line.slice(from, to)), ['w5', 't03']);
});

test('resolves a prerequisite in its current list and reports ambiguous or missing IDs', () => {
  const collection = emptyCollection();
  collection['done.txt'] = '\nx Received the invoice id:w5';
  const rows = readRecords(collection);
  assert.equal(resolvePrerequisite(rows, 'w5').row.file, 'done.txt');
  assert.equal(resolvePrerequisite(rows, 'w5').row.line, 1);
  assert.deepEqual(resolvePrerequisite(rows, 'w6'), { reason: 'missing' });
  collection['waitingfor.txt'] = 'Receive the invoice id:w5';
  assert.deepEqual(resolvePrerequisite(readRecords(collection), 'w5'), { reason: 'ambiguous' });
});

test('preserves the BOM and mixed line endings after adding and removing lines', () => {
  const format = readTextFormat('\uFEFFfirst\r\nsecond\rthird\nfourth');
  assert.equal(format.text, 'first\nsecond\nthird\nfourth');
  assert.equal(restoreTextFormat(format, format.text), '\uFEFFfirst\r\nsecond\rthird\nfourth');
  const oldDocument = {
    lineAt(position) { return { number: format.text.slice(0, position).split('\n').length }; },
  };
  const changes = {
    iterChanges(visit) {
      visit(2, 2, 2, 3, { lines: 2 });
      visit(12, 13, 13, 13, { lines: 1 });
    },
  };
  updateLineEndings(format, changes, oldDocument);
  assert.equal(restoreTextFormat(format, 'fi\nrst\nsecondthird\nfourth'), '\uFEFFfi\r\nrst\r\nsecondthird\nfourth');
});
