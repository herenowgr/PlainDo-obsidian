export function readTextFormat(text) {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const body = text.slice(bom.length);
  const endings = body.match(/\r\n|\n|\r/gu) ?? [];
  return {
    bom,
    text: body.replace(/\r\n|\r/gu, '\n'),
    endings,
    defaultEnding: endings[0] ?? '\n',
  };
}

export function updateLineEndings(format, changes, oldDocument) {
  const edits = [];
  changes.iterChanges((from, to, _newFrom, _newTo, inserted) => {
    const index = oldDocument.lineAt(from).number - 1;
    const removed = oldDocument.lineAt(to).number - 1 - index;
    const added = inserted.lines - 1;
    if (removed || added) edits.push({ index, removed, added });
  });

  for (const { index, removed, added } of edits.reverse()) {
    const kept = format.endings.slice(index, index + Math.min(added, removed));
    const inserted = kept.concat(Array(added - kept.length).fill(format.defaultEnding));
    format.endings = format.endings.slice(0, index).concat(inserted, format.endings.slice(index + removed));
  }
}

export function restoreTextFormat(format, normalized) {
  let index = 0;
  return format.bom + normalized.replace(/\n/gu, () => format.endings[index++] ?? format.defaultEnding);
}
