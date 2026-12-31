import { FileSystemAdapter, FuzzySuggestModal, Notice, Platform, Plugin, TFile } from 'obsidian';
import { attachmentPath, contextsFile, emptyCollection, isSavedContext, readContexts, readRecords } from '@plaindo/gtdtxt-core';
import { isGtdTextFile, isListFile, resolvePrerequisite } from './records.js';
import { localPath, webUrl } from './links.js';
import { safeFileInCollection, safeLocalOpenTarget } from './local-open-policy.js';
import { inboxCandidates } from './navigation.js';
import { resolveProject } from './project-target.js';
import { commitRename } from './rename-commit.js';
import { RenameTagModal } from './rename-modal.js';
import { GtdEditor, viewType } from './editor-view.js';

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function preserveStoredBom(text, stored) {
  return stored.startsWith('\uFEFF') && !text.startsWith('\uFEFF') ? '\uFEFF' + text : text;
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
