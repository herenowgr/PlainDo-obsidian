import { isProjectToken } from '@plaindo/gtdtxt-core/parser/tokens';

export function isProjectTarget(record, tag) {
  return isProjectToken(tag)
    && record?.status === 'open'
    && record.projects.length === 1
    && record.projects[0] === tag.slice(1);
}

export function resolveProject(records, tag) {
  const [row, duplicate] = records.filter(({ file, record }) =>
    file === 'projects.txt' && isProjectTarget(record, tag));
  if (duplicate) return { reason: 'ambiguous' };
  return row ? { row } : { reason: 'missing' };
}
