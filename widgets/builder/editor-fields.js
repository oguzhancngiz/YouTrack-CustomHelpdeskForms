/*
 * Copyright 2026 Codeo
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
/**
 * Editor: the Fields section. A palette with everything that can be added, and one row per field. A row shows the
 * field in short; it opens to its label, "Saved to", input, Required, options and details.
 *
 * `ed` is the editor state from view-editor.js:
 *   { app, draft, meta: WeakMap, catalog: { fields, tags, loading, error }, published, destroyed,
 *     removed: { field, index } | null (the field that was removed last, for Undo),
 *     changed(), refreshErrors(), stampTag(restTag), isStamped(restTag) }
 */
import {
  h, button, icon, iconButton, notice, textField, selectField, toggle, errorSlot, announce, uid,
  setUnavailable, keepFocus, keepInView, errorText, put
} from './ui.js';
import {
  INPUT_LABELS, KIND_LABELS, inputLabel, typeLabel, isOptionInput, isTextInput, usesPlaceholder, allowedInputs,
  targetLabel, targetValue, findTag, savedText, ownMessage, findTargetField, lostField, keyFromLabel, uniqueKey,
  namesOutside, archivedNames, quoted, conditionText, writtenIn
} from './model.js';
import { boxProblem, emailLabelPlace } from './online-form.js';
import { savingFields } from './label-fields.js';
import { formFieldShows } from './form-field.js';

const FormCore = window.FormCore;
const LIMITS = FormCore.LIMITS;

// What the palette offers besides the project's custom fields. Labels of new fields are in the form's language.
const NEW_LABEL = { en: 'New field', tr: 'Yeni alan', de: 'Neues Feld' };
const FIRST_LABELS = { date: { en: 'Date', tr: 'Tarih', de: 'Datum' }, tel: { en: 'Phone number', tr: 'Telefon numarası', de: 'Telefonnummer' } };
const NEW_OPTIONS = { en: ['Option 1', 'Option 2'], tr: ['Seçenek 1', 'Seçenek 2'], de: ['Option 1', 'Option 2'] };
const TICKET_ITEMS = [
  { id: 'email', name: 'Email address', input: 'email', kind: 'email', required: true, label: { en: 'Your email address', tr: 'E-posta adresiniz', de: 'Ihre E-Mail-Adresse' } },
  { id: 'summary', name: 'Ticket summary', input: 'text', kind: 'summary', required: true, label: { en: 'Subject', tr: 'Konu', de: 'Betreff' } },
  { id: 'description', name: 'Ticket description', input: 'textarea', kind: 'description', label: { en: 'Message', tr: 'Mesajınız', de: 'Nachricht' } }
];
const BASIC_ITEMS = ['text', 'textarea', 'select', 'radio', 'multiselect', 'checkbox', 'number', 'date', 'tel']
  .map((input) => ({ id: input, name: inputLabel(input), input, kind: 'line', label: FIRST_LABELS[input] || NEW_LABEL }));

// ------------------------------------------------------------------ state helpers

export function fieldMeta(ed, field) {
  let m = ed.meta.get(field);
  if (!m) {
    m = {
      uid: uid('fld'), expanded: false, ownMax: 0, optionsText: '', autoKey: true, note: '', noteKind: 'info', seq: 0,
      // "Saved to" (see changeTarget): the field before this choice, a tag choice that waits, the running change,
      // a tag request in progress, whether the last pick came from the pointer
      before: null, pending: null, applying: null, busy: false, pointerPick: false
    };
    ed.meta.set(field, m);
  }
  return m;
}

function projectFieldFor(ed, target) {
  return findTargetField(ed.catalog.fields, target);
}

function catalogTag(ed, ref) {
  if (!ref || !ed.catalog.tags) return null;
  return findTag(ref, ed.catalog.tags, ed.app.api.tagOwner);
}

function takenKeys(ed, except) {
  return new Set(ed.draft.fields.filter((f) => f !== except).map((f) => f.key));
}

function emailFieldCount(ed) {
  return ed.draft.fields.filter((f) => f.target && f.target.kind === 'email').length;
}

/**
 * Changes the input. A maximum length that the admin chose stays, except where it could cut off every valid value (an
 * email address, a link, a phone number) or is more than the new input takes; it comes back with the next input that
 * takes it, because the arrow keys pass over other inputs on the way.
 */
function setInput(field, input, m) {
  if (field.maxLength && field.maxLength !== FormCore.defaultMaxLength(field.input, field.target)) m.ownMax = field.maxLength;
  delete field.maxLength;
  field.input = input;
  if (m.ownMax && isTextInput(input) && !FormCore.MIN_LENGTH[input] && m.ownMax <= FormCore.longestMaxLength(input)) {
    field.maxLength = m.ownMax;
  }
}

/** The values of a list field as options for the form, at most LIMITS.options of them, and what to tell about it. */
function optionsFrom(pf) {
  const options = pf.values.slice(0, LIMITS.options);
  return {
    options,
    note: options.length < pf.values.length
      ? 'A form can offer ' + LIMITS.options + ' options, so only the first ' + LIMITS.options + ' of the ' + pf.values.length + ' values of "' + pf.name + '" were added.'
      : ''
  };
}

/**
 * Whether the options of a field mean nothing in the list field `pf` it is now saved to: there are none, they are the
 * ones every new list starts with, they are the values of the list field it was saved to before, or none of them
 * exists there. Options that the admin typed and that partly fit stay (the row then names the wrong ones).
 */
function optionsAreStale(field, pf, previousPf) {
  const options = (field.options || []).filter(Boolean);
  if (!options.length) return true;
  const outside = namesOutside(options, pf);
  if (!outside.length) return false;
  if (outside.length === options.length) return true;
  return !!previousPf && previousPf !== pf && previousPf.bundle && !namesOutside(options, previousPf).length;
}

/**
 * Fills the options from the list field that the field is saved to when the present ones do not belong to it. Returns
 * what to tell about it: { text, cut }, `cut` when the form cannot offer all values.
 */
function matchOptions(ed, field, previous) {
  const pf = projectFieldFor(ed, field.target);
  if (!pf || !pf.bundle || !isOptionInput(field.input) || !pf.values.length) return { text: '', cut: false };
  if (!optionsAreStale(field, pf, projectFieldFor(ed, previous))) return { text: '', cut: false };
  const from = optionsFrom(pf);
  field.options = from.options;
  return { text: from.note || 'The options are now the values of "' + pf.name + '".', cut: !!from.note };
}

function setOptionsNote(m, told, before = '') {
  m.note = [before, told.text].filter(Boolean).join(' ');
  m.noteKind = told.cut ? 'warning' : 'info';
}

/** The label as on the form. Error texts call a field without a label 'Field 3', too. */
function headingText(field, index) {
  return field.label.trim() || 'Field ' + (index + 1) + ' (no label)';
}

// ------------------------------------------------------------------ section

/**
 * The Fields section: the rows, and everything that can be added. With enough room that stands at the left, like in
 * YouTrack's own form designer; otherwise right below the rows, where a new field appears.
 */
export function fieldsSection(ed) {
  const add = button('Add field', { id: 'hf-add-field', className: 'hf-add-below', onClick: () => addItem(ed, BASIC_ITEMS[0]) });
  add.prepend(icon('plus'));
  return h('section', { class: 'hf-section hf-fields-section', attrs: { 'aria-labelledby': 'hf-fields-title' } },
    h('h2', { id: 'hf-fields-title', tabIndex: -1, text: 'Fields', dataset: { path: 'fields' } }),
    h('div', { class: 'hf-problem', id: 'hf-fields-problem', hidden: true },
      errorSlot('hf-fields-error', 'fields'),
      h('div', { class: 'hf-row', id: 'hf-fields-fixes' })),
    h('div', { class: 'hf-designer' },
      h('div', { class: 'hf-designer-list' },
        h('ol', { class: 'hf-fields', id: 'hf-fields-list' }),
        h('div', { id: 'hf-fields-message' }),
        add),
      h('div', { class: 'hf-palette', id: 'hf-palette', attrs: { role: 'group', 'aria-labelledby': 'hf-palette-title' } },
        h('h3', { id: 'hf-palette-title', text: 'Add to form' }),
        h('div', { id: 'hf-palette-items' }),
        h('div', { id: 'hf-catalog-status' }))));
}

/** Shows whether the project's custom fields and tags are loading or failed. */
export function renderCatalogStatus(ed, onRetry) {
  const box = document.getElementById('hf-catalog-status');
  if (!box) return;
  if (ed.catalog.loading) put(box, h('p', { class: 'hf-small hf-muted', text: 'Loading the project fields…' }));
  else if (ed.catalog.error) {
    put(box, notice('warning',
      h('p', { text: 'The custom fields and tags of the project could not be loaded: ' + errorText(ed.catalog.error) +
        ' You can still save values to the summary, the description and the reporter email.' }),
      h('p', null, button('Load again', { small: true, onClick: onRetry }))));
  } else put(box);
}

// ------------------------------------------------------------------ palette

function paletteItem(id, name, onClick) {
  const b = button(name, { id: 'hf-pal-' + id, className: 'hf-palette-item', onClick });
  b.prepend(icon('plus'));
  return b;
}

function paletteGroup(title, hint, items) {
  return h('div', { class: 'hf-palette-group' },
    h('h4', { text: title }),
    h('div', null,
      items.length ? h('div', { class: 'hf-palette-items' }, items) : null,
      hint ? h('p', { class: 'hf-hint', text: hint }) : null));
}

/**
 * Everything that can be added to the form. What a form can have only once (a project field, the email address, file
 * upload) is left out while the form has it. Rendered again only when something in it changes.
 */
function renderPalette(ed) {
  const box = document.getElementById('hf-palette-items');
  if (!box) return;
  const used = new Set(ed.draft.fields.map((f) => projectFieldFor(ed, f.target)).filter(Boolean).map((pf) => pf.id));
  const fields = savingFields(ed.app.store, ed.catalog.fields);
  const free = (fields || []).filter((pf) => !used.has(pf.id));
  const noEmail = emailFieldCount(ed) === 0;
  const files = !!ed.draft.attachments.enabled;
  const state = JSON.stringify([fields && fields.length, free.map((pf) => [pf.id, pf.name, pf.type]), noEmail, files]);
  if (box.dataset.state === state) return;
  box.dataset.state = state;
  // Every form has one email field and cannot lose it, so this button leads to it.
  const ticket = TICKET_ITEMS.map((item) => (item.kind === 'email' && !noEmail
    ? Object.assign(paletteItem(item.id, item.name, () => openEmailRow(ed)), { title: 'Every form has it. Opens the field.' })
    : paletteItem(item.id, item.name, () => addItem(ed, item))));
  if (!files) ticket.push(paletteItem('files', 'File upload', () => addFiles(ed)));
  const projectHint = !fields || free.length ? ''
    : fields.length ? 'All project fields are in the form.'
      : 'This project has no custom fields that a form can fill. Supported types: ' +
        Object.keys(FormCore.FIELD_TYPE_INPUTS).map(typeLabel).join(', ') + '.';
  // what most forms need first
  keepFocus(() => put(box,
    paletteGroup('Ticket', '', ticket),
    paletteGroup('Project fields', projectHint, free.map((pf) => paletteItem('pf-' + pf.id, pf.name, () => addProjectField(ed, pf)))),
    paletteGroup('Basic fields', 'Saved as a line in the ticket description, unless you choose another place.',
      BASIC_ITEMS.map((item) => paletteItem('basic-' + item.id, item.name, () => addItem(ed, item))))));
}

/** Opens the email field of the form, which the palette cannot add a second time. */
function openEmailRow(ed) {
  const field = ed.draft.fields.find((f) => f.target && f.target.kind === 'email');
  if (!field) return;
  setExpanded(ed, field, true);
  refreshFields(ed);
  const label = document.getElementById(fieldMeta(ed, field).uid + '-label');
  if (label) {
    keepInView(label, 'center');
    label.focus({ preventScroll: true });
  }
  announce('The form has its email field already. It is open now.');
}

// ------------------------------------------------------------------ problems

/** Buttons that solve a problem in one click; empty when there is no such way. */
export function fixButtons(ed, err, idPrefix) {
  const add = (id, label) => button(label, {
    id: idPrefix + id, small: true, variant: 'primary', onClick: () => addItem(ed, TICKET_ITEMS.find((item) => item.id === id))
  });
  if (err.code === 'tooBig') return longestFields(ed, idPrefix);
  if (err.path !== 'fields') return projectFixes(ed, err, idPrefix);
  if (err.code === 'email') return [add('email', 'Add an email field')];
  if (err.code !== 'summary') return [];
  const optional = ed.draft.fields.find((f) => f.target && f.target.kind === 'summary' && !f.required);
  if (!optional) return [add('summary', 'Add a summary field')];
  return [button('Make "' + (optional.label.trim() || 'Untitled field') + '" required', {
    id: idPrefix + 'required', small: true, variant: 'primary',
    onClick: () => {
      optional.required = true;
      rerenderRow(ed, optional, fieldMeta(ed, optional).uid + '-edit');
      ed.changed();
    }
  })];
}

/** The form can hold more text than a ticket: buttons to the three fields that take the most. */
function longestFields(ed, idPrefix) {
  return FormCore.normalizeDefinition(ed.draft).def.fields.map((field, index) => ({ field, index, size: FormCore.longestValue(field) }))
    .sort((a, b) => b.size - a.size).slice(0, 3)
    .map(({ field, index, size }) => button('Shorten ' + (isOptionInput(field.input) ? 'the options of ' : '') + '"' + (field.label || 'Untitled field') + '" (' + size + ')', {
      id: idPrefix + 'max-' + index, small: true,
      onClick: () => ed.focusPath('fields.' + index + (isOptionInput(field.input) ? '.options' : '.maxLength'))
    }));
}

/**
 * Buttons for a field that no longer fits the project (see projectErrors in model.js) or is a second email field. What they
 * do is worked out at the click: the project's fields may have been loaded again since the button was shown.
 */
function projectFixes(ed, err, idPrefix) {
  const index = Number((/^fields\.(\d+)\./.exec(err.path) || [])[1]);
  const field = ed.draft.fields[index];
  if (!field || !field.target) return [];
  const m = fieldMeta(ed, field);
  const fix = (id, label, primary, change) => button(label, {
    id: idPrefix + id + '-' + index, small: true, variant: primary ? 'primary' : 'default',
    onClick: () => {
      if (!isCurrentField(ed, field)) return;
      const wasEmail = isEmailTarget(field.target);
      m.note = '';
      change();
      // the only email field cannot be removed or saved elsewhere, and its row says so
      if (wasEmail !== isEmailTarget(field.target)) renderFieldList(ed);
      else rerenderRow(ed, field);
      ed.changed();
      const active = document.activeElement;
      if (!active || active === document.body) document.getElementById(m.uid + '-edit')?.focus();
      announce(m.note || 'The field "' + (field.label.trim() || 'Untitled field') + '" was changed.');
    }
  });
  const take = (target) => {
    const previous = field.target;
    m.seq += 1;
    m.before = null;
    m.pending = null;
    m.busy = false;
    applyTarget(ed, field, m, target, previous);
  };
  const takeField = (pf) => take({ kind: 'field', id: pf.id, name: pf.name, type: pf.type });
  const renamed = () => {
    const lost = lostField(ed.catalog.fields, field.target);
    return (lost && (ed.catalog.fields || []).find((f) => f.name === lost.newName)) || null;
  };

  if (['projectMissing', 'slaField', 'emailTwice'].indexOf(err.code) >= 0) {
    return [fix('line', 'Save to "' + KIND_LABELS.line + '"', true, () => take({ kind: 'line' }))];
  }
  if (err.code === 'projectRenamed') {
    const pf = renamed();
    return pf ? [fix('renamed', 'Save to "' + pf.name + '"', true, () => { const now = renamed(); if (now) takeField(now); })] : [];
  }
  const pf = projectFieldFor(ed, field.target);
  if (!pf) return [];
  if (err.code === 'projectType') {
    return [fix('type', 'Adjust this field to "' + pf.name + '"', true, () => { const now = projectFieldFor(ed, field.target); if (now) takeField(now); })];
  }
  if (err.code !== 'projectValues') return [];
  const outside = () => namesOutside(field.options || [], projectFieldFor(ed, field.target));
  const rest = () => (field.options || []).filter((o) => outside().indexOf(o) < 0);
  const some = rest().length > 0;
  return [
    some ? fix('remove', 'Remove ' + quoted(outside()), true, () => { field.options = rest(); }) : null,
    pf.values.length ? fix('values', 'Use all values of "' + pf.name + '"', !some, () => {
      const from = optionsFrom(projectFieldFor(ed, field.target) || pf);
      field.options = from.options;
      setOptionsNote(m, { text: from.note, cut: !!from.note });
    }) : null
  ].filter(Boolean);
}

function rowErrors(ed, index) {
  const p = 'fields.' + index;
  return ed.errors.filter((e) => e.path === p || String(e.path).startsWith(p + '.'));
}

/** Brings the palette, the short texts of the rows and all problem marks up to date with the draft. */
export function refreshFields(ed) {
  renderPalette(ed);
  refreshFiles(ed);
  const general = ed.errors.filter((e) => e.path === 'fields');
  const box = document.getElementById('hf-fields-problem');
  if (box) {
    box.hidden = !general.length;
    keepFocus(() => put(document.getElementById('hf-fields-fixes'), general.map((err) => fixButtons(ed, err, 'hf-fix-'))));
  }
  ed.draft.fields.forEach((field, index) => {
    const m = fieldMeta(ed, field);
    const row = document.getElementById(m.uid);
    if (!row) return;
    const errors = rowErrors(ed, index);
    const required = field.required || isEmailTarget(field.target);
    row.classList.toggle('hf-field-bad', errors.length > 0);
    document.getElementById(m.uid + '-star').hidden = !required;
    document.getElementById(m.uid + '-meta').textContent = inputLabel(field.input) + ' · ' + savedText(field.target) +
      (required ? ' · Required' : '') +
      (isEmailTarget(field.target) && emailLabelPlace(ed.draft, field.label) === 'above' ? ' · the direct link also says "Email address"' : '');
    const problem = document.getElementById(m.uid + '-problem');
    const texts = Array.from(new Set(errors.map((e) => ownMessage(ed.draft, e))));
    refreshNotes(ed, field);
    const warnings = Array.from(row.querySelectorAll('.hf-field-notes .hf-notice-warning')).map((n) => n.textContent);
    problem.className = errors.length ? 'hf-field-problem' : 'hf-field-problem hf-field-check';
    put(problem, (errors.length ? texts : warnings).map((text) => h('p', { text })));
    const fixes = document.getElementById(m.uid + '-fixes');
    // only when something changed: a button that is replaced while it is pressed gets no click
    const state = JSON.stringify(errors.map((e) => [e.path, e.code, e.message]));
    if (fixes.dataset.state !== state) {
      fixes.dataset.state = state;
      keepFocus(() => put(fixes, errors.map((err) => fixButtons(ed, err, m.uid + '-fix-'))));
      fixes.hidden = !fixes.childNodes.length;
    }
    // an open row shows its messages next to the controls; here they stay only with the buttons that solve them
    problem.hidden = m.expanded ? fixes.hidden : !(errors.length || warnings.length);
    const details = row.querySelector('.hf-details');
    if (details && errors.some((e) => /\.maxLength$/.test(e.path))) details.open = true;
  });
}

/** Opens or closes a row in place, so nothing in it loses its state. `m`: what the editor keeps about the row. */
function showBody(m, expanded) {
  m.expanded = expanded;
  const body = document.getElementById(m.uid + '-body');
  if (!body) return;
  body.hidden = !expanded;
  document.getElementById(m.uid).classList.toggle('hf-field-open', expanded);
  showState(document.getElementById(m.uid + '-edit'), expanded);
}

export function setExpanded(ed, field, expanded) {
  showBody(fieldMeta(ed, field), expanded);
}

/** The button that opens and closes a row says what it does next. */
function showState(edit, expanded) {
  edit.setAttribute('aria-expanded', String(expanded));
  put(edit, icon(expanded ? 'close' : 'edit'), h('span', { text: expanded ? 'Close' : 'Edit' }));
}

/** Opens every row with a problem (after a save that was refused). */
export function expandProblems(ed) {
  ed.draft.fields.forEach((field, index) => {
    if (rowErrors(ed, index).length) setExpanded(ed, field, true);
  });
  refreshFields(ed);
}

export function renderFieldList(ed, focusId) {
  const list = document.getElementById('hf-fields-list');
  if (!list) return;
  const count = ed.draft.fields.length;
  keepFocus(() => {
    const rows = ed.draft.fields.map((field, index) => fieldRow(ed, field, index, count));
    if (ed.removed) rows.splice(ed.removed.index, 0, removedRow(ed));
    put(list, rows, ed.draft.attachments.enabled ? filesRow(ed) : null);
  });
  if (focusId) document.getElementById(focusId)?.focus();
  ed.refreshErrors();
}

function rerenderRow(ed, field, focusId) {
  const m = fieldMeta(ed, field);
  const old = document.getElementById(m.uid);
  const index = ed.draft.fields.indexOf(field);
  if (!old || index < 0) return;
  keepFocus(() => old.replaceWith(fieldRow(ed, field, index, ed.draft.fields.length)));
  if (focusId) document.getElementById(focusId)?.focus();
  ed.refreshErrors();
}

// ------------------------------------------------------------------ one field

/**
 * The frame of a row: its name, a short text below it (refreshFields), its buttons and, when it is open, its settings.
 * A click anywhere on the closed row opens it, because the click area of the Edit button covers the row
 * (.hf-field-edit::after in builder.css). So there is one button for the mouse, the keyboard and screen readers.
 */
function rowFrame(ed, m, title, path, buttons, ...settings) {
  const titleId = m.uid + '-title';
  const edit = button('', {
    id: m.uid + '-edit', className: 'hf-field-edit', describedBy: m.uid + '-meta ' + m.uid + '-problem',
    onClick: (event) => {
      if (event.detail > 1) return; // the second click of a double click would close the row again
      showBody(m, !m.expanded);
      refreshFields(ed);
      if (m.expanded) keepInView(document.getElementById(m.uid)); // the settings may open below the edge of the window
    }
  });
  if (path) edit.dataset.path = path;
  edit.setAttribute('aria-controls', m.uid + '-body');
  edit.setAttribute('aria-labelledby', m.uid + '-edit ' + titleId);
  showState(edit, m.expanded);
  return h('li', { class: 'hf-field' + (m.expanded ? ' hf-field-open' : ''), id: m.uid, attrs: { 'aria-labelledby': titleId } },
    h('div', { class: 'hf-field-head' },
      h('div', { class: 'hf-field-heading' },
        h('h3', { class: 'hf-field-title', id: titleId }, title,
          h('span', { class: 'hf-field-star', id: m.uid + '-star', hidden: true, attrs: { 'aria-hidden': 'true' }, text: '\u00a0*' })),
        h('p', { class: 'hf-field-meta', id: m.uid + '-meta' })),
      h('div', { class: 'hf-field-tools' }, edit, buttons)),
    h('div', { class: 'hf-field-problem', id: m.uid + '-problem', hidden: true }),
    h('div', { class: 'hf-row hf-field-fixes', id: m.uid + '-fixes', hidden: true }),
    h('div', { class: 'hf-field-body', id: m.uid + '-body', hidden: !m.expanded }, settings));
}

function fieldRow(ed, field, index, count) {
  const m = fieldMeta(ed, field);
  const p = 'fields.' + index;
  const titleId = m.uid + '-title';
  const title = h('span', { text: headingText(field, index) });
  const onlyEmail = !!field.target && field.target.kind === 'email' && emailFieldCount(ed) <= 1;
  const up = iconButton('up', 'Move up', { id: m.uid + '-up', describedBy: titleId, onClick: () => moveField(ed, field, -1) });
  const down = iconButton('down', 'Move down', { id: m.uid + '-down', describedBy: titleId, onClick: () => moveField(ed, field, 1) });
  const remove = iconButton('remove', 'Remove', { id: m.uid + '-remove', className: 'hf-btn-icon-danger', onClick: () => removeField(ed, field) });
  setUnavailable(up, index === 0);
  setUnavailable(down, index === count - 1);
  setUnavailable(remove, onlyEmail);
  remove.setAttribute('aria-describedby', titleId + (onlyEmail ? ' ' + m.uid + '-only-email' : ''));
  if (onlyEmail) remove.title = 'YouTrack needs the customer\'s email address, so this field stays in the form';

  const row = rowFrame(ed, m, title, p, [up, down, remove],
    errorSlot(m.uid + '-error', p),
    h('div', { class: 'hf-field-first' },
      labelControl(ed, field, m, p, title, index).wrap,
      requiredControl(ed, field, m, p)),
    h('div', { class: 'hf-field-grid' },
      inputControl(ed, field, m, p).wrap,
      targetControl(ed, field, m, p).wrap),
    h('div', { class: 'hf-field-notes', id: m.uid + '-notes' }, fieldNotes(ed, field, m, onlyEmail)),
    isOptionInput(field.input) ? optionsControl(ed, field, m, p) : null,
    detailsControl(ed, field, m, p));
  row.firstChild.prepend(dragHandle(ed, field, row));
  return row;
}

/**
 * The handle at the left of a row: drags the field to its place with a mouse, a pen or a finger. The arrows do the same
 * for the keyboard. The other rows move around the dragged one: it stays in the document and so keeps the pointer.
 */
function dragHandle(ed, field, row) {
  const grip = h('span', { class: 'hf-field-grip', title: 'Drag to move', attrs: { 'aria-hidden': 'true' } }, icon('grip'));
  const rows = () => Array.from(row.parentNode.querySelectorAll('.hf-field-grip'), (g) => g.closest('.hf-field'));
  const middle = (el) => el.getBoundingClientRect().top + el.offsetHeight / 2;
  const move = (event) => {
    const all = rows();
    const at = all.indexOf(row);
    for (let i = at - 1; i >= 0 && event.clientY < middle(all[i]); i -= 1) row.after(all[i]);
    for (let i = at + 1; i < all.length && event.clientY > middle(all[i]); i += 1) row.before(all[i]);
  };
  grip.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    event.preventDefault(); // no text selection
    grip.setPointerCapture(event.pointerId);
    row.classList.add('hf-field-dragged');
    grip.addEventListener('pointermove', move);
    grip.addEventListener('lostpointercapture', () => {
      grip.removeEventListener('pointermove', move);
      row.classList.remove('hf-field-dragged');
      if (row.isConnected) moveField(ed, field, rows().indexOf(row) - ed.draft.fields.indexOf(field), '-edit');
    }, { once: true });
  });
  return grip;
}

// ------------------------------------------------------------------ file upload

const filesMeta = (ed) => ed.files || (ed.files = { uid: 'hf-files', expanded: false });

/** File upload is the last row of the list: the website form and YouTrack's page always show it last. */
function filesRow(ed) {
  const a = ed.draft.attachments;
  const m = filesMeta(ed);
  const label = textField({
    id: 'hf-att-label', label: 'Label', value: a.label, maxLength: LIMITS.label,
    placeholder: FormCore.t(writtenIn(ed.draft), 'files'), hint: 'Leave empty to use the default shown in the box.',
    onInput: (v) => { a.label = v; ed.changed(); }
  });
  const max = textField({
    id: 'hf-att-max', label: 'Maximum number of files', type: 'number', inputMode: 'numeric', min: 1,
    max: LIMITS.maxFiles, value: a.maxFiles, hint: '1 to ' + LIMITS.maxFiles + ' files, up to 10 MB each.',
    onInput: (v) => {
      const n = parseInt(v, 10);
      if (isFinite(n)) a.maxFiles = n;
      else delete a.maxFiles;
      ed.changed();
    },
    onChange: (v, input) => {
      const typed = a.maxFiles;
      a.maxFiles = Math.min(LIMITS.maxFiles, Math.max(1, parseInt(v, 10) || 3));
      input.value = String(a.maxFiles);
      if (a.maxFiles !== typed) ed.changed();
    }
  });
  const remove = iconButton('remove', 'Remove', {
    id: m.uid + '-remove', describedBy: m.uid + '-title', className: 'hf-btn-icon-danger',
    onClick: () => {
      a.enabled = false;
      m.expanded = false;
      renderFieldList(ed);
      document.getElementById('hf-pal-files')?.focus();
      announce('File upload removed.');
      ed.changed();
    }
  });
  const row = rowFrame(ed, m, h('span', { id: m.uid + '-name' }), '', [remove], h('div', { class: 'hf-field-grid' }, label.wrap, max.wrap));
  row.classList.add('hf-field-files');
  return row;
}

function refreshFiles(ed) {
  const a = ed.draft.attachments;
  const m = filesMeta(ed);
  const name = document.getElementById(m.uid + '-name');
  if (!name) return;
  name.textContent = a.label.trim() || FormCore.t(writtenIn(ed.draft), 'files');
  const n = a.maxFiles || 3;
  document.getElementById(m.uid + '-meta').textContent = 'File upload · up to ' + n + (n === 1 ? ' file' : ' files') + ' · optional, always last';
}

function addFiles(ed) {
  ed.draft.fields.forEach((other) => { fieldMeta(ed, other).expanded = false; });
  ed.draft.attachments.enabled = true;
  filesMeta(ed).expanded = true;
  renderFieldList(ed, 'hf-att-label');
  announce('Customers can now attach files.');
  ed.changed();
  keepInView(document.getElementById(filesMeta(ed).uid));
}

// ------------------------------------------------------------------ the settings of a field

function labelControl(ed, field, m, p, title, index) {
  return textField({
    id: m.uid + '-label',
    label: 'Label',
    value: field.label,
    maxLength: LIMITS.label,
    path: p + '.label',
    hint: field.target && field.target.kind === 'email'
      ? 'On the direct link, YouTrack writes its own name for this box, "Email address", in its own language. When your label says something else, the link shows it, too.' : '',
    onInput: (value) => {
      field.label = value;
      if (m.autoKey) field.key = uniqueKey(keyFromLabel(value), takenKeys(ed, field));
      title.textContent = headingText(field, index);
      ed.changed();
    }
  });
}

function requiredControl(ed, field, m, p) {
  const isEmail = !!field.target && field.target.kind === 'email';
  const slot = errorSlot(m.uid + '-required-error', p + '.required');
  const sw = toggle({
    id: m.uid + '-required',
    label: 'Required',
    checked: field.required || isEmail,
    disabled: isEmail,
    path: p + '.required',
    describedBy: slot.id,
    onChange: (checked) => {
      field.required = checked;
      ed.changed();
    }
  });
  return h('div', { class: 'hf-control hf-control-toggle' }, sw.wrap, slot);
}

// ------------------------------------------------------------------ "Saved to"

function targetOptions(ed, field) {
  const target = field.target;
  const tags = ed.catalog.tags;
  const options = [{ value: '', label: 'Choose where to save…', disabled: true }];
  options.push({
    group: 'Ticket',
    options: ['email', 'summary', 'description', 'line'].map((kind) => ({ value: kind, label: KIND_LABELS[kind] }))
  });

  const current = findTargetField(ed.catalog.fields, target);
  const offered = savingFields(ed.app.store, ed.catalog.fields) || [];
  const fieldOptions = (current && offered.indexOf(current) < 0 ? offered.concat(current) : offered).map((pf) => ({ value: 'field:' + pf.id, label: pf.name + ' (' + typeLabel(pf.type) + ')' }));
  if (target && target.kind === 'field' && !findTargetField(ed.catalog.fields, target)) {
    const lost = lostField(ed.catalog.fields, target);
    const missing = FormCore.isSlaField(target) ? ', set by SLA policies' : !lost ? '' : lost.newName ? ', old name' : ', not in the project';
    fieldOptions.push({ value: 'field-current', label: target.name + ' (' + typeLabel(target.type) + missing + ')' });
  }
  if (ed.catalog.loading) fieldOptions.push({ value: '__loading', label: 'Loading custom fields…', disabled: true });
  if (fieldOptions.length) options.push({ group: 'Custom fields', options: fieldOptions });

  const tagOptions = (tags || []).map((t) => ({
    value: 'tag:' + t.id,
    label: 'Add tag when checked: ' + t.name + (t.ownerOnly ? ' (visible only to ' + (t.ownerName || 'its owner') + ')' : '')
  }));
  if (target && target.kind === 'tag' && targetValue(target, tags, null, ed.app.api.tagOwner) === 'tag-current') {
    tagOptions.push({ value: 'tag-current', label: 'Add tag when checked: ' + target.tag.name });
  }
  if (tagOptions.length) options.push({ group: 'Tags', options: tagOptions });
  return options;
}

/*
 * On Windows the arrow keys on a closed select fire 'change' for every option they pass. So every change starts
 * again from the field as it was when the select got focus (m.before), and nothing the keyboard only passes over
 * stays. A tag that still needs a backend request (stampTag) waits until the choice is final: a pick with the
 * pointer, Enter, focus leaving the select, saving or leaving the editor (settleTargets).
 */

function isEmailTarget(target) {
  return !!target && target.kind === 'email';
}

function isCurrentField(ed, field) {
  return !ed.destroyed && ed.draft.fields.indexOf(field) >= 0;
}

function snapshotField(field, m) {
  return {
    target: field.target,
    input: field.input,
    maxLength: field.maxLength,
    required: field.required,
    options: Array.isArray(field.options) ? field.options.slice() : field.options,
    requiredBeforeEmail: m.requiredBeforeEmail
  };
}

function restoreField(field, m, before) {
  field.target = before.target;
  field.input = before.input;
  if (before.maxLength === undefined) delete field.maxLength;
  else field.maxLength = before.maxLength;
  field.required = before.required;
  field.options = Array.isArray(before.options) ? before.options.slice() : before.options;
  m.requiredBeforeEmail = before.requiredBeforeEmail;
}

function catalogTagFor(ed, value) {
  if (typeof value !== 'string' || !value.startsWith('tag:')) return null;
  return (ed.catalog.tags || []).find((t) => t.id === value.slice(4)) || null;
}

function targetControl(ed, field, m, p) {
  const ctl = selectField({
    id: m.uid + '-target',
    label: 'Saved to',
    options: targetOptions(ed, field),
    value: m.pending ? m.pending.value : targetValue(field.target, ed.catalog.tags, ed.catalog.fields, ed.app.api.tagOwner),
    path: p + '.target',
    onChange: (value) => changeTarget(ed, field, value)
  });
  const select = ctl.input;
  const begin = () => {
    if (!m.before) m.before = snapshotField(field, m);
  };
  select.addEventListener('focus', begin);
  select.addEventListener('pointerdown', () => {
    begin();
    m.pointerPick = true;
  });
  select.addEventListener('keydown', (event) => {
    m.pointerPick = false;
    if (event.key === 'Enter') flushTarget(ed, field, m);
  });
  select.addEventListener('blur', () => {
    // Re-rendering the row replaces this select and focuses the new one, which has the same id: the choice goes on.
    window.setTimeout(() => {
      const active = document.activeElement;
      if (active && active.id === select.id) return;
      flushTarget(ed, field, m);
      m.before = null;
    }, 0);
  });
  if (m.pending || m.busy) select.setAttribute('aria-busy', 'true');
  return ctl;
}

async function targetFromValue(ed, field, value) {
  if (value === 'tag-current' || value === 'field-current' || value === '__loading') return field.target;
  if (!value) return null;
  if (Object.prototype.hasOwnProperty.call(KIND_LABELS, value)) return { kind: value };
  if (value.startsWith('field:')) {
    const id = value.slice(6);
    const pf = (ed.catalog.fields || []).find((f) => f.id === id);
    return pf ? { kind: 'field', id: pf.id, name: pf.name, type: pf.type } : field.target;
  }
  if (value.startsWith('tag:')) {
    const tag = catalogTagFor(ed, value);
    if (!tag) return field.target;
    return { kind: 'tag', tag: await ed.stampTag(tag) };
  }
  return field.target;
}

async function changeTarget(ed, field, value) {
  const m = fieldMeta(ed, field);
  if (!m.before) m.before = snapshotField(field, m);
  const before = m.before;
  m.seq += 1;
  m.pending = null;
  const tag = catalogTagFor(ed, value);
  if (tag && !ed.isStamped(tag) && !m.pointerPick) {
    // The keyboard may only be passing this tag: show the field as it was until the choice is final.
    const wasEmail = isEmailTarget(field.target);
    restoreField(field, m, before);
    m.note = '';
    m.pending = { value, before };
    renderAfterTarget(ed, field, wasEmail);
    ed.changed();
    return;
  }
  await runTarget(ed, field, m, value, before);
}

/** Applies a "Saved to" choice that waits for its tag. Returns the running change, if there is one. */
function flushTarget(ed, field, m) {
  const pending = m.pending;
  if (!pending) return m.applying;
  m.pending = null;
  return runTarget(ed, field, m, pending.value, pending.before);
}

function runTarget(ed, field, m, value, before) {
  const run = applyTargetValue(ed, field, m, value, before, m.seq);
  m.applying = run;
  const done = () => {
    if (m.applying === run) m.applying = null;
  };
  run.then(done, done);
  return run;
}

/** Resolves to false when the choice failed (the row then says why), true otherwise, also when it no longer counts. */
async function applyTargetValue(ed, field, m, value, before, seq) {
  if (!isCurrentField(ed, field)) return true;
  const wasEmail = isEmailTarget(field.target);
  restoreField(field, m, before);
  m.busy = true;
  document.getElementById(m.uid + '-target')?.setAttribute('aria-busy', 'true');
  let target;
  let failure = null;
  try {
    target = await targetFromValue(ed, field, value);
  } catch (e) {
    failure = e;
  }
  if (seq !== m.seq || !isCurrentField(ed, field)) return true;
  m.busy = false;
  if (failure) {
    // The field keeps the state it had before this choice.
    renderAfterTarget(ed, field, wasEmail);
    setNote(ed, field, 'error', errorText(failure));
  } else {
    applyTarget(ed, field, m, target, before.target);
    renderAfterTarget(ed, field, wasEmail);
    if (m.note) announce(m.note);
  }
  ed.changed();
  return !failure;
}

/** Re-renders the row of a field after its target changed. Keyboard focus stays where it is (keepFocus). */
function renderAfterTarget(ed, field, wasEmail) {
  // Whether a row is the only email field (and so cannot be removed) depends on the other rows too.
  if (wasEmail !== isEmailTarget(field.target)) renderFieldList(ed);
  else rerenderRow(ed, field);
}

/**
 * Applies every "Saved to" choice that still waits for its tag. Resolves, when all running changes are done, to the
 * fields whose choice failed: they keep their old target and their rows say why.
 */
export function settleTargets(ed) {
  const fields = [];
  const runs = [];
  ed.draft.fields.forEach((field) => {
    const m = ed.meta.get(field);
    const run = m ? flushTarget(ed, field, m) : null;
    if (run) {
      fields.push(field);
      runs.push(run.catch(() => false));
    }
  });
  return Promise.all(runs).then((results) => fields.filter((field, i) => results[i] === false && isCurrentField(ed, field)));
}

/**
 * Sets the target and fixes what no longer fits: the input, Required for email, bundle options.
 * `previous` is the target before the choice.
 */
function applyTarget(ed, field, m, target, previous) {
  const notes = [];
  if (field.maxLength === FormCore.defaultMaxLength(field.input, previous)) delete field.maxLength;
  field.target = target;
  const allowed = allowedInputs(target);
  if (allowed.indexOf(field.input) < 0) {
    const from = field.input;
    setInput(field, allowed[0], m);
    notes.push('The field type changed from "' + inputLabel(from) + '" to "' + inputLabel(allowed[0]) + '", because ' +
      targetLabel(target) + ' accepts only: ' + allowed.map(inputLabel).join(', ') + '.');
  }
  if (isEmailTarget(target)) {
    // "Reporter email" is always required; remember the admin's setting for when the field leaves it again.
    if (!isEmailTarget(previous)) m.requiredBeforeEmail = field.required;
    field.required = true;
  } else {
    if (isEmailTarget(previous) && typeof m.requiredBeforeEmail === 'boolean') field.required = m.requiredBeforeEmail;
    m.requiredBeforeEmail = undefined;
  }
  setOptionsNote(m, matchOptions(ed, field, previous), notes.join(' '));
}

function inputControl(ed, field, m, p) {
  const allowed = allowedInputs(field.target);
  const options = allowed.map((input) => ({ value: input, label: INPUT_LABELS[input] || input }));
  if (allowed.indexOf(field.input) < 0) options.push({ value: field.input, label: inputLabel(field.input) + ' (does not fit "Saved to")' });
  return selectField({
    id: m.uid + '-input',
    label: 'Field type',
    options,
    value: field.input,
    path: p + '.input',
    onChange: (value, select) => {
      setInput(field, value, m);
      setOptionsNote(m, matchOptions(ed, field, null));
      rerenderRow(ed, field, select.id);
      ed.changed();
    }
  });
}

// ------------------------------------------------------------------ notes and warnings

function noteLine(kind, text, id) {
  return notice(kind, h('p', { id, text }));
}

function fieldNotes(ed, field, m, onlyEmail) {
  const nodes = [];
  const target = field.target;
  if (m.note) nodes.push(noteLine(m.noteKind || 'info', m.note));
  if (onlyEmail) {
    nodes.push(h('p', { class: 'hf-hint', id: m.uid + '-only-email',
      text: 'This is the form\'s only email field, so it cannot be removed: YouTrack needs the customer\'s email address ' +
        'to create the ticket, and it is always required.' }));
  }
  const pf = projectFieldFor(ed, target);
  if (pf) {
    const shown = pf.condition ? conditionNote(ed, pf) : null;
    if (shown) nodes.push(shown);
    if (pf.required && !field.required) {
      nodes.push(noteLine('info', 'The project does not want "' + pf.name + '" to be empty. Turn on "Required" if every customer should fill it in.'));
    }
    if (pf.type === 'integer' || pf.type === 'float') {
      nodes.push(h('p', { class: 'hf-hint', text: (pf.type === 'integer'
        ? '"' + pf.name + '" holds whole numbers up to ' + LIMITS.intMax + ' and drops zeros at the start. '
        : '"' + pf.name + '" holds numbers with about 15 digits and drops zeros at the start. ') +
        'Save phone, ID and order numbers to a text field or to "' + KIND_LABELS.line + '" instead.' }));
    }
  }
  if (target && target.kind === 'summary') {
    const longest = ed.draft.fields.filter((f) => f.target && f.target.kind === 'summary')
      .reduce((sum, f) => sum + (f.maxLength || FormCore.defaultMaxLength(f.input, f.target)) + 3, -3);
    if (isTextInput(field.input) && longest > LIMITS.summary) {
      nodes.push(h('p', { class: 'hf-hint', text: 'The ticket summary holds ' + LIMITS.summary + ' characters. When the customer ' +
        'enters more, it is shortened there and the full text is added to the description.' }));
    }
  }
  if (target && target.kind === 'tag') {
    const tag = catalogTag(ed, target.tag);
    if (tag && tag.ownerOnly) {
      nodes.push(noteLine('warning', 'Only ' + (tag.ownerName || 'its owner') + ' can see the tag "' + tag.name + '". ' +
        'Other agents will not see it on tickets. Share the tag in YouTrack if your team needs it.'));
    }
    const key = target.tag && target.tag.key;
    if (ed.draft.presets.tags.some((ref) => ref.key === key)) {
      nodes.push(noteLine('warning', 'Every ticket already gets the tag "' + target.tag.name + '" (see "Tags always added"), so ' +
        'nobody can see whether the customer checked this box.'));
    }
  }
  const page = pageNote(ed, field);
  if (page) nodes.push(h('p', { class: 'hf-hint', text: page }));
  return nodes;
}

/** What the direct link does with a field that cannot have a box of its own there, or ''. Not for forms with label fields. */
function pageNote(ed, field) {
  const fields = ed.catalog.fields;
  if (!field.target || !fields || !ed.form || !ed.form.carrier.bound || ed.form.labels) return '';
  const form = { def: ed.draft, history: ed.form.history };
  if (FormCore.pagePlan(ed.draft, (f) => !boxProblem(form, f, fields)).rest.indexOf(field.key) < 0) return '';
  return 'On the direct link, YouTrack asks for this in the text above the description box. Choose "Show only my labels" under Share to give every field its own box there.';
}

/**
 * A field that the project shows only for some values of another field. Values for a hidden field cannot be saved. Nothing
 * when the condition is the one of "Fields on tickets" and tickets of this form show the field.
 */
function conditionNote(ed, pf) {
  const c = pf.condition;
  const own = formFieldShows(ed.app.store, pf, ed.key);
  if (own) return null;
  if (own === false) {
    return noteLine('info', 'Tickets of this form show "' + pf.name + '" once you save it: saving adds the form to the ones that "' +
      c.field + '" shows it for (see "Fields on tickets" in the list of forms).');
  }
  const lower = c.field.toLowerCase();
  const sets = (target) => !!target && target.kind === 'field' && target.name.toLowerCase() === lower;
  const set = ed.draft.fields.some((f) => sets(f.target)) || ed.draft.presets.fields.some((preset) => sets(preset.target));
  return noteLine(set ? 'info' : 'warning', 'The project shows "' + pf.name + '" only when ' + conditionText(c) +
    '. On other tickets the value goes into the description.' +
    (set ? '' : ' This form does not set "' + c.field + '": check that new tickets get a fitting value.'));
}

function refreshNotes(ed, field) {
  const m = fieldMeta(ed, field);
  const box = document.getElementById(m.uid + '-notes');
  const onlyEmail = !!field.target && field.target.kind === 'email' && emailFieldCount(ed) <= 1;
  if (box) put(box, ...fieldNotes(ed, field, m, onlyEmail));
}

function setNote(ed, field, kind, text) {
  const m = fieldMeta(ed, field);
  m.note = text;
  m.noteKind = kind;
  refreshNotes(ed, field);
  announce(text);
}

// ------------------------------------------------------------------ options and details

function parseOptions(text) {
  return text.split('\n').map((o) => o.trim()).filter(Boolean);
}

function sameList(a, b) {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}

function optionsControl(ed, field, m, p) {
  const pf = projectFieldFor(ed, field.target);
  const options = field.options || [];
  const bundleBox = h('div', { id: m.uid + '-bundle' });
  const ctl = textField({
    id: m.uid + '-options',
    label: 'Options (one per line)',
    multiline: true,
    rows: Math.min(8, Math.max(3, options.length + 1)),
    // what was typed, with empty lines: the row may be rendered again in the middle of typing
    value: sameList(parseOptions(m.optionsText), options) ? m.optionsText : options.join('\n'),
    path: p + '.options',
    onInput: (value) => {
      m.optionsText = value;
      field.options = parseOptions(value);
      renderArchived(field, pf, bundleBox);
      ed.changed();
    }
  });
  const box = h('div', { class: 'hf-field-options' }, ctl.wrap);
  if (pf && pf.bundle) {
    box.append(h('div', { class: 'hf-row' },
      button('Use the field\'s values', {
        small: true,
        id: m.uid + '-use-values',
        onClick: () => {
          const from = optionsFrom(pf);
          field.options = from.options;
          ctl.input.value = field.options.join('\n');
          renderArchived(field, pf, bundleBox);
          setNote(ed, field, from.note ? 'warning' : 'info', from.note || 'The options are now the values of "' + pf.name + '".');
          ed.changed();
        }
      }),
      h('span', { class: 'hf-hint', text: pf.values.length + ' values in "' + pf.name + '"' })));
    box.append(bundleBox);
    renderArchived(field, pf, bundleBox);
  }
  return box;
}

/** Archived values still work, so they do not stop a save. Options that the field does not have are errors. */
function renderArchived(field, pf, box) {
  const archived = archivedNames(field.options || [], pf);
  put(box, archived.length
    ? noteLine('info', 'Archived in "' + pf.name + '": ' + quoted(archived) + '. Customers can still choose ' +
      (archived.length === 1 ? 'it.' : 'them.'))
    : null);
}

function detailsControl(ed, field, m, p) {
  const details = h('details', { class: 'hf-details', id: m.uid + '-details', open: !!m.open });
  details.addEventListener('toggle', () => { m.open = details.open; });
  const help = textField({
    id: m.uid + '-help', label: 'Help text', multiline: true, rows: 2, value: field.help, maxLength: LIMITS.help,
    hint: 'Shown under the label.',
    onInput: (value) => { field.help = value; ed.changed(); }
  });
  const placeholder = textField({
    id: m.uid + '-placeholder', label: 'Placeholder', value: field.placeholder, maxLength: LIMITS.placeholder,
    hint: 'An example inside the empty input. Do not put instructions here; use the help text.',
    onInput: (value) => { field.placeholder = value; ed.changed(); }
  });
  details.append(h('summary', { id: m.uid + '-more', text: 'More settings' }), h('div', { class: 'hf-field-grid' }, help.wrap,
    usesPlaceholder(field.input) ? placeholder.wrap : null,
    isTextInput(field.input) && field.input !== 'email' ? maxLengthControl(ed, field, m, p).wrap : null));
  return details;
}

function maxLengthControl(ed, field, m, p) {
  const least = FormCore.MIN_LENGTH[field.input] || 1;
  const most = FormCore.longestMaxLength(field.input);
  const standard = FormCore.defaultMaxLength(field.input, field.target);
  return textField({
    id: m.uid + '-max',
    label: 'Maximum length',
    type: 'number',
    inputMode: 'numeric',
    min: least,
    max: most,
    value: field.maxLength || '',
    placeholder: String(standard),
    path: p + '.maxLength',
    hint: 'Characters, ' + least + '–' + most + '. Empty: ' + standard + '.',
    onInput: (value) => {
      const n = parseInt(value, 10);
      if (value.trim() === '' || !isFinite(n)) delete field.maxLength;
      else field.maxLength = n;
      m.ownMax = field.maxLength || 0;
      ed.changed();
    }
  });
}

// ------------------------------------------------------------------ add, move, remove

function newFieldMeta(ed, field) {
  const m = fieldMeta(ed, field);
  m.autoKey = true;
  return m;
}

function canAddField(ed) {
  if (ed.draft.fields.length < LIMITS.fields) return true;
  announce('A form can have at most ' + LIMITS.fields + ' fields.');
  const box = document.getElementById('hf-fields-message');
  if (box) {
    put(box, notice('warning', h('p', { attrs: { role: 'status' }, text: 'A form can have at most ' + LIMITS.fields + ' fields.' })));
    keepInView(box); // the rows are between it and a palette at the left
  }
  return false;
}

/** Puts a new field at the end of the form, opens it, closes the others and selects its label for typing. */
function appendField(ed, field, spoken) {
  ed.removed = null;
  ed.draft.fields.forEach((other) => { fieldMeta(ed, other).expanded = false; });
  ed.draft.fields.push(field);
  const m = newFieldMeta(ed, field);
  m.expanded = true;
  renderFieldList(ed, m.uid + '-label');
  document.getElementById(m.uid + '-label')?.select();
  announce(spoken);
  ed.changed();
  keepInView(document.getElementById(m.uid));
}

function addItem(ed, item) {
  if (!canAddField(ed)) return;
  const loc = writtenIn(ed.draft);
  const label = item.label[loc] || item.label.en;
  appendField(ed, {
    key: uniqueKey(keyFromLabel(label), takenKeys(ed, null)),
    label, help: '', placeholder: '', required: !!item.required, input: item.input,
    options: isOptionInput(item.input) ? (NEW_OPTIONS[loc] || NEW_OPTIONS.en).slice() : [],
    target: { kind: item.kind }
  }, 'Field "' + item.name + '" added at the end of the form. It is saved to: ' + KIND_LABELS[item.kind] + '.');
}

function addProjectField(ed, pf) {
  if (!canAddField(ed)) return;
  const from = pf.bundle ? optionsFrom(pf) : { options: [], note: '' };
  appendField(ed, {
    key: uniqueKey(keyFromLabel(pf.name), takenKeys(ed, null)),
    label: pf.name.slice(0, LIMITS.label),
    help: '', placeholder: '', required: pf.required === true,
    input: FormCore.FIELD_TYPE_INPUTS[pf.type][0],
    options: from.options,
    target: { kind: 'field', id: pf.id, name: pf.name, type: pf.type }
  }, 'Field "' + pf.name + '" added at the end of the form.');
  if (from.note) setNote(ed, ed.draft.fields[ed.draft.fields.length - 1], 'warning', from.note);
}

/** `focus`: the button of the row that gets the focus, by default the arrow that was used. */
function moveField(ed, field, delta, focus = delta < 0 ? '-up' : '-down') {
  const fields = ed.draft.fields;
  const from = fields.indexOf(field);
  const to = from + delta;
  if (!delta || from < 0 || to < 0 || to >= fields.length) return;
  fields.splice(from, 1);
  fields.splice(to, 0, field);
  ed.removed = null;
  const m = fieldMeta(ed, field);
  renderFieldList(ed, m.uid + focus);
  announce('"' + (field.label || 'Field') + '" moved to position ' + (to + 1) + ' of ' + fields.length + '.');
  ed.changed();
}

function removeField(ed, field) {
  const fields = ed.draft.fields;
  const index = fields.indexOf(field);
  if (index < 0) return;
  fields.splice(index, 1);
  put(document.getElementById('hf-fields-message'));
  ed.removed = { field, index };
  renderFieldList(ed, 'hf-undo-remove');
  announce('Field "' + (field.label || 'Untitled') + '" removed. Undo is available until you change the list of fields.');
  ed.changed();
}

/** Stands where a field was removed, until the list of fields changes again. */
function removedRow(ed) {
  const undo = button('Undo', { id: 'hf-undo-remove', onClick: () => undoRemove(ed) });
  undo.prepend(icon('undo'));
  return h('li', { class: 'hf-removed' },
    h('span', { class: 'hf-removed-text', text: '"' + (ed.removed.field.label.trim() || 'Untitled field') + '" was removed.' }),
    undo);
}

function undoRemove(ed) {
  const { field, index } = ed.removed;
  ed.removed = null;
  // another field may have taken its name in the meantime
  if (takenKeys(ed, field).has(field.key)) field.key = uniqueKey(field.key, takenKeys(ed, field));
  ed.draft.fields.splice(index, 0, field);
  renderFieldList(ed, fieldMeta(ed, field).uid + '-edit');
  announce('Field "' + (field.label || 'Untitled') + '" is back.');
  ed.changed();
}
