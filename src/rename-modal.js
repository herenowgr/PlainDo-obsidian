import { Modal, Notice } from 'obsidian';
import { planTagRename } from './tag-rename.js';

export class RenameTagModal extends Modal {
  constructor(app, snapshot, tags, selected, commit) {
    super(app);
    this.snapshot = snapshot;
    this.tags = tags;
    this.selected = selected;
    this.commit = commit;
  }

  onOpen() {
    this.titleEl.setText('Rename tag in collection');
    this.contentEl.addClass('gtdtxt-rename');

    const sourceLabel = this.contentEl.createEl('label', { cls: 'gtdtxt-rename-field', text: 'Current tag' });
    const source = sourceLabel.createEl('select', { cls: 'dropdown' });
    for (const tag of this.tags) source.createEl('option', { text: tag }).value = tag;
    source.value = this.selected;

    const targetLabel = this.contentEl.createEl('label', { cls: 'gtdtxt-rename-field', text: 'New tag' });
    const target = targetLabel.createEl('input', { type: 'text', attr: { spellcheck: 'false' } });
    const summary = this.contentEl.createEl('p', { cls: 'gtdtxt-rename-summary', attr: { 'aria-live': 'polite' } });
    const preview = this.contentEl.createDiv('gtdtxt-rename-preview');
    const buttons = this.contentEl.createDiv('modal-button-container');
    const cancel = buttons.createEl('button', { text: 'Cancel' });
    const apply = buttons.createEl('button', { cls: 'mod-cta', text: 'Rename tag' });

    let plan;
    const showPreview = () => {
      preview.empty();
      plan = target.value ? planTagRename(this.snapshot, source.value, target.value) : null;
      apply.disabled = !plan?.changes?.length;
      if (!plan?.changes?.length) {
        summary.setText(plan?.error ?? 'Enter the new tag to preview the changes.');
        return;
      }

      const count = plan.changes.reduce((total, change) => total + change.count, 0);
      summary.setText(`${count} ${count === 1 ? 'occurrence' : 'occurrences'} in ${plan.changes.length} ${plan.changes.length === 1 ? 'file' : 'files'}.`);
      preview.dataset.kind = source.value.startsWith('+') ? 'project' : 'context';
      for (const { name, lines } of plan.changes) {
        const group = preview.createEl('details');
        group.open = true;
        group.createEl('summary', { text: name });
        for (const { number, before, after } of lines) {
          const change = group.createDiv('gtdtxt-rename-change');
          change.createEl('div', { cls: 'gtdtxt-rename-line', text: `Line ${number}` });
          change.createEl('code', { cls: 'gtdtxt-rename-before', text: before, attr: { 'aria-label': 'Before' } });
          change.createEl('code', { cls: 'gtdtxt-rename-after', text: after, attr: { 'aria-label': 'After' } });
        }
      }
    };

    const resetInput = () => {
      target.value = '';
      target.placeholder = source.value;
      showPreview();
    };
    source.addEventListener('change', resetInput);
    target.addEventListener('input', showPreview);
    cancel.addEventListener('click', () => this.close());
    apply.addEventListener('click', async () => {
      const reviewed = plan;
      if (!reviewed?.changes?.length || apply.disabled) return;
      source.disabled = target.disabled = cancel.disabled = apply.disabled = true;
      summary.setText('Renaming tag…');
      try {
        await this.commit(reviewed.changes);
        new Notice(`Renamed ${source.value} to ${reviewed.to}.`);
        this.close();
      } catch (error) {
        const unrestored = error.unrestored ?? [];
        summary.setText(unrestored.length ? `Could not restore ${unrestored.join(', ')}. Review those files before retrying.` :
          error.cause?.message ?? error.message);
        source.disabled = target.disabled = cancel.disabled = false;
        apply.disabled = unrestored.length > 0;
      }
    });

    resetInput();
    target.focus();
  }

  onClose() { this.contentEl.empty(); }
}
