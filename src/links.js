import { contextsFile, externalLocation } from '@plaindo/gtdtxt-core';
import { encodedLinkKeys, metadataToken } from '@plaindo/gtdtxt-core/parser/tokens';

const bareUrl = /^([([{<"'«“‘]*)(https?:\/\/[^\s<>"]+)/iu;
const trailingPunctuation = /[.,;:!?'·…»”’\u037e\u0387]$/u;
const brackets = { ')': '(', ']': '[', '}': '{' };

function trimBareUrl(text) {
  let url = text;
  while (url) {
    const last = url.at(-1);
    const opening = brackets[last];
    const unbalanced = opening && url.split(last).length > url.split(opening).length;
    if (!unbalanced && !trailingPunctuation.test(url)) break;
    url = url.slice(0, -1);
  }
  return url;
}

/** Finds url:, file:, and path: fields and bare web addresses in one line. */
export function linkRanges(line, file) {
  if (file === contextsFile) return [];
  return [...line.matchAll(/\S+/gu)].flatMap(({ 0: token, index }) => {
    const field = metadataToken(token, file);
    if (field) {
      return encodedLinkKeys.has(field.key)
        ? [{ from: index, to: index + token.length, kind: field.key, value: field.value }] : [];
    }
    const match = bareUrl.exec(token);
    if (!match) return [];
    const value = trimBareUrl(match[2]);
    if (/^https?:\/*$/iu.test(value)) return [];
    const from = index + match[1].length;
    return [{ from, to: from + value.length, kind: 'url', value }];
  });
}

export function webUrl(value) {
  if (!/^https?:\/\/[^\s/\\?#]/iu.test(value)) return undefined;
  try { return new URL(value).href; }
  catch { return undefined; }
}

export function isNetworkPath(path) {
  return /^[\\/]{2}/u.test(path);
}

/** Reads a path: value as an absolute path that belongs to this operating system. */
export function localPath(value, windows) {
  const path = externalLocation(value);
  if (!path || isNetworkPath(path)) return undefined;
  // A later colon on Windows names an alternate data stream.
  const native = windows ? /^[a-z]:\/[^:]*$/iu.test(path) : path.startsWith('/');
  return native ? path : undefined;
}
