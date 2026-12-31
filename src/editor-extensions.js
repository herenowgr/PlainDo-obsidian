import { TFile } from 'obsidian';
import { autocompletion } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { Decoration, drawSelection, EditorView, hoverTooltip, keymap, lineNumbers, ViewPlugin } from '@codemirror/view';
import { collectionFiles, contextsFile, parseDocument, readContexts } from '@plaindo/gtdtxt-core';
import { completionTags, highlightRanges, isListFile, prerequisiteRanges, tagAtCursor } from './records.js';
import { syntaxDiagnostics } from './diagnostics.js';
import { linkRanges } from './links.js';

const followHint = 'Ctrl-click or Command-click to open';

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

async function complete(view, context) {
  const file = view.file;
  if (!file || !isListFile(file.name)) return null;
  const line = context.state.doc.lineAt(context.pos);
  const tag = tagAtCursor(line.text, context.pos - line.from);
  if (!tag) return null;

  const from = line.from + tag.from;
  const to = line.from + tag.to;
  const doc = context.state.doc;
  const currentTags = recordTags(doc.sliceString(0, from) + doc.sliceString(to), file.name);
  const siblingTags = await readSiblingTags(view, file);
  if (context.aborted || view.file !== file) return null;

  const options = completionTags([...currentTags, ...siblingTags], tag.prefix);
  return options.length ? {
    from,
    to,
    filter: false,
    options: options.map((label) => ({ label })),
  } : null;
}

async function readSiblingTags(view, currentFile) {
  const folder = currentFile.parent;
  if (!folder) return [];
  const prefix = folder.isRoot() ? '' : folder.path + '/';
  const files = [...collectionFiles, contextsFile].filter((name) => name !== currentFile.name);
  const results = await Promise.all(files.map(async (name) => {
    const path = prefix + name;
    const file = view.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      view.tagCache.delete(path);
      return [];
    }
    let text;
    try { text = await view.app.vault.cachedRead(file); }
    catch { return []; }
    const cached = view.tagCache.get(path);
    if (cached?.text === text) return cached.tags;
    const tags = name === contextsFile ? readContexts(text).map((tag) => '@' + tag) : recordTags(text, name);
    view.tagCache.set(path, { text, tags });
    return tags;
  }));
  return results.flat();
}

export function editorExtensions(view) {
  const fileName = () => view.file?.name;
  const highlighting = ViewPlugin.fromClass(class {
    constructor(view) {
      this.marks = decorate(view, fileName());
    }
    update(update) {
      if (update.docChanged || update.viewportChanged) this.marks = decorate(update.view, fileName());
    }
  }, { decorations: (plugin) => plugin.marks });

  return [
    lineNumbers(), EditorView.lineWrapping, drawSelection(), history(),
    EditorState.changeFilter.of(() => view.replacing || !view.isRenaming()),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    highlighting,
    EditorView.domEventHandlers({
      click: (event) => {
        if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return false;
        const target = event.target?.closest?.('[data-gtdtxt-prerequisite], [data-gtdtxt-project], [data-gtdtxt-link]');
        if (!target || !view.file) return false;
        const { gtdtxtPrerequisite, gtdtxtProject, gtdtxtLink, gtdtxtTarget } = target.dataset;
        if (gtdtxtLink) {
          // Only a real user gesture may open something outside the editor.
          if (!event.isTrusted) return false;
          void view.openLink(view.file, gtdtxtLink, gtdtxtTarget);
          return true;
        }
        void view.follow(view.file, gtdtxtPrerequisite ? 'prerequisite' : 'project', gtdtxtPrerequisite ?? gtdtxtProject);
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
      override: [(context) => complete(view, context)],
      optionClass: (option) => option.label.startsWith('+') ? 'gtdtxt-project' : 'gtdtxt-context',
    }),
  ];
}
