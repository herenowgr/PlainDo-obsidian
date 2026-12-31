import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Obsidian supplies these modules at runtime. Keep the host stubs at the view boundary.
const modules = {
  obsidian: `
    export class Plugin {
      registerView(type, create) { this.viewType = type; this.createView = create; }
      addCommand() {}
      registerEvent() {}
    }
    export class TextFileView {
      constructor(leaf) { this.contentEl = { addClass() {} }; this.leaf = leaf; }
      requestSave() { this.leaf.save(this.getViewData()); }
    }
    export class Notice { constructor(message) { throw new Error(message); } }
    export class FuzzySuggestModal {}
    export class Modal {}
    export class TFile {}
    export class FileSystemAdapter {}
    export const Platform = {};
  `,
  '@codemirror/autocomplete': 'export const autocompletion = () => null;',
  '@codemirror/commands': 'export const defaultKeymap = [], historyKeymap = [], history = () => null;',
  '@codemirror/state': `
    export const EditorState = {
      changeFilter: { of: () => null },
      create({ doc: text, extensions }) {
        return {
          doc: {
            length: text.length,
            toString: () => text,
            lineAt: (pos) => ({ number: text.slice(0, pos).split('\\n').length }),
          },
          selection: { main: { anchor: 0, head: 0 } },
          extensions,
        };
      },
    };
  `,
  '@codemirror/view': `
    import { EditorState } from '@codemirror/state';
    export const Decoration = {}, ViewPlugin = { fromClass: () => null }, keymap = { of: () => null };
    export const drawSelection = () => null, hoverTooltip = () => null, lineNumbers = () => null;
    export class EditorView {
      static domEventHandlers() {}
      static scrollIntoView() {}
      static updateListener = { of: (update) => update };
      constructor({ state }) { this.state = state; }
      setState(state) { this.state = state; }
      focus() { this.focused = true; }
      destroy() { this.destroyed = true; }
      dispatch({ changes, selection }) {
        if (selection) this.state.selection.main = selection;
        if (!changes) return;
        const startState = this.state;
        const { from, to = from, insert } = changes;
        const { extensions, doc } = startState;
        const text = doc.toString();
        this.setState(EditorState.create({ doc: text.slice(0, from) + insert + text.slice(to), extensions }));
        const iterChanges = (visit) => visit(from, to, from, from + insert.length, { lines: insert.split('\\n').length });
        extensions.find((extension) => typeof extension === 'function')({
          docChanged: true, startState, changes: { iterChanges },
        });
      }
    }
  `,
};

test('the registered editor saves mixed endings and BOM, then closes and reopens cleanly', async () => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (!Object.hasOwn(modules, specifier)) return next(specifier, context);
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(modules[specifier]) };
    },
  });
  let Plugin;
  try {
    ({ default: Plugin } = await import('../src/main.js'));
  } finally {
    hooks.deregister();
  }
  const plugin = new Plugin();
  const file = { name: 'inbox.txt', path: 'inbox.txt' };
  let stored = '\uFEFFAlpha\r\nBeta\nGamma\rDelta';
  let leaf;
  const saves = [];
  plugin.app = { workspace: {
    on() {},
    getLeavesOfType: (type) => leaf?.view.getViewType() === type ? [leaf] : [],
    getLeaf: () => ({
      async setViewState({ type, state }) {
        assert.equal(type, 'plaindo-gtdtxt-editor');
        assert.equal(state.file, file.path);
        this.view = plugin.createView(this);
        this.view.file = file;
        await this.view.onOpen();
        this.view.setViewData(stored, true);
        this.getViewState = () => ({ state });
        leaf = this;
      },
      save(text) { saves.push(Buffer.from(text)); stored = text; },
    }),
    async revealLeaf(active) { assert.equal(active, leaf); },
    setActiveLeaf(active, options) { assert.equal(active, leaf); assert.deepEqual(options, { focus: true }); },
  } };
  plugin.onload();
  assert.equal(plugin.viewType, 'plaindo-gtdtxt-editor');
  const view = await plugin.openList(file);
  assert.equal(view.editor.state.doc.toString(), 'Alpha\nBeta\nGamma\nDelta');
  assert.equal(await plugin.openList(file), view);
  view.editor.dispatch({ changes: { from: 6, insert: 'New\n' } });
  view.selectRange(6, 9);
  assert.deepEqual(view.editor.state.selection.main, { anchor: 6, head: 9 });
  assert.equal(view.editor.focused, true);
  const expected = Buffer.from('\uFEFFAlpha\r\nNew\r\nBeta\nGamma\rDelta');
  assert.deepEqual(saves, [expected]);
  await view.onClose();
  assert.equal(view.editor.destroyed, true);
  leaf = undefined;

  const reopened = await plugin.openList(file);
  assert.notEqual(reopened, view);
  assert.deepEqual(Buffer.from(reopened.getViewData()), expected);
  assert.deepEqual(reopened.editor.state.selection.main, { anchor: 0, head: 0 });
  assert.equal(reopened.editor.focused, undefined);
  assert.deepEqual(saves, [expected]);
  await reopened.onClose();
});
