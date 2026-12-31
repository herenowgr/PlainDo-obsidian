import { Notice, TextFileView } from 'obsidian';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { parseRecord } from '@plaindo/gtdtxt-core';
import { syntaxDiagnostics } from './diagnostics.js';
import { editorExtensions } from './editor-extensions.js';
import { nextSyntaxIssue, nextTagOccurrence, tagTokenAt } from './navigation.js';
import { resolveProject } from './project-target.js';
import { highlightRanges, isListFile, prerequisiteRanges, resolvePrerequisite, tagAtCursor } from './records.js';
import { readTextFormat, restoreTextFormat, updateLineEndings } from './text-format.js';

function projectRanges(line, file) {
  return highlightRanges(line, file).filter(({ role }) => role === 'project');
}

function rangeAt(ranges, offset) {
  return ranges.find(({ from, to }) => from <= offset && offset <= to);
}

export const viewType = 'plaindo-gtdtxt-editor';

export class GtdEditor extends TextFileView {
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
    this.extensions = [
      ...editorExtensions(this),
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
}
