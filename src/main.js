import { FileSystemAdapter, FuzzySuggestModal, Notice, Platform, Plugin, TextFileView, TFile } from 'obsidian';
import { autocompletion } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { Decoration, drawSelection, EditorView, hoverTooltip, keymap, lineNumbers, ViewPlugin } from '@codemirror/view';
import { attachmentPath, collectionFiles, contextsFile, emptyCollection, isSavedContext, parseDocument, parseRecord, readContexts, readRecords } from '@plaindo/gtdtxt-core';
import { completionTags, highlightRanges, isGtdTextFile, isListFile, prerequisiteRanges, resolvePrerequisite, tagAtCursor } from './records.js';
import { syntaxDiagnostics } from './diagnostics.js';
import { linkRanges, localPath, webUrl } from './links.js';
import { safeFileInCollection, safeLocalOpenTarget } from './local-open-policy.js';
import { inboxCandidates, nextSyntaxIssue, nextTagOccurrence, tagTokenAt } from './navigation.js';
import { resolveProject } from './project-target.js';
import { readTextFormat, restoreTextFormat, updateLineEndings } from './text-format.js';
import { commitRename } from './rename-commit.js';
import { RenameTagModal } from './rename-modal.js';

const viewType = 'plaindo-gtdtxt-editor';
const followHint = 'Ctrl-click or Command-click to open';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function preserveStoredBom(text, stored) {
  return stored.startsWith('\uFEFF') && !text.startsWith('\uFEFF') ? '\uFEFF' + text : text;
}

function projectRanges(line, file) {
  return highlightRanges(line, file).filter(({ role }) => role === 'project');
}

function rangeAt(ranges, offset) {
  return ranges.find(({ from, to }) => from <= offset && offset <= to);
}

class ListPicker extends FuzzySuggestModal {
  constructor(app, files, openFile) {
    super(app);
    this.files = files;
    this.openFile = openFile;
    this.setPlaceholder('Choose a GTD.txt list or context file in this vault');
  }

  getItems() { return this.files; }
  getItemText(file) { return file.path; }
  onChooseItem(file) { void this.openFile(file); }
}

function decorate(editor, file) {
  const marks = [];
  let lastLine = 0;
  for (const { from, to } of editor.visibleRanges) {
    for (let position = from; position <= to;) {
      const line = editor.state.doc.lineAt(position);
      if (line.number > lastLine) {
        for (const mark of highlightRanges(line.text, file)) {
          const project = mark.role === 'project';
          const attributes = project ? {
            'data-gtdtxt-project': line.text.slice(mark.from, mark.to), title: followHint,
          } : undefined;
          marks.push(Decoration.mark({ class: `gtdtxt-${mark.role}`, attributes })
            .range(line.from + mark.from, line.from + mark.to));
        }
        for (const { from, to, id } of prerequisiteRanges(line.text, file)) {
          marks.push(Decoration.mark({
            class: 'gtdtxt-prerequisite', attributes: { 'data-gtdtxt-prerequisite': id, title: followHint },
          }).range(line.from + from, line.from + to));
        }
        for (const { from, to, kind, value } of linkRanges(line.text, file)) {
          marks.push(Decoration.mark({
            class: 'gtdtxt-link',
            attributes: { 'data-gtdtxt-link': kind, 'data-gtdtxt-target': value, title: followHint },
          }).range(line.from + from, line.from + to));
        }
        for (const { from, to } of syntaxDiagnostics(line.text, file)) {
          marks.push(Decoration.mark({ class: 'gtdtxt-invalid' }).range(line.from + from, line.from + to));
        }
        lastLine = line.number;
      }
      position = line.to + 1;
    }
  }
  return Decoration.set(marks, true);
}

function recordTags(text, file) {
  return parseDocument(text, file).lines.flatMap(({ record }) => record ? [
    ...record.projects.map((tag) => '+' + tag),
    ...record.contexts.map((tag) => '@' + tag),
  ] : []);
}

class GtdEditor extends TextFileView {
  format = readTextFormat('');
  tagCache = new Map();
  replacing = false;

  constructor(leaf, follow, openLink, isRenaming) {
    super(leaf);
    this.follow = follow;
    this.openLink = openLink;
    this.isRenaming = isRenaming;
  }

  getViewType() { return viewType; }
  getDisplayText() { return this.file?.name ?? 'GTD.txt'; }
  getIcon() { return 'list-todo'; }

  async onOpen() {
    this.contentEl.addClass('gtdtxt-editor');
    const fileName = () => this.file?.name;
    const highlighting = ViewPlugin.fromClass(class {
      constructor(view) {
        this.marks = decorate(view, fileName());
      }
      update(update) {
        if (update.docChanged || update.viewportChanged) this.marks = decorate(update.view, fileName());
      }
    }, { decorations: (plugin) => plugin.marks });

    this.extensions = [
      lineNumbers(), EditorView.lineWrapping, drawSelection(), history(),
      EditorState.changeFilter.of(() => this.replacing || !this.isRenaming()),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      highlighting,
      EditorView.domEventHandlers({
        click: (event) => {
          if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return false;
          const target = event.target?.closest?.('[data-gtdtxt-prerequisite], [data-gtdtxt-project], [data-gtdtxt-link]');
          if (!target || !this.file) return false;
          const { gtdtxtPrerequisite, gtdtxtProject, gtdtxtLink, gtdtxtTarget } = target.dataset;
          if (gtdtxtLink) {
            // Only a real user gesture may open something outside the editor.
            if (!event.isTrusted) return false;
            void this.openLink(this.file, gtdtxtLink, gtdtxtTarget);
            return true;
          }
          void this.follow(this.file, gtdtxtPrerequisite ? 'prerequisite' : 'project', gtdtxtPrerequisite ?? gtdtxtProject);
          return true;
        },
      }),
      hoverTooltip((view, position, side) => {
        const line = view.state.doc.lineAt(position);
        const offset = position - line.from;
        const issue = syntaxDiagnostics(line.text, fileName()).find(({ from, to }) =>
          (from < offset || (from === offset && side > 0)) &&
          (offset < to || (offset === to && side < 0)));
        if (!issue) return null;
        return {
          pos: line.from + issue.from,
          end: line.from + issue.to,
          create(editor) {
            const dom = editor.dom.ownerDocument.createElement('div');
            dom.className = 'gtdtxt-diagnostic';
            dom.textContent = issue.message;
            return { dom };
          },
        };
      }),
      autocompletion({
        override: [(context) => this.complete(context)],
        optionClass: (option) => option.label.startsWith('+') ? 'gtdtxt-project' : 'gtdtxt-context',
      }),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || this.replacing) return;
        updateLineEndings(this.format, update.changes, update.startState.doc);
        this.requestSave();
      }),
    ];
    this.editor = new EditorView({
      state: EditorState.create({ doc: this.format.text, extensions: this.extensions }),
      parent: this.contentEl,
    });
  }

  getViewData() {
    return restoreTextFormat(this.format, this.editor?.state.doc.toString() ?? this.format.text);
  }

  setViewData(data, clear) {
    this.format = readTextFormat(data);
    if (!this.editor) return;
    if (clear) {
      this.tagCache.clear();
      this.editor.setState(EditorState.create({ doc: this.format.text, extensions: this.extensions }));
    } else if (this.editor.state.doc.toString() !== this.format.text) {
      this.replacing = true;
      try {
        this.editor.dispatch({ changes: { from: 0, to: this.editor.state.doc.length, insert: this.format.text } });
      } finally {
        this.replacing = false;
      }
    }
  }

  clear() { this.setViewData('', true); }

  async onClose() {
    this.editor?.destroy();
  }

  cursorLink(kind) {
    const state = this.editor?.state;
    if (!state || !this.file) return null;
    const position = state.selection.main.head;
    const line = state.doc.lineAt(position);
    const offset = position - line.from;
    if (kind === 'prerequisite') {
      return rangeAt(prerequisiteRanges(line.text, this.file.name), offset)?.id ?? null;
    }
    const project = rangeAt(projectRanges(line.text, this.file.name), offset);
    return project ? line.text.slice(project.from, project.to) : null;
  }

  cursorIssue() {
    const state = this.editor?.state;
    if (!state || !this.file) return null;
    const position = state.selection.main.head;
    const line = state.doc.lineAt(position);
    return rangeAt(syntaxDiagnostics(line.text, this.file.name), position - line.from)?.message ?? null;
  }

  cursorTag() {
    const state = this.editor?.state;
    if (!state) return null;
    const position = state.selection.main.head;
    const line = state.doc.lineAt(position);
    const tag = tagAtCursor(line.text, position - line.from);
    return tag ? line.text.slice(tag.from, tag.to) : null;
  }

  cursorTagToken() {
    const state = this.editor?.state;
    if (!state || !this.file || !isListFile(this.file.name)) return null;
    const position = state.selection.main.head;
    const line = state.doc.lineAt(position);
    return tagTokenAt(line.text, position - line.from);
  }

  selectNextIssue() {
    const { doc, selection } = this.editor.state;
    const issue = nextSyntaxIssue(doc.toString(), this.file.name, selection.main.head);
    if (issue) this.selectRange(issue.from, issue.to);
    else new Notice(this.cursorIssue() ? 'No other syntax issues in this list.' : 'No syntax issues in this list.');
  }

  selectNextTag(tag) {
    const { doc, selection } = this.editor.state;
    const occurrence = nextTagOccurrence(doc.toString(), tag, selection.main.head);
    if (occurrence) this.selectRange(occurrence.from, occurrence.to);
    else new Notice(`No other occurrence of ${tag} in this list.`);
  }

  selectRange(from, to) {
    this.editor.dispatch({
      selection: { anchor: from, head: to },
      effects: EditorView.scrollIntoView(from, { y: 'center' }),
    });
    this.editor.focus();
  }

  selectRecord(row, kind, value) {
    const editor = this.editor;
    const doc = editor?.state.doc;
    if (!doc || row.line >= doc.lines) return false;
    const line = doc.line(row.line + 1);
    const record = parseRecord(line.text, row.file);
    const currentRow = { ...row, record };
    const resolution = kind === 'project' ? resolveProject : resolvePrerequisite;
    if (!record || !resolution([currentRow], value).row) return false;
    this.selectRange(line.from, line.to);
    return true;
  }

  async complete(context) {
    const file = this.file;
    if (!file || !isListFile(file.name)) return null;
    const line = context.state.doc.lineAt(context.pos);
    const tag = tagAtCursor(line.text, context.pos - line.from);
    if (!tag) return null;

    const from = line.from + tag.from;
    const to = line.from + tag.to;
    const doc = context.state.doc;
    const currentTags = recordTags(doc.sliceString(0, from) + doc.sliceString(to), file.name);
    const siblingTags = await this.readSiblingTags(file);
    if (context.aborted || this.file !== file) return null;

    const options = completionTags([...currentTags, ...siblingTags], tag.prefix);
    return options.length ? {
      from,
      to,
      filter: false,
      options: options.map((label) => ({ label })),
    } : null;
  }

  async readSiblingTags(currentFile) {
    const folder = currentFile.parent;
    if (!folder) return [];
    const prefix = folder.isRoot() ? '' : folder.path + '/';
    const files = [...collectionFiles, contextsFile].filter((name) => name !== currentFile.name);
    const results = await Promise.all(files.map(async (name) => {
      const path = prefix + name;
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) {
        this.tagCache.delete(path);
        return [];
      }
      let text;
      try { text = await this.app.vault.cachedRead(file); }
      catch { return []; }
      const cached = this.tagCache.get(path);
      if (cached?.text === text) return cached.tags;
      const tags = name === contextsFile ? readContexts(text).map((tag) => '@' + tag) : recordTags(text, name);
      this.tagCache.set(path, { text, tags });
      return tags;
    }));
    return results.flat();
  }
}

export default class GtdTxtPlugin extends Plugin {
  renaming = false;

  onload() {
    this.registerView(viewType, (leaf) => new GtdEditor(leaf,
      (file, kind, value) => this.followLink(file, kind, value),
      (file, kind, value) => this.openLink(file, kind, value), () => this.renaming));
    this.addCommand({
      id: 'open-list',
      name: 'Open GTD.txt list',
      callback: () => {
        const files = this.app.vault.getFiles().filter((file) => isGtdTextFile(file.name));
        if (!files.length) {
          new Notice('No GTD.txt lists or context files found in this vault.');
          return;
        }
        new ListPicker(this.app, files, (file) => this.openList(file)).open();
      },
    });
    this.addCommand({
      id: 'open-inbox',
      name: 'Open Inbox',
      callback: () => {
        const active = this.app.workspace.getActiveViewOfType(GtdEditor)?.file;
        const inboxes = inboxCandidates(this.app.vault.getFiles(), active?.path);
        if (!inboxes.length) {
          new Notice(active ? `No inbox.txt found beside ${active.path}. Use “Open GTD.txt list” to choose another collection.` :
            'No inbox.txt found in this vault.');
        } else if (inboxes.length === 1) void this.openList(inboxes[0]);
        else new ListPicker(this.app, inboxes, (file) => this.openList(file)).open();
      },
    });
    this.addCommand({
      id: 'next-syntax-issue',
      name: 'Go to next syntax issue',
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(GtdEditor);
        if (!view?.editor || !view.file || !isListFile(view.file.name)) return false;
        if (!checking) view.selectNextIssue();
        return true;
      },
    });
    this.addCommand({
      id: 'find-next-tag',
      name: 'Find next occurrence of tag',
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(GtdEditor);
        const tag = view?.cursorTagToken();
        if (!tag) return false;
        if (!checking) view.selectNextTag(tag);
        return true;
      },
    });
    for (const [kind, name] of [['prerequisite', 'Go to prerequisite'], ['project', 'Go to project']]) {
      this.addCommand({
        id: `go-to-${kind}`,
        name,
        checkCallback: (checking) => {
          const view = this.app.workspace.getActiveViewOfType(GtdEditor);
          const value = view?.cursorLink(kind);
          if (!value) return false;
          if (!checking) void this.followLink(view.file, kind, value);
          return true;
        },
      });
    }
    this.addCommand({
      id: 'show-syntax-issue',
      name: 'Show syntax issue at cursor',
      checkCallback: (checking) => {
        const message = this.app.workspace.getActiveViewOfType(GtdEditor)?.cursorIssue();
        if (!message) return false;
        if (!checking) new Notice(message);
        return true;
      },
    });
    this.addCommand({
      id: 'rename-tag',
      name: 'Rename tag in collection',
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(GtdEditor);
        if (!view?.file || !isListFile(view.file.name) || this.renaming) return false;
        if (!checking) void this.openRename(view.file, view.cursorTag());
        return true;
      },
    });
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || !isGtdTextFile(file.name)) return;
      menu.addItem((item) => item.setTitle('Open as GTD.txt').setIcon('list-todo')
        .onClick(() => this.openList(file)));
    }));
  }

  collectionFiles(folder, includeContexts = false) {
    return folder.children.filter((file) => file instanceof TFile &&
      (isListFile(file.name) || (includeContexts && file.name === contextsFile)));
  }

  editorFor(file) {
    const view = this.findOpenList(file)?.view;
    return view instanceof GtdEditor ? view : undefined;
  }

  async readRenameText(file) {
    // Vault.read strips the BOM, while Vault.process passes it through.
    return utf8.decode(await this.app.vault.readBinary(file));
  }

  async openRename(source, selected) {
    const folder = source.parent;
    if (!folder) return;
    const files = this.collectionFiles(folder, true);
    try {
      const snapshot = Object.fromEntries(await Promise.all(files.map(async (file) => {
        const stored = await this.readRenameText(file);
        const text = this.editorFor(file)?.getViewData() ?? stored;
        return [file.name, preserveStoredBom(text, stored)];
      })));
      const records = readRecords({ ...emptyCollection(), ...snapshot });
      const catalog = readContexts(snapshot[contextsFile] ?? '').map((tag) => '@' + tag);
      const tags = [...new Set([...records.flatMap(({ record }) => [
        ...record.projects.map((tag) => '+' + tag),
        ...record.contexts.filter(isSavedContext).map((tag) => '@' + tag),
      ]), ...catalog])].sort((a, b) => a.localeCompare(b));
      if (!tags.length) {
        new Notice('This collection has no project tags or reusable contexts to rename.');
        return;
      }
      new RenameTagModal(this.app, snapshot, tags, tags.includes(selected) ? selected : tags[0],
        (changes) => this.applyRename(folder, files, snapshot, changes)).open();
    } catch (error) {
      console.error('GTD-txt: could not prepare tag rename', error);
      new Notice('Could not read all lists in this GTD.txt collection.');
    }
  }

  async applyRename(folder, files, snapshot, changes) {
    if (this.renaming) throw new Error('Another tag rename is already in progress.');
    this.renaming = true;
    const vault = this.app.vault;
    const byName = new Map(files.map((file) => [file.name, file]));
    const changed = () => new Error('The collection changed or still has edits saving. Try again after saving, or reopen the preview.');
    try {
      const current = this.collectionFiles(folder, true);
      if (current.length !== files.length || current.some((file) => byName.get(file.name) !== file)) throw changed();
      await Promise.all(files.map(async (file) => {
        const expected = snapshot[file.name];
        const stored = await this.readRenameText(file);
        const editorText = this.editorFor(file)?.getViewData();
        if (stored !== expected || (editorText !== undefined && preserveStoredBom(editorText, stored) !== expected)) {
          throw changed();
        }
      }));

      const write = async (name, expected, replacement) => {
        const file = byName.get(name);
        if (file.parent !== folder || file.name !== name) throw changed();
        await vault.process(file, (content) => {
          if (content !== expected) throw changed();
          return replacement;
        });
      };
      await commitRename(changes, write);
      for (const { name, before, after } of changes) {
        const view = this.editorFor(byName.get(name));
        if (!view) continue;
        const text = preserveStoredBom(view.getViewData(), before);
        if (text !== before && text !== after) continue;
        view.data = after;
        view.setViewData(after, false);
      }
    } finally {
      this.renaming = false;
    }
  }

  async followLink(source, kind, value) {
    if (!source.parent) return;
    const files = this.collectionFiles(source.parent);
    const collection = emptyCollection();
    try {
      await Promise.all(files.map(async (file) => {
        collection[file.name] = this.editorFor(file)?.getViewData() ?? await this.app.vault.cachedRead(file);
      }));
    } catch (error) {
      console.error('GTD-txt: could not read the collection', error);
      new Notice('Could not read all lists in this GTD.txt collection.');
      return;
    }
    const resolution = kind === 'project' ? resolveProject : resolvePrerequisite;
    const { row, reason } = resolution(readRecords(collection), value);
    if (!row) {
      new Notice(reason === 'ambiguous' ? `More than one record matches ${value}, or its identity is ambiguous.` :
        `No ${kind} matching ${value} was found in this collection.`);
      return;
    }
    const file = files.find((candidate) => candidate.name === row.file);
    if (!file) return;
    const view = await this.openList(file);
    if (view && !view.selectRecord(row, kind, value)) {
      new Notice('The target record changed. Follow the link again.');
    }
  }

  async openLink(source, kind, value) {
    try {
      if (kind === 'url') await this.openWebLink(value);
      else if (kind === 'file') await this.openCollectionFile(source, value);
      else await this.openLocalPath(value);
    } catch (error) {
      console.error('GTD-txt: could not open link', error);
      new Notice(`Could not open ${kind === 'url' ? value : `${kind}:${value}`}.`);
    }
  }

  async openWebLink(value) {
    const url = webUrl(value);
    if (!url) {
      new Notice(`${value} is not a valid http or https address.`);
      return;
    }
    // window.require keeps the desktop modules supplied by Obsidian out of the bundle.
    await window.require('electron').shell.openExternal(url);
  }

  async openCollectionFile(source, value) {
    const path = attachmentPath(value);
    if (path === undefined || !source.parent) {
      new Notice(`file:${value} is not a valid file link inside this GTD.txt collection.`);
      return;
    }
    const prefix = source.parent.isRoot() ? '' : source.parent.path + '/';
    const file = this.app.vault.getAbstractFileByPath(prefix + path);
    if (!(file instanceof TFile)) {
      new Notice(`No file ${path} was found in this collection.`);
      return;
    }
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) {
      new Notice('File links can only be opened from a vault stored on this computer.');
      return;
    }
    const fs = window.require('fs').promises;
    const nativePath = window.require('path');
    const vaultDir = adapter.getBasePath();
    const candidate = nativePath.join(vaultDir, file.path);
    // A linked collection folder can itself lead out of the vault, so check both.
    const canonical = await safeFileInCollection(fs, nativePath, nativePath.join(vaultDir, source.parent.path), candidate);
    if (!canonical || !await safeFileInCollection(fs, nativePath, vaultDir, canonical)) {
      new Notice(`${path} is unavailable or leads outside this collection or vault, and was not opened.`);
      return;
    }
    // Obsidian passes unsupported file types to the system app, so programs and scripts must not reach openFile.
    const target = await safeLocalOpenTarget(fs, nativePath, candidate);
    if (target?.path !== canonical) {
      new Notice(`${path} could not be confirmed as a local file and was not opened.`);
      return;
    }
    if (target.kind !== 'open') {
      this.revealTarget(target.path);
      return;
    }
    const leaf = this.app.workspace.getLeaf('tab');
    try {
      await leaf.openFile(file);
    } finally {
      // Obsidian can hand unsupported file types to the system app and leave the new tab empty.
      if (leaf.view.getViewType() === 'empty') leaf.detach();
    }
  }

  async openLocalPath(value) {
    const path = localPath(value, Platform.isWin);
    if (!path) {
      new Notice(`path:${value} is not a valid absolute local path on this computer.`);
      return;
    }
    const target = await safeLocalOpenTarget(window.require('fs').promises, window.require('path'), path);
    if (!target) {
      new Notice(`${path} was not opened. It is missing, inaccessible, on a network location, or not a regular file or folder.`);
      return;
    }
    if (target.kind !== 'open') {
      this.revealTarget(target.path);
      return;
    }
    const failure = await window.require('electron').shell.openPath(target.path);
    if (failure) throw new Error(failure);
  }

  revealTarget(path) {
    window.require('electron').shell.showItemInFolder(path);
    new Notice(`${path} can run code or redirect elsewhere, so it was shown in its folder instead of opened.`);
  }

  findOpenList(file) {
    return this.app.workspace.getLeavesOfType(viewType).find((leaf) => leaf.getViewState().state?.file === file.path);
  }

  async openList(file) {
    try {
      const workspace = this.app.workspace;
      const existing = this.findOpenList(file);
      const leaf = existing ?? workspace.getLeaf('tab');
      if (!existing) await leaf.setViewState({ type: viewType, state: { file: file.path }, active: true });
      await workspace.revealLeaf(leaf);
      workspace.setActiveLeaf(leaf, { focus: true });
      return leaf.view instanceof GtdEditor ? leaf.view : undefined;
    } catch (error) {
      console.error('GTD-txt: could not open list', error);
      new Notice(`Could not open ${file.name}.`);
    }
  }
}
