import assert from 'node:assert/strict';
import test from 'node:test';
import { syntaxDiagnostics } from '../src/diagnostics.js';

function diagnosedTokens(line) {
  return syntaxDiagnostics(line, 'todo.txt').map(({ from, to }) => line.slice(from, to));
}

test('reports invalid leading dates in their respective positions', () => {
  const line = 'x (A) 2026-02-30 2025-02-29 Call about 2026-02-30';
  const diagnostics = syntaxDiagnostics(line, 'todo.txt');
  assert.deepEqual(diagnosedTokens(line), ['2026-02-30', '2025-02-29']);
  assert.match(diagnostics[0].message, /Closure date/);
  assert.match(diagnostics[1].message, /Creation date/);
  assert.deepEqual(diagnosedTokens('(A) 2024-02-29 Call about 2026-02-30'), []);
});

test('checks recognized fields and keeps offsets in UTF-16', () => {
  const line = 'Call 📞\u00a0due:2026-02-30 t:tomorrow id:T07 after:w01,,p2 after: after:h2,xyz';
  assert.deepEqual(diagnosedTokens(line), [
    'due:2026-02-30', 't:tomorrow', 'id:T07', 'after:w01,,p2', 'after:', 'after:h2,xyz',
  ]);
  assert.equal(syntaxDiagnostics(line, 'todo.txt')[0].from, line.indexOf('due:'));
  assert.deepEqual(diagnosedTokens('Call after:w01 after:p2 id:h00 due:2028-02-29'), []);
});

test('reports duplicate single fields and leaves unknown metadata and plain text alone', () => {
  assert.deepEqual(diagnosedTokens('Call due:2026-01-01 due:2026-01-02 t:2025-12-01 t:2025-12-02 id:t1 id:t2'), [
    'due:2026-01-01', 'due:2026-01-02', 't:2025-12-01', 't:2025-12-02', 'id:t1', 'id:t2',
  ]);
  assert.deepEqual(diagnosedTokens('Call https://example.org/a/after:bad DUE:tomorrow due: id: extra:unknown +after:bad'), []);
});
