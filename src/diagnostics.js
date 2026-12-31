import { contextsFile, isCalendarDate, parseRecord } from '@plaindo/gtdtxt-core';
import { datePattern, metadataToken } from '@plaindo/gtdtxt-core/parser/tokens';
import { validRecordId } from '@plaindo/gtdtxt-core/rules/relationships';

const singleFields = new Set(['due', 't', 'id']);

function leadingDateMessages(tokens, record, closed) {
  const messages = new Map();
  let index = Number(closed) + Number(Boolean(record.priority));
  const fields = closed ? ['closureDate', 'creationDate'] : ['creationDate'];

  for (const field of fields) {
    const token = tokens[index];
    if (!token || !datePattern.test(token[0])) break;
    if (record.invalidLeadingDates?.[field]) {
      const label = field === 'closureDate' ? 'Closure date' : 'Creation date';
      messages.set(token.index, `${label} is not a valid calendar date.`);
    }
    index += 1;
  }
  return messages;
}

function fieldMessages({ key, value }, count) {
  const messages = [];
  if ((key === 'due' || key === 't') && !isCalendarDate(value)) {
    messages.push(`Use a valid ${key === 'due' ? 'due' : 'start'} date (YYYY-MM-DD).`);
  }
  if (key === 'id' && !validRecordId(value)) {
    messages.push('id: must use t, p, w, or h followed by digits.');
  }
  if (key === 'after' && value.split(',').some((id) => !validRecordId(id))) {
    messages.push('after: must contain one or more valid record IDs separated by commas.');
  }
  if (singleFields.has(key) && count > 1) {
    messages.push(`More than one ${key}: field.`);
  }
  return messages.join(' ');
}

export function syntaxDiagnostics(line, file) {
  if (file === contextsFile) return [];
  const record = parseRecord(line, file);
  if (!record) return [];

  const tokens = [...line.matchAll(/\S+/gu)];
  const dates = leadingDateMessages(tokens, record, line.startsWith('x '));
  const fields = tokens.map((token) => metadataToken(token[0], file));
  const counts = new Map();
  for (const field of fields) {
    if (field && singleFields.has(field.key)) counts.set(field.key, (counts.get(field.key) ?? 0) + 1);
  }

  return tokens.flatMap((token, index) => {
    const field = fields[index];
    const message = field ? fieldMessages(field, counts.get(field.key)) : dates.get(token.index);
    return message ? [{ from: token.index, to: token.index + token[0].length, message }] : [];
  });
}
