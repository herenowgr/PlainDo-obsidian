import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyCollection, parseRecord, readRecords } from '@plaindo/gtdtxt-core';
import { isProjectTarget, resolveProject } from '../src/project-target.js';

test('navigates to the unique open project outcome at its physical line', () => {
  const records = readRecords({
    ...emptyCollection(),
    'todo.txt': 'Pack bags +voyagé.',
    'projects.txt': 'x Finish the prior trip +voyagé.\r\n\r\nTake a trip +voyagé.\r\nExtra tags +voyagé. +another\r\n',
    'done.txt': 'x Archive the old trip +voyagé. from:projects',
  });
  const result = resolveProject(records, '+voyagé.');
  assert.equal(result.row.file, 'projects.txt');
  assert.equal(result.row.line, 2);
  assert.equal(result.row.record.description, 'Take a trip');
  assert.deepEqual(resolveProject(records, '+Voyagé.'), { reason: 'missing' });
  assert.deepEqual(resolveProject(records, '+voyagé'), { reason: 'missing' });
});

test('reports duplicate active project outcomes instead of selecting one', () => {
  const records = readRecords({
    ...emptyCollection(),
    'projects.txt': 'Deliver event +event\nRun conference +event',
  });
  assert.deepEqual(resolveProject(records, '+event'), { reason: 'ambiguous' });
});

test('validates the parsed record before navigating to it', () => {
  assert.equal(isProjectTarget(parseRecord('Deliver event +event', 'projects.txt'), '+event'), true);
  assert.equal(isProjectTarget(parseRecord('x Deliver event +event status:cancelled', 'projects.txt'), '+event'), false);
  assert.equal(isProjectTarget(parseRecord('Deliver event +event +event', 'projects.txt'), '+event'), false);
  assert.equal(isProjectTarget(parseRecord('', 'projects.txt'), '+event'), false);
  assert.equal(isProjectTarget(parseRecord('Deliver event +event', 'projects.txt'), 'event'), false);
});
