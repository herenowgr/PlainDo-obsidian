import {
  collectionFiles, contextsFile, emptyCollection, isSavedContext, parseDocument,
  readContexts, readRecords, renameContextTag,
} from '@plaindo/gtdtxt-core';
import { isProjectToken } from '@plaindo/gtdtxt-core/parser/tokens';
import { serializeDocument } from '@plaindo/gtdtxt-core/serializer/serializeDocument';

function isTagName(name) {
  // eslint-disable-next-line no-control-regex -- This check exists to reject control characters.
  return name.length > 0 && !/[\s\u0000-\u001f\u007f]/u.test(name);
}

function replaceExactTag(line, from, to) {
  return line.replace(/\S+/gu, (token) => token === from ? to : token);
}

function renameProjectList(text, file, from, to) {
  const document = parseDocument(text, file);
  for (const line of document.lines) {
    if (line.record?.projects.includes(from.slice(1))) {
      line.raw = replaceExactTag(line.raw, from, to);
    }
  }
  return serializeDocument(document);
}

function renameCatalog(text, from, to) {
  const document = parseDocument(text);
  for (const line of document.lines) {
    if (line.raw.trim() === from) line.raw = replaceExactTag(line.raw, from, to);
  }
  return serializeDocument(document);
}

function previewFile(name, before, after, from) {
  const previous = parseDocument(before, name).lines;
  const next = parseDocument(after, name).lines;
  let count = 0;
  const lines = previous.flatMap(({ raw }, index) => {
    const updated = next[index].raw;
    if (raw === updated) return [];
    count += [...raw.matchAll(/\S+/gu)].filter(([token]) => token === from).length;
    return [{ number: index + 1, before: raw, after: updated }];
  });
  return { name, before, after, lines, count };
}

export function planTagRename(snapshot, from, input) {
  const prefix = from[0];
  if ((prefix !== '+' && prefix !== '@') || !isTagName(from.slice(1)) || (prefix === '+' && !isProjectToken(from))) {
    return { error: 'Choose a project or context tag to rename.' };
  }
  const context = prefix === '@';
  const oldName = from.slice(1);
  const value = input.trim();
  const newName = value.startsWith(prefix) ? value.slice(1) : value;
  const to = prefix + newName;
  if (value.startsWith(context ? '+' : '@') || !isTagName(newName)) {
    return { error: `Enter one ${context ? 'context' : 'project'} name without spaces.` };
  }
  if (!context && !isProjectToken(to)) {
    return { error: 'A project name cannot contain only digits 0 through 9.' };
  }
  if (context && (!isSavedContext(oldName) || !isSavedContext(newName))) {
    return { error: 'Energy contexts cannot be renamed or used as a new name.' };
  }
  if (oldName === newName) return { error: 'Enter a different tag name.' };

  const collection = emptyCollection();
  for (const file of collectionFiles) {
    if (Object.hasOwn(snapshot, file)) collection[file] = snapshot[file];
  }
  const catalog = context ? readContexts(snapshot[contextsFile] ?? '') : [];
  const field = context ? 'contexts' : 'projects';
  if (catalog.includes(newName) || readRecords(collection).some(({ record }) => record[field].includes(newName))) {
    return { error: `${to} already exists in this collection.` };
  }

  const renamed = context ? renameContextTag(collection, oldName, newName) : collection;
  const changes = collectionFiles.flatMap((name) => {
    if (!Object.hasOwn(snapshot, name)) return [];
    const before = snapshot[name];
    const after = context ? renamed[name] : renameProjectList(before, name, from, to);
    return after === before ? [] : [previewFile(name, before, after, from)];
  });
  if (catalog.includes(oldName)) {
    const before = snapshot[contextsFile];
    const after = renameCatalog(before, from, to);
    changes.push(previewFile(contextsFile, before, after, from));
  }
  if (!changes.length) return { error: `${from} was not found in this collection.` };
  return { changes, to };
}
