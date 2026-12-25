// Pure checks for local paths. Callers inject `node:path` and `node:fs/promises`.

// Files that run code, install software, mount images or redirect to another target.
const revealedFiles = new Set([
  // Windows programs, installers and system components
  'exe', 'com', 'pif', 'scr', 'cpl', 'dll', 'ocx', 'sys', 'drv', 'msi', 'msp', 'mst', 'msu', 'msc', 'msix', 'msixbundle',
  'appx', 'appxbundle', 'appinstaller', 'application', 'appref-ms', 'gadget', 'reg', 'inf', 'chm', 'hlp', 'diagcab',
  'theme', 'themepack', 'deskthemepack', 'xll', 'ade', 'adp', 'mde', 'accde',
  // Scripts
  'bat', 'cmd', 'ps1', 'ps1xml', 'psm1', 'psd1', 'psc1', 'vb', 'vbs', 'vbe', 'js', 'jse', 'mjs', 'cjs', 'ws', 'wsf', 'wsc',
  'wsh', 'sct', 'hta', 'sh', 'bash', 'zsh', 'csh', 'ksh', 'fish', 'py', 'pyw', 'pyc', 'pyz', 'pyzw', 'rb', 'pl', 'php',
  'ahk', 'au3', 'jar', 'jnlp', 'scpt', 'applescript', 'command', 'tool', 'terminal',
  // Shortcuts and shell redirects
  'lnk', 'url', 'website', 'desktop', 'scf', 'shb', 'shs', 'library-ms', 'search-ms', 'searchconnector-ms',
  'settingcontent-ms', 'rdp', 'webloc', 'inetloc', 'fileloc',
  // macOS and Linux packages, disk images
  'app', 'pkg', 'mpkg', 'dmg', 'iso', 'img', 'vhd', 'vhdx', 'mobileconfig', 'appimage', 'run', 'bin', 'elf', 'deb', 'rpm',
  'snap', 'flatpak', 'flatpakref', 'flatpakrepo', 'apk', 'ipa',
]);

// Folders that macOS launches or installs as a single item.
const revealedFolders = new Set([
  'app', 'pkg', 'mpkg', 'workflow', 'action', 'scptd', 'prefpane', 'saver', 'bundle', 'plugin', 'kext', 'osax', 'service',
]);

const isWindows = path => path.sep === '\\';
const isDoubleSlashed = value => /^[\\/]{2}/.test(value);

function hasUnsafeName(path, value) {
  // eslint-disable-next-line no-control-regex -- This check exists to reject control characters.
  if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) return true;
  if (!isWindows(path)) return false;
  const names = value.replace(/^[a-z]:/i, '');
  return names.includes(':') // alternate data stream
    || names.split(/[\\/]/).some(name => /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i.test(name));
}

function isLocalAbsolute(path, value) {
  if (typeof value !== 'string' || isDoubleSlashed(value) || hasUnsafeName(path, value)) return false;
  if (isWindows(path)) return /^[a-z]:[\\/]/i.test(value);
  // /net automounts remote hosts, /dev and /proc expose devices and open handles.
  return path.isAbsolute(value) && !/^\/(?:dev|proc|net)(?:\/|$)/i.test(path.normalize(value));
}

function isInside(path, root, value) {
  const relative = path.relative(root, value);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function mustReveal(path, value, isFile) {
  // Windows ignores trailing dots and spaces. extname() also misses names such as ".bat".
  const name = path.basename(value).replace(/[. ]+$/, '');
  const dot = name.lastIndexOf('.');
  if (dot < 0) return false;
  const extension = name.slice(dot + 1).toLowerCase();
  // A name ending in a CLSID opens a Windows shell object.
  return /^\{[0-9a-f-]+\}$/.test(extension) || (isFile ? revealedFiles : revealedFolders).has(extension);
}

/** Resolves to the canonical path of a regular file inside the collection, otherwise undefined. */
export async function safeFileInCollection(fs, path, collectionDir, candidatePath) {
  if (![collectionDir, candidatePath].every(value => typeof value === 'string' && path.isAbsolute(value))) return undefined;
  if (hasUnsafeName(path, candidatePath)) return undefined;
  // Resolving an unrelated network path would already contact its server.
  if (isDoubleSlashed(candidatePath) && !isInside(path, collectionDir, candidatePath)) return undefined;
  try {
    const root = await fs.realpath(collectionDir);
    const file = await fs.realpath(candidatePath);
    if (!isInside(path, root, file)) return undefined;
    return (await fs.stat(file)).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}

/** Resolves to `{ path, kind: 'open' | 'reveal' }` for a local file or folder, otherwise undefined. */
export async function safeLocalOpenTarget(fs, path, target) {
  if (!isLocalAbsolute(path, target)) return undefined;
  try {
    const canonical = await fs.realpath(target);
    if (!isLocalAbsolute(path, canonical)) return undefined;
    const stats = await fs.stat(canonical);
    const isFile = stats.isFile();
    if (!isFile && !stats.isDirectory()) return undefined;
    const isExecutable = isFile && !isWindows(path) && (stats.mode & 0o111) !== 0;
    const reveal = isExecutable || [target, canonical].some(value => mustReveal(path, value, isFile));
    return { path: canonical, kind: reveal ? 'reveal' : 'open' };
  } catch {
    return undefined;
  }
}
