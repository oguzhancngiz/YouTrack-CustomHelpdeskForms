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
 * Editor: values every ticket from the form gets – fixed custom field values and tags that are always added.
 * Uses the same `ed` state object as editor-fields.js.
 */
import {
  h, button, iconButton, notice, textField, selectField, labeled, errorSlot, announce, uid, keepFocus, withBusy, errorText, put
} from './ui.js';
import { typeLabel, isBundleType, isMultiType, findTargetField, findTag, lostField, archivedNames, conditionText } from './model.js';
import { savingFields } from './label-fields.js';
import { formFieldShows } from './form-field.js';

const FormCore = window.FormCore;
const LIMITS = FormCore.LIMITS;

const VALUE_HINTS = {
  'integer': 'A whole number, such as 12.',
  'float': 'A number, such as 12.5.',
  'date': 'A date.',
  'date and time': 'Date and time with time zone, such as 2026-12-31T17:00Z.'
};

function presetMeta(ed, preset) {
  let m = ed.meta.get(preset);
  if (!m) {
    // values: what was entered for each field that this row was set to, because the arrow keys pass over the fields of a closed list
    m = { uid: uid('pre'), values: new Map() };
    ed.meta.set(preset, m);
  }
  return m;
}

function projectField(ed, target) {
  return findTargetField(ed.catalog.fields, target);
}

function catalogTag(ed, ref) {
  return findTag(ref, ed.catalog.tags, ed.app.api.tagOwner);
}

function sectionMessage(id, kind, text) {
  const box = document.getElementById(id);
  if (box) put(box, text ? notice(kind, h('p', { attrs: { role: 'status' }, text })) : '');
}

// ------------------------------------------------------------------ section

export function presetsSection(ed) {
  return h('details', {
    class: 'hf-section hf-fold', id: 'hf-presets', open: !!ed.presetsOpen,
    on: { toggle: (event) => { ed.presetsOpen = event.target.open; } }
  },
    h('summary', null,
      h('h2', { id: 'hf-presets-title', text: 'Values every ticket gets' }), ' ',
      h('span', { class: 'hf-muted hf-small', id: 'hf-presets-count' })),
    h('p', { class: 'hf-hint', text: 'Every ticket from this form gets these, whatever the customer enters. ' +
      'Customers do not see them.' }),
    h('h3', { id: 'hf-fixed-title', tabIndex: -1, text: 'Fixed values', dataset: { path: 'presets.fields' } }),
    errorSlot('hf-fixed-error', 'presets.fields'),
    h('div', { id: 'hf-fixed-list' }),
    h('div', { id: 'hf-fixed-message' }),
    h('h3', { id: 'hf-tags-title', tabIndex: -1, text: 'Tags always added', dataset: { path: 'presets.tags' } }),
    errorSlot('hf-tags-error', 'presets.tags'),
    h('div', { id: 'hf-tags-list' }),
    h('div', { id: 'hf-tags-message' }));
}

/** What the folded section holds: '1 fixed value, 2 tags'. */
function countText({ fields, tags }) {
  const count = (n, one, many) => (n ? n + ' ' + (n === 1 ? one : many) : '');
  return [count(fields.length, 'fixed value', 'fixed values'), count(tags.length, 'tag', 'tags')].filter(Boolean).join(', ') || 'none';
}

export function renderPresets(ed) {
  const told = document.getElementById('hf-presets-count');
  if (told) told.textContent = countText(ed.draft.presets);
  keepFocus(() => {
    renderFixedValues(ed);
    renderTags(ed);
  });
  ed.refreshErrors();
}

// ------------------------------------------------------------------ fixed values

function fieldOptions(ed, current) {
  const options = [{ value: '', label: 'Choose a custom field…', disabled: true }];
  (savingFields(ed.app.store, ed.catalog.fields) || []).forEach((pf) => options.push({ value: pf.id, label: pf.name + ' (' + typeLabel(pf.type) + ')' }));
  if (current && !projectField(ed, current)) {
    const lost = lostField(ed.catalog.fields, current);
    options.push({ value: 'current', label: current.name + (!lost ? '' : lost.newName ? ' (old name)' : ' (not in the project)') });
  }
  return options;
}

function renderFixedValues(ed) {
  const box = document.getElementById('hf-fixed-list');
  if (!box) return;
  const presets = ed.draft.presets.fields;
  const rows = presets.map((preset, index) => fixedRow(ed, preset, index));
  put(box, 
    rows.length ? h('ul', { class: 'hf-presets' }, rows) : null,
    addFixedRow(ed));
}

function fixedRow(ed, preset, index) {
  const m = presetMeta(ed, preset);
  const p = 'presets.fields.' + index;
  const pf = projectField(ed, preset.target);
  const fieldSelect = selectField({
    id: m.uid + '-field',
    label: 'Custom field',
    options: fieldOptions(ed, preset.target),
    value: !preset.target ? '' : pf ? pf.id : 'current',
    path: p,
    onChange: (value) => {
      const next = (ed.catalog.fields || []).find((f) => f.id === value);
      if (!next) return;
      if (preset.target) m.values.set(preset.target.name, preset.value);
      preset.target = { kind: 'field', id: next.id, name: next.name, type: next.type };
      preset.value = m.values.get(next.name) || (isMultiType(next.type) ? [] : '');
      renderPresets(ed);
      ed.changed();
    }
  });
  const remove = iconButton('remove', 'Remove the fixed value for ' + (preset.target ? preset.target.name : 'this field'), {
    id: m.uid + '-remove',
    className: 'hf-btn-icon-danger',
    onClick: () => {
      ed.draft.presets.fields.splice(index, 1);
      renderPresets(ed);
      document.getElementById('hf-fixed-title')?.focus();
      announce('Fixed value removed.');
      ed.changed();
    }
  });
  // Problems with the project are errors of this row (projectErrors in model.js). Choosing the same field in the list
  // again would change nothing, so a field with a new name or type gets a button.
  const lost = lostField(ed.catalog.fields, preset.target);
  const present = lost ? (ed.catalog.fields || []).find((f) => f.name === lost.newName) : pf;
  const changed = present && (lost || (present.type !== preset.target.type && !FormCore.presetFits(present.type, preset.value)));
  const update = changed ? button('Use "' + present.name + '" as it is now', {
    id: m.uid + '-update', small: true, variant: 'primary',
    onClick: () => {
      preset.target = { kind: 'field', id: present.id, name: present.name, type: present.type };
      if (!FormCore.presetFits(present.type, preset.value)) preset.value = isMultiType(present.type) ? [] : '';
      renderPresets(ed);
      ed.changed();
      const value = document.getElementById(m.uid + '-value');
      (value && !value.matches('input, select, textarea') ? value.querySelector('input, select, textarea') : value)?.focus();
      announce('The fixed value now uses "' + present.name + '". Check its value.');
    }
  }) : null;
  const own = pf && pf.condition ? formFieldShows(ed.app.store, pf, ed.key) : null;
  const condition = pf && pf.condition && !own
    ? notice('info', h('p', { text: own === false
      ? 'Tickets of this form show "' + pf.name + '" once you save it: saving adds the form to the ones that "' + pf.condition.field + '" shows it for.'
      : 'The project shows "' + pf.name + '" only when ' + conditionText(pf.condition) + '. Other tickets do not get this value.' }))
    : null;
  return h('li', { class: 'hf-card hf-preset' },
    h('div', { class: 'hf-preset-row' },
      h('div', { class: 'hf-field-grid' }, fieldSelect.wrap, valueControl(ed, preset, m, pf, p + '.value')),
      remove),
    condition,
    update ? h('div', { class: 'hf-row' }, update) : null);
}

function valueControl(ed, preset, m, pf, path) {
  const target = preset.target;
  const id = m.uid + '-value';
  const set = (value) => {
    preset.value = value;
    ed.changed();
  };
  if (!target) return textField({ id, label: 'Value', value: '', readOnly: true, hint: 'Choose a field first.' }).wrap;
  if (isBundleType(target.type) && !pf && ed.catalog.loading) {
    return h('div', { class: 'hf-control' }, h('p', { class: 'hf-hint', text: 'Loading values…' }));
  }
  if (isBundleType(target.type) && pf) {
    return isMultiType(target.type) ? multiValueControl(preset, m, pf, set, path) : singleValueControl(preset, id, pf, set, path);
  }
  const value = Array.isArray(preset.value) ? preset.value.join(', ') : preset.value || '';
  if (isBundleType(target.type)) {
    return textField({ id, label: 'Value', value, readOnly: true, hint: 'The values of this field are not available.' }).wrap;
  }
  return textField({
    id,
    label: 'Value',
    value,
    multiline: target.type === 'text',
    rows: 2,
    type: target.type === 'date' ? 'date' : 'text',
    inputMode: target.type === 'integer' ? 'numeric' : target.type === 'float' ? 'decimal' : undefined,
    maxLength: LIMITS.textareaDefault,
    path,
    hint: VALUE_HINTS[target.type],
    onInput: set
  }).wrap;
}

function outsideLabel(pf, value) {
  return archivedNames([value], pf).length ? ' (archived)' : ' (not a value of the field)';
}

function singleValueControl(preset, id, pf, set, path) {
  const current = typeof preset.value === 'string' ? preset.value : '';
  const options = [{ value: '', label: 'Choose a value…', disabled: true }].concat(pf.values.map((v) => ({ value: v, label: v })));
  if (current && pf.values.indexOf(current) < 0) options.push({ value: current, label: current + outsideLabel(pf, current) });
  return selectField({ id, label: 'Value', options, value: current, path, onChange: set }).wrap;
}

function multiValueControl(preset, m, pf, set, path) {
  const picked = Array.isArray(preset.value) ? preset.value.slice() : preset.value ? [preset.value] : [];
  const values = pf.values.concat(picked.filter((v) => pf.values.indexOf(v) < 0));
  // Ids from the row's id, so keyboard focus survives a re-render (keepFocus), also the one after saving.
  const boxes = values.map((value, index) => {
    const id = m.uid + '-v' + index;
    const input = h('input', { type: 'checkbox', id, value, checked: picked.indexOf(value) >= 0 });
    if (!index) input.dataset.path = path; // where the list of problems leads to
    input.addEventListener('change', () => {
      const next = Array.from(group.querySelectorAll('input:checked')).map((i) => i.value);
      set(next);
    });
    const outside = pf.values.indexOf(value) < 0 ? outsideLabel(pf, value) : '';
    return h('div', { class: 'hf-choice' }, input, h('label', { htmlFor: id, text: value + outside }));
  });
  const error = errorSlot(m.uid + '-value-error', path);
  const group = h('fieldset', { class: 'hf-choice-list hf-choice-compact', id: m.uid + '-value', attrs: { 'aria-describedby': error.id } },
    h('legend', { class: 'hf-label', text: 'Values' }), boxes);
  return h('div', { class: 'hf-control' }, group, error);
}

function addFixedRow(ed) {
  if (!ed.catalog.fields) {
    return h('p', { class: 'hf-hint', text: ed.catalog.loading ? 'Loading the custom fields…' : 'The custom fields are not available.' });
  }
  const select = h('select', { id: 'hf-fixed-add-field', class: 'hf-select' });
  const ctl = labeled('Add a fixed value for', select);
  const options = [{ value: '', label: 'Choose a custom field…' }].concat(savingFields(ed.app.store, ed.catalog.fields).map((pf) => ({ value: pf.id, label: pf.name + ' (' + typeLabel(pf.type) + ')' })));
  options.forEach((o) => select.append(h('option', { value: o.value, text: o.label })));
  const add = button('Add fixed value', {
    id: 'hf-fixed-add',
    onClick: () => {
      const pf = ed.catalog.fields.find((f) => f.id === select.value);
      if (!pf) {
        sectionMessage('hf-fixed-message', 'warning', 'Choose a custom field first.');
        select.focus();
        return;
      }
      if (ed.draft.presets.fields.length >= LIMITS.presetFields) {
        sectionMessage('hf-fixed-message', 'warning', 'A form can have at most ' + LIMITS.presetFields + ' fixed values.');
        return;
      }
      const preset = { target: { kind: 'field', id: pf.id, name: pf.name, type: pf.type }, value: isMultiType(pf.type) ? [] : '' };
      ed.draft.presets.fields.push(preset);
      sectionMessage('hf-fixed-message', 'info', '');
      renderPresets(ed);
      const value = document.getElementById(presetMeta(ed, preset).uid + '-value');
      (value && !value.matches('input, select, textarea') ? value.querySelector('input, select, textarea') : value)?.focus();
      announce('Fixed value for "' + pf.name + '" added. Choose its value.');
      ed.changed();
    }
  });
  return h('div', { class: 'hf-add-row' }, ctl.wrap, add);
}

// ------------------------------------------------------------------ tags

function renderTags(ed) {
  const box = document.getElementById('hf-tags-list');
  if (!box) return;
  const refs = ed.draft.presets.tags;
  const chips = refs.map((ref, index) => {
    const tag = catalogTag(ed, ref);
    return h('li', { class: 'hf-chip' },
      h('span', { text: ref.name }),
      tag && tag.ownerOnly ? h('span', { class: 'hf-hint', text: ' · visible only to ' + (tag.ownerName || 'its owner') }) : null,
      iconButton('remove', 'Remove the tag ' + ref.name, {
        id: 'hf-tag-remove-' + index,
        className: 'hf-btn-icon-danger',
        onClick: () => {
          ed.draft.presets.tags.splice(index, 1);
          renderPresets(ed);
          document.getElementById('hf-tags-title')?.focus();
          announce('Tag "' + ref.name + '" removed.');
          ed.changed();
        }
      }));
  });
  const ownerOnly = refs.map((ref) => catalogTag(ed, ref)).filter((t) => t && t.ownerOnly);
  put(box, 
    chips.length ? h('ul', { class: 'hf-chips', attrs: { 'aria-label': 'Tags always added' } }, chips) : null,
    ownerOnly.length
      ? notice('warning', h('p', { text: 'Only the owner can see ' + ownerOnly.map((t) => '"' + t.name + '"').join(', ') +
        '. Other agents will not see these tags on tickets. Share the tags in YouTrack if your team needs them.' }))
      : null,
    addTagRow(ed));
}

function addTagRow(ed) {
  if (!ed.catalog.tags) {
    return h('p', { class: 'hf-hint', text: ed.catalog.loading ? 'Loading the tags…' : 'The tags are not available.' });
  }
  const used = ed.draft.presets.tags.map((ref) => catalogTag(ed, ref));
  const free = ed.catalog.tags.filter((t) => used.indexOf(t) < 0);
  if (!free.length) return h('p', { class: 'hf-hint', text: 'There are no other tags to add. Create tags in YouTrack first.' });
  const select = h('select', { id: 'hf-tag-add-select', class: 'hf-select' },
    h('option', { value: '', text: 'Choose a tag…' }),
    free.map((t) => h('option', { value: t.id, text: t.name + (t.ownerOnly ? ' (visible only to ' + (t.ownerName || 'its owner') + ')' : '') })));
  const ctl = labeled('Add a tag', select);
  const add = button('Add tag', {
    id: 'hf-tag-add',
    onClick: (event, btn) => withBusy(btn, async () => {
      const tag = free.find((t) => t.id === select.value);
      if (!tag) {
        sectionMessage('hf-tags-message', 'warning', 'Choose a tag first.');
        select.focus();
        return;
      }
      if (ed.draft.presets.tags.length >= LIMITS.presetTags) {
        sectionMessage('hf-tags-message', 'warning', 'A form can add at most ' + LIMITS.presetTags + ' tags.');
        return;
      }
      try {
        ed.adding = ed.stampTag(tag);
        const ref = await ed.adding;
        if (ed.destroyed) return;
        if (!ed.draft.presets.tags.some((t) => t.key === ref.key)) ed.draft.presets.tags.push(ref);
        sectionMessage('hf-tags-message', 'info', '');
        renderPresets(ed);
        (document.getElementById('hf-tag-add-select') || document.getElementById('hf-tags-title'))?.focus();
        announce('Tag "' + ref.name + '" added.');
        ed.changed();
      } catch (e) {
        if (!ed.destroyed) sectionMessage('hf-tags-message', 'error', errorText(e));
      } finally {
        ed.adding = null;
      }
    })
  });
  return h('div', { class: 'hf-add-row' }, ctl.wrap, add);
}
