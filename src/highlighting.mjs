export const palette = {
  priority: { light: '#855300', dark: '#FFC15D' },
  project: { light: '#6840A0', dark: '#C4A0FF' },
  context: { light: '#17665A', dark: '#83E1D2' },
  due: { light: '#AF2941', dark: '#FF8795' },
  planning: { light: '#315D16', dark: '#B4DC75' },
  link: { light: '#245CAA', dark: '#A9C5FF' },
  metadata: { light: '#555D6D', dark: '#B2B2BC' },
  horizon2: { light: '#293F53', dark: '#C5D5E4' },
  horizon3: { light: '#365169', dark: '#B0C6DD' },
  horizon4: { light: '#425F7B', dark: '#97B6D3' },
  horizon5: { light: '#4D6C89', dark: '#81A5C9' },
};

const linkFields = new Set(['url', 'file', 'path', 'id', 'parent', 'after', 'area']);
const planningFields = new Set(['est', 'rec', 't']);

export function createHighlightRanges({ parseRecord, isContextToken, isProjectToken, metadataToken, datePattern, contextsFile, readContexts, isEnergyContext }) {
  function bodyRole(token, file) {
    if (isProjectToken(token)) return 'project';
    if (isContextToken(token)) return isEnergyContext(token.slice(1)) ? 'planning' : 'context';
    const field = metadataToken(token, file);
    if (!field) return undefined;
    if (field.key === 'due') return 'due';
    if (file === 'horizons.txt' && field.key === 'h' && /^[2-5]$/u.test(field.value)) {
      return `horizon${field.value}`;
    }
    if (planningFields.has(field.key)) return 'planning';
    return linkFields.has(field.key) ? 'link' : 'metadata';
  }

  return function highlightRanges(line, file = 'todo.txt') {
    if (file === contextsFile) {
      const [context] = readContexts(line);
      if (!context) return [];
      const from = line.length - line.trimStart().length;
      return [{ from, to: from + 1 + context.length, role: 'context' }];
    }

    const record = parseRecord(line, file);
    if (!record) return [];

    const matches = [...line.matchAll(/\S+/gu)];
    const closed = line.startsWith('x ');
    const priorityAt = closed ? 1 : 0;
    let bodyAt = priorityAt + Number(Boolean(record.priority));
    const dateLimit = closed ? 2 : 1;
    for (let count = 0; count < dateLimit && bodyAt < matches.length; count += 1) {
      if (!datePattern.test(matches[bodyAt][0])) break;
      bodyAt += 1;
    }

    return matches.flatMap(({ 0: token, index: from }, index) => {
      let role;
      if (record.priority && index === priorityAt) role = 'priority';
      else if (index < bodyAt) role = 'metadata';
      else role = bodyRole(token, file);
      return role ? [{ from, to: from + token.length, role }] : [];
    });
  };
}
