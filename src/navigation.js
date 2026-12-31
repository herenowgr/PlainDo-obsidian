import { isContextToken, isProjectToken } from '@plaindo/gtdtxt-core/parser/tokens';
import { syntaxDiagnostics } from './diagnostics.js';

const inboxFile = 'inbox.txt';

/** Returns only the inbox beside the active list, or every inbox in the vault when no list is active. */
export function inboxCandidates(files, activePath) {
  const inboxes = files.filter(({ name }) => name === inboxFile);
  if (activePath === undefined) return inboxes;
  const siblingPath = activePath.slice(0, activePath.lastIndexOf('/') + 1) + inboxFile;
  return inboxes.filter(({ path }) => path === siblingPath);
}

function documentRanges(text, rangesInLine) {
  let start = 0;
  return text.split('\n').flatMap((line) => {
    const offset = start;
    start += line.length + 1;
    return rangesInLine(line).map(({ from, to }) => ({ from: offset + from, to: offset + to }));
  });
}

function tagTokens(line) {
  return [...line.matchAll(/\S+/gu)]
    .filter(([token]) => isProjectToken(token) || isContextToken(token))
    .map(({ 0: tag, index }) => ({ from: index, to: index + tag.length, tag }));
}

export function tagTokenAt(line, offset) {
  return tagTokens(line).find(({ from, to }) => from <= offset && offset <= to)?.tag ?? null;
}

/** Finds the next range after the position, wrapping and skipping the range at the position. */
function nextRange(ranges, position) {
  const others = ranges.filter(({ from, to }) => position < from || to < position);
  return others.find(({ from }) => from > position) ?? others[0] ?? null;
}

export function nextSyntaxIssue(text, file, position) {
  return nextRange(documentRanges(text, (line) => syntaxDiagnostics(line, file)), position);
}

export function nextTagOccurrence(text, tag, position) {
  return nextRange(documentRanges(text, (line) => tagTokens(line).filter((token) => token.tag === tag)), position);
}
