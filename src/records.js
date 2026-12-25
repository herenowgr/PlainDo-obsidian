import { collectionFiles, contextsFile, indexIdentities, parseRecord, readContexts } from '@plaindo/gtdtxt-core';
import { datePattern, isContextToken, isProjectToken, metadataToken } from '@plaindo/gtdtxt-core/parser/tokens';
import { isEnergyContext } from '@plaindo/gtdtxt-core/rules/energy';
import { validRecordId } from '@plaindo/gtdtxt-core/rules/relationships';
import { createHighlightRanges } from './highlighting.mjs';

export function isListFile(name) {
  return collectionFiles.includes(name);
}

export function isGtdTextFile(name) {
  return name === contextsFile || isListFile(name);
}

export const highlightRanges = createHighlightRanges({ parseRecord, datePattern, isContextToken, isProjectToken, metadataToken, contextsFile, readContexts, isEnergyContext });

export function prerequisiteRanges(line, file) {
  if (file === contextsFile) return [];
  const links = [];
  for (const match of line.matchAll(/\S+/gu)) {
    const field = metadataToken(match[0], file);
    if (field?.key !== 'after') continue;
    let from = match.index + 'after:'.length;
    for (const id of field.value.split(',')) {
      const to = from + id.length;
      if (validRecordId(id)) links.push({ from, to, id });
      from = to + 1;
    }
  }
  return links;
}

export function resolvePrerequisite(rows, id) {
  const identities = indexIdentities(rows);
  const row = identities.resolve(id);
  return row ? { row } : { reason: identities.has(id) ? 'ambiguous' : 'missing' };
}

export function tagAtCursor(line, cursor) {
  const prefix = /(?:^|\s)([+@]\S*)$/u.exec(line.slice(0, cursor))?.[1];
  if (!prefix) return null;
  const suffix = /^\S*/u.exec(line.slice(cursor))[0];
  return { from: cursor - prefix.length, to: cursor + suffix.length, prefix };
}

export function completionTags(tags, prefix) {
  return [...new Set(tags)]
    .filter((tag) => tag.startsWith(prefix) && tag !== prefix)
    .sort((left, right) => left.localeCompare(right) || (left < right ? -1 : 1));
}
