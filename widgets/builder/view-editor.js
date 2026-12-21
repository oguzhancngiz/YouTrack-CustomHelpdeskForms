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
 * Editor for one form: settings, fields, attachments, values every ticket gets, live preview and Save.
 * Every change runs FormCore.normalizeDefinition and shows its errors next to the matching control
 * (error paths such as 'fields.3.target' map to elements with data-error-for / data-path).
 */
import {
  h, button, badge, notice, errorNotice, textField, selectField, errorSlot, setMessages, openDialog, announce,
  debounce, withBusy, holdQuestions, viewHeading, keepFocus, keepInView, errorText, put, formatDate
} from './ui.js';
import { currentTheme } from './theme.js';
import { draftFromDef, projectErrors, adoptTypes, ownMessage, formStatus, onWebsite, writtenIn, siteLanguage, droppedText } from './model.js';
import { linkButtons, directLink } from './form-link.js';
import { updateEntry } from './online-form.js';
import { keepFormField } from './form-field.js';
import {
  fieldsSection, renderFieldList, renderCatalogStatus, fieldMeta, settleTargets, refreshFields, setExpanded, expandProblems, fixButtons
} from './editor-fields.js';
import { presetsSection, renderPresets } from './editor-presets.js';

const FormCore = window.FormCore;
const LIMITS = FormCore.LIMITS;
const REQUIRED_UNMAPPED = 'Choose where this required field is saved in the ticket. The form cannot be saved until you do.';
const PATH_RE = /^[a-z0-9.]{1,80}$/i;

/** Shows each error in the closest error slot of its path and marks the matching controls invalid. */
function applyErrors(root, errors, def) {
  const slots = new Map();
  root.querySelectorAll('[data-error-for]').forEach((slot) => slots.set(slot.dataset.errorFor, slot));
  const grouped = new Map();
  errors.forEach((err) => {
    const path = nearestPath(err.path, slots);
    if (!grouped.has(path)) grouped.set(path, new Set());
    grouped.get(path).add(err.code === 'requiredUnmapped' ? REQUIRED_UNMAPPED : ownMessage(def, err));
  });
  slots.forEach((slot, path) => setMessages(slot, Array.from(grouped.get(path) || [])));
  root.querySelectorAll('[data-path]').forEach((control) => {
    if (grouped.has(control.dataset.path) && /^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName)) {
      control.setAttribute('aria-invalid', 'true');
    } else control.removeAttribute('aria-invalid');
  });
}

function nearestPath(path, slots) {
  let p = typeof path === 'string' && PATH_RE.test(path) ? path : '';
  while (p) {
    if (slots.has(p)) return p;
    const dot = p.lastIndexOf('.');
    p = dot > 0 ? p.slice(0, dot) : '';
  }
  return 'form';
}

function notFoundView(app) {
  const el = h('section', { class: 'hf-view' },
    viewHeading('Form not found'),
    errorNotice('This form no longer exists. Someone may have deleted it.'),
    button('Back to all forms', { onClick: () => app.go('list') }));
  return { el, destroy() {}, canLeave: async () => true };
}

export function mountEditor(app, params) {
  if (params.key && !app.store.forms[params.key]) return notFoundView(app);

  const ed = {
    app,
    key: '',
    form: null,
    draft: null,
    meta: new WeakMap(),
    removed: null,
    published: false,
    baseline: '',
    dirty: false,
    errors: [],
    summaryShown: false,
    catalog: { fields: app.cache.fields, tags: app.cache.tags, loading: false, error: null },
    previewCtl: null,
    saving: false,
    refreshing: null,
    renderNow: null,
    summaryFromServer: false,
    // unsaved changes that this browser kept from an earlier visit, while the admin has not decided about them (offerKept)
    kept: null,
    destroyed: false
  };

  // ---------------------------------------------------------------- frame

  const heading = viewHeading('');
  const state = h('div');
  const summary = h('div', { class: 'hf-summary', hidden: true, attrs: { role: 'region', 'aria-labelledby': 'hf-summary-title' } });
  // The list of problems appears next to the Save button that was used: the page can be much taller than the screen.
  const summaryTop = h('div', null, summary);
  const summaryBottom = h('div');
  const messages = h('div', { class: 'hf-messages' });
  const main = h('div');
  const previewBox = h('div', { class: 'hf-preview', id: 'hf-preview' });
  const aside = h('aside', { class: 'hf-editor-aside', attrs: { 'aria-labelledby': 'hf-preview-title' } },
    h('h2', { id: 'hf-preview-title', text: 'Preview' }),
    h('p', { class: 'hf-hint', text: 'How the form looks on your website. The direct link shows the same fields in YouTrack\'s own design.' }),
    previewBox);
  // The save state is shown next to both Save buttons and read with them (aria-describedby).
  const dirtyTop = h('span', { class: 'hf-dirty', id: 'hf-dirty-top' });
  const dirtyNote = h('span', { class: 'hf-dirty', id: 'hf-dirty' });
  // A draft has "Save and publish…" and "Save draft", a published form "Save changes", which also updates its link.
  const saveTop = button('', { id: 'hf-save-top', describedBy: 'hf-dirty-top', onClick: (e, b) => save(b) });
  const saveBottom = button('', { id: 'hf-save', describedBy: 'hf-dirty', onClick: (e, b) => save(b) });
  const publishTop = button('Save and publish…', { id: 'hf-publish-top', variant: 'primary', describedBy: 'hf-dirty-top', onClick: (e, b) => save(b, true) });
  const publishBottom = button('Save and publish…', { id: 'hf-publish', variant: 'primary', describedBy: 'hf-dirty', onClick: (e, b) => save(b, true) });
  const problemsTop = button('', { id: 'hf-problems-top', className: 'hf-problems', onClick: () => showProblems(summaryTop) });
  const problemsBottom = button('', { id: 'hf-problems', className: 'hf-problems', onClick: () => showProblems(summaryBottom) });
  const shareBtn = button('Share', { id: 'hf-go-share', onClick: () => app.go('publish', { key: ed.key }) });
  const back = button('All forms', { variant: 'text', className: 'hf-back', onClick: () => app.go('list') });

  const el = h('section', { class: 'hf-view hf-editor-view' },
    h('div', { class: 'hf-header' },
      h('div', { class: 'hf-header-text' }, back, h('div', { class: 'hf-title-row' }, heading, state)),
      h('div', { class: 'hf-row hf-toolbar' }, problemsTop, dirtyTop, publishTop, saveTop, shareBtn)),
    summaryTop,
    messages,
    errorSlot('hf-form-error', 'form'),
    h('div', { class: 'hf-editor' },
      h('div', { class: 'hf-editor-main' }, main, summaryBottom,
        h('div', { class: 'hf-savebar' }, publishBottom, saveBottom, problemsBottom, dirtyNote,
          h('span', { class: 'hf-hint hf-shortcut', text: 'Ctrl+S saves' }))),
      aside));

  ed.changed = () => changed();
  ed.refreshErrors = () => {
    applyErrors(el, ed.errors, ed.draft);
    refreshFields(ed);
    const presets = document.getElementById('hf-presets');
    if (presets && ed.errors.some((e) => String(e.path).startsWith('presets'))) presets.open = true;
  };
  ed.focusPath = focusPath;
  ed.stampTag = stampTag;
  ed.isStamped = (tag) => app.cache.stamps.has(tag.id);

  // ---------------------------------------------------------------- state

  /** A new form in the language of the admin's YouTrack, with a title that no other form has. */
  function firstDefinition() {
    const def = FormCore.newDefinition(writtenIn({ locale: FormCore.AUTO }));
    def.locale = FormCore.AUTO;
    const { title } = def;
    const taken = Object.keys(app.store.forms).map((key) => app.store.forms[key].def.title);
    for (let n = 2; taken.indexOf(def.title) >= 0; n++) def.title = title + ' ' + n;
    return def;
  }

  /** Loads a form (or a new one) into the draft. */
  function load(form) {
    ed.form = form || null;
    ed.key = form ? form.key : '';
    ed.published = !!form;
    ed.linkOld = !!form && form.carrier.bound && (!form.carrier.page || form.carrier.page.rev !== form.rev);
    ed.meta = new WeakMap();
    ed.removed = null;
    ed.draft = draftFromDef(form ? form.def : firstDefinition());
    ed.draft.fields.forEach((field) => {
      if (field.target && field.target.kind === 'email') field.required = true;
      fieldMeta(ed, field).autoKey = !ed.published;
    });
    ed.baseline = JSON.stringify(FormCore.normalizeDefinition(ed.draft).def);
    ed.dirty = false;
  }

  /** YouTrack stored `def`, made of the fields `rows`, as `form`. The draft stays: the admin may have gone on editing it. */
  function keepDraft(form, def, rows) {
    if (!ed.key) app.drafts.remove(''); // the new form has its key now
    ed.form = form;
    ed.key = form.key;
    app.place.set('editor', { key: ed.key }); // a reload opens this form, not a new one
    ed.published = true;
    ed.baseline = JSON.stringify(def);
    // the key of a stored field no longer follows its label
    rows.forEach((field, i) => {
      field.key = def.fields[i].key;
      fieldMeta(ed, field).autoKey = false;
    });
    renderHeader();
    changed();
  }

  /** Checks the draft again. `keepSummary`: nothing was edited, so problems that only the server knows stay listed. */
  function changed(keepSummary = false) {
    const norm = FormCore.normalizeDefinition(ed.draft);
    ed.errors = norm.errors.concat(projectErrors(ed.draft, ed.catalog.fields));
    ed.refreshErrors();
    [problemsTop, problemsBottom].forEach((b) => {
      b.hidden = !ed.errors.length;
      b.textContent = ed.errors.length === 1 ? '1 problem to fix' : ed.errors.length + ' problems to fix';
    });
    if (ed.summaryShown && (ed.errors.length || !keepSummary || !ed.summaryFromServer)) renderSummary(false);
    ed.dirty = JSON.stringify(norm.def) !== ed.baseline;
    const saved = ed.dirty ? 'Unsaved changes' : ed.form ? 'All changes saved' : 'Not saved yet';
    [dirtyTop, dirtyNote].forEach((note) => {
      note.textContent = saved;
      note.classList.toggle('hf-dirty-on', ed.dirty);
    });
    schedulePreview();
    keepUnsaved();
  }

  // ---------------------------------------------------------------- unsaved changes in this browser (drafts.js)

  /** Keeps the draft while it differs from what is stored, so that it is not lost when YouTrack removes the frame. */
  function writeUnsaved() {
    if (ed.kept) return; // not over changes that the admin has not decided about yet
    if (!ed.dirty) {
      app.drafts.remove(ed.key);
      return;
    }
    app.drafts.write(ed.key, { rev: ed.form ? ed.form.rev : 0, title: ed.draft.title, base: ed.baseline, draft: ed.draft });
  }
  const keepUnsaved = debounce(writeUnsaved, 300);
  const flushUnsaved = () => {
    keepUnsaved.cancel();
    writeUnsaved();
  };

  /** Offers the changes that the admin made here before and did not save, if there are any. */
  async function offerKept() {
    const kept = await app.drafts.read(ed.key);
    if (ed.destroyed || !kept || ed.dirty || JSON.stringify(FormCore.normalizeDefinition(kept.draft).def) === ed.baseline) return;
    ed.kept = kept;
    const later = ed.form && kept.base !== ed.baseline;
    const box = notice('warning',
      h('p', { attrs: { role: 'status' }, text: (ed.form ? 'You changed this form on ' : 'You started a new form ("' + (kept.title || 'Untitled') + '") on ') +
        formatDate(kept.at) + ' and left without saving. This browser kept your changes.' +
        (later ? ' The form was saved again since then; your version replaces that one when you save it.' : '') }),
      h('div', { class: 'hf-row' },
        button(ed.form ? 'Restore my changes' : 'Continue with it', { id: 'hf-kept-restore', variant: 'primary', small: true, onClick: () => restoreKept() }),
        button('Discard them', { id: 'hf-kept-discard', small: true, onClick: () => discardKept() })));
    box.classList.add('hf-kept');
    put(messages, box);
  }

  function restoreKept() {
    const { draft } = ed.kept;
    ed.kept = null;
    ed.draft = draft;
    ed.meta = new WeakMap();
    ed.removed = null;
    // the keys of a stored form stay; those of a new one follow their labels until it is saved
    ed.draft.fields.forEach((field) => { fieldMeta(ed, field).autoKey = !ed.published; });
    put(messages);
    renderAll();
    document.getElementById('hf-set-title')?.focus();
    announce('Your changes are back. Save them to keep them.');
  }

  function discardKept() {
    ed.kept = null;
    app.drafts.remove(ed.key);
    put(messages);
    heading.focus();
    announce('The kept changes were discarded.');
  }

  async function stampTag(tag) {
    const cached = app.cache.stamps.get(tag.id);
    if (cached) return cached;
    const ref = await app.api.stampTag(tag);
    app.cache.stamps.set(tag.id, ref);
    return ref;
  }

  // ---------------------------------------------------------------- rendering

  function renderHeader() {
    const f = ed.form;
    heading.textContent = f ? 'Edit form: ' + (f.def.title || f.key) : 'New form';
    const published = !!f && f.carrier.bound;
    put(state, f && badge(...formStatus(f)));
    [saveTop, saveBottom].forEach((b) => {
      b.textContent = published ? 'Save changes' : 'Save draft';
      b.classList.toggle('hf-btn-primary', published);
      b.classList.toggle('hf-btn-default', !published);
    });
    publishTop.hidden = publishBottom.hidden = published;
    shareBtn.hidden = !published;
  }

  function renderAll() {
    renderHeader();
    keepFocus(() => {
      put(main, settingsSection(), fieldsSection(ed), presetsSection(ed));
      renderCatalogStatus(ed, loadCatalog);
      renderFieldList(ed);
      renderPresets(ed);
    });
    changed();
    schedulePreview.cancel();
    renderPreview();
  }

  function settingsSection() {
    const d = ed.draft;
    const title = textField({
      id: 'hf-set-title', label: 'Title', value: d.title, maxLength: LIMITS.title, path: 'title',
      hint: 'Shown at the top of the form.',
      onInput: (v) => { d.title = v; changed(); }
    });
    const lang = selectField({
      id: 'hf-set-locale', label: 'Language', value: d.locale === FormCore.AUTO ? d.locale : FormCore.locale(d.locale),
      options: [{ value: FormCore.AUTO, label: 'YouTrack language of the viewer' }, { value: 'en', label: 'English' }, { value: 'de', label: 'Deutsch' },
        { value: 'tr', label: 'Türkçe' }],
      hint: languageHint(d),
      onChange: (v) => {
        translateStarters(d, v);
        renderAll();
      }
    });
    const intro = textField({
      id: 'hf-set-intro', label: 'Introduction', multiline: true, rows: 3, value: d.intro, maxLength: LIMITS.intro,
      hint: 'Optional text above the fields.',
      onInput: (v) => { d.intro = v; changed(); }
    });
    const submit = textField({
      id: 'hf-set-submit', label: 'Button label', value: d.submitLabel, maxLength: LIMITS.submitLabel,
      placeholder: FormCore.t(writtenIn(d), 'send'), hint: 'Leave empty to use the default shown in the box. The direct link always has YouTrack\'s own button.',
      onInput: (v) => { d.submitLabel = v; changed(); }
    });
    const success = textField({
      id: 'hf-set-success', label: 'Message after sending', multiline: true, rows: 2, value: d.successMessage,
      maxLength: LIMITS.successMessage, placeholder: FormCore.t(writtenIn(d), 'success'),
      hint: 'Shown after sending on the direct link, and on your own website when YouTrack allows it (Share). ' +
        'Leave empty to use the default shown in the box.',
      onInput: (v) => { d.successMessage = v; changed(); }
    });
    return h('section', { class: 'hf-section', attrs: { 'aria-labelledby': 'hf-settings-title' } },
      h('h2', { id: 'hf-settings-title', text: 'Form' }),
      h('div', { class: 'hf-grid-2' }, title.wrap, lang.wrap),
      h('details', { class: 'hf-details', open: !!ed.textsOpen, on: { toggle: (event) => { ed.textsOpen = event.target.open; } } },
        h('summary', { id: 'hf-set-more', text: 'Introduction, button label and message after sending' }),
        intro.wrap,
        h('div', { class: 'hf-grid-2' }, submit.wrap, success.wrap)));
  }

  function languageHint(d) {
    if (d.locale === FormCore.AUTO) {
      return 'For error messages and similar texts: that of YouTrack on the direct link, and of the browser on your website.';
    }
    return 'For error messages and similar texts.' + (d.locale === siteLanguage() ? ''
      : ' On the direct link, "Email address" and "Send" stay in YouTrack\'s language; your label stands above the email box.');
  }

  /** Changes the language. The title and labels that every new form starts with follow, unless somebody changed them. */
  function translateStarters(d, locale) {
    d.locale = locale;
    if (locale === FormCore.AUTO) return; // what is there has a language already
    const to = FormCore.newDefinition(locale);
    const all = Object.keys(FormCore.MESSAGES).map((lang) => FormCore.newDefinition(lang));
    const from = all.find((def) => d.title.replace(/ \d+$/, '') === def.title);
    if (from) d.title = to.title + d.title.slice(from.title.length);
    d.fields.forEach((field) => {
      const at = all.map((def) => def.fields.findIndex((f) => f.label === field.label)).find((i) => i >= 0);
      if (at !== undefined) field.label = to.fields[at].label;
    });
  }

  // ---------------------------------------------------------------- errors summary

  function focusPath(path) {
    let p = typeof path === 'string' && PATH_RE.test(path) ? path : '';
    while (p) {
      const target = el.querySelector('[data-path="' + p + '"]');
      if (target) {
        const details = target.closest('details');
        if (details) details.open = true;
        const row = target.closest('.hf-field');
        const field = row && ed.draft.fields.find((f) => fieldMeta(ed, f).uid === row.id);
        if (field) {
          setExpanded(ed, field, true);
          refreshFields(ed);
        }
        keepInView(target, 'center');
        target.focus({ preventScroll: true });
        return;
      }
      const dot = p.lastIndexOf('.');
      p = dot > 0 ? p.slice(0, dot) : '';
    }
    heading.focus();
  }

  function renderSummary(focus, errors = ed.errors, intro = '') {
    if (!errors.length) {
      summary.hidden = true;
      put(summary);
      ed.summaryShown = false;
      return;
    }
    const title = intro || (errors.length === 1
      ? 'Fix this problem to save the form:'
      : 'Fix these ' + errors.length + ' problems to save the form:');
    const shown = summary.contains(document.activeElement);
    put(summary,
      h('h2', { id: 'hf-summary-title', tabIndex: -1, text: title }),
      h('ul', null, errors.map((err) => h('li', null,
        h('button', { type: 'button', class: 'hf-link', text: err.message, on: { click: () => focusPath(err.path) } }),
        ...fixButtons(ed, err, 'hf-summary-fix-')))));
    summary.hidden = false;
    ed.summaryShown = true;
    ed.summaryFromServer = !!intro;
    if (focus || shown) summary.querySelector('h2').focus({ preventScroll: true });
    if (focus) keepInView(summary);
  }

  /** Lists the problems in `slot`, next to the button that was used, and opens the rows that have one. */
  function showProblems(slot) {
    slot.append(summary);
    expandProblems(ed);
    renderSummary(true);
  }

  // ---------------------------------------------------------------- save

  function findSavedKey(res, before, def) {
    const forms = app.store.forms;
    if (res && typeof res.key === 'string' && forms[res.key]) return res.key;
    if (ed.key && forms[ed.key]) return ed.key;
    const added = Object.keys(forms).filter((k) => !before.has(k));
    if (added.length === 1) return added[0];
    const sameTitle = Object.keys(forms).map((k) => forms[k]).filter((f) => f.def.title === def.title)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return sameTitle.length ? sameTitle[0].key : '';
  }

  /** Saves the form. `publish`: then opens the page where a draft gets its link. */
  async function save(btn, publish = false) {
    if (ed.saving) return;
    ed.saving = true;
    try {
      // A "Saved to" choice that still waits for its tag is part of what the admin saves.
      if (ed.adding) await ed.adding.catch(() => {});
      const failed = await settleTargets(ed);
      if (ed.destroyed) return;
      if (failed.length) {
        // Saving now would drop that choice without a word: stop, and show the field whose row says why.
        focusPath('fields.' + ed.draft.fields.indexOf(failed[0]) + '.target');
        return;
      }
      changed();
      if (ed.errors.some((e) => /^project/.test(e.code))) {
        // the admin may just have fixed the project in another window
        if (ed.renderNow) ed.renderNow();
        await withBusy(btn, refreshCatalog);
        if (ed.destroyed) return;
        changed();
      }
      const slot = btn === saveBottom || btn === publishBottom ? summaryBottom : summaryTop;
      if (ed.errors.length) {
        showProblems(slot);
        return;
      }
      // What is stored decides, not what was loaded: the project may have given the fields new ids or types (takeTypes).
      if (ed.form && JSON.stringify(FormCore.normalizeDefinition(ed.draft).def) === JSON.stringify(ed.form.def)) {
        if (publish) await app.go('publish', { key: ed.key });
        else if (ed.linkOld) showSaved({}); // the link did not follow the last save: try again
        else showUnchanged();
        return;
      }
      await withBusy(btn, async () => {
        const def = FormCore.normalizeDefinition(ed.draft).def;
        const rows = ed.draft.fields.slice();
        const before = new Set(Object.keys(app.store.forms));
        const oldRev = ed.form ? ed.form.rev : 0;
        // a new form: what was sent without an answer (below)
        if (!ed.key) ed.sent = ed.sent || { before, defs: [] };
        const body = () => {
          if (!ed.key) {
            // the form is there already when only the answer to an earlier try got lost: a second one must not be made
            const made = Object.keys(app.store.forms).find((k) => !ed.sent.before.has(k) && ed.sent.defs.indexOf(JSON.stringify(app.store.forms[k].def)) >= 0);
            return made ? { key: made, def } : { def };
          }
          // Another admin may have saved this form, also while its link was being updated. Changes of other forms do not matter,
          // and when it already is as it should be, the answer to an earlier try got lost.
          const latest = app.store.forms[ed.key];
          const isNow = (what) => !!latest && JSON.stringify(latest.def) === JSON.stringify(what);
          if (!isNow(ed.form.def) && !isNow(def)) throw Object.assign(new Error('changed'), { conflict: true });
          return { key: ed.key, def };
        };
        try {
          ed.writing = app.api.write('form/save', body);
          const res = await ed.writing;
          if (ed.destroyed) return;
          const key = findSavedKey(res, ed.sent ? ed.sent.before : before, def);
          if (!key) throw new Error('The form was saved, but the builder could not find it afterwards. Open the list of forms.');
          keepDraft(app.store.forms[key], def, rows);
          // what does not fit the project is only said here, so then the admin reads it before the next page
          const warned = Array.isArray(res.warnings) && res.warnings.length > 0;
          if (publish && !warned && (await app.go('publish', { key }))) return;
          renderSummary(false, []);
          showSaved(res, ed.form.rev !== oldRev);
          // a new title, or a new field that the form fills: "Form" and the conditions follow (after the link)
          keepFormField(app);
        } catch (e) {
          // no answer: the form may be stored
          if (!ed.key && ed.sent && !(e.status >= 400 && e.status < 500)) ed.sent.defs.push(JSON.stringify(def));
          slot.append(summary);
          handleSaveError(e);
        } finally {
          ed.writing = null;
        }
      });
    } finally {
      ed.saving = false;
    }
  }

  function showUnchanged() {
    const text = 'There are no changes to save.';
    put(messages, notice('info', h('p', { text })));
    keepInView(messages);
    announce(text);
  }

  function showSaved(res, changedForCustomers = false) {
    const f = ed.form;
    const text = f.carrier.bound ? 'Saved.' : 'Draft saved. Publish it when it is ready.';
    const dropped = Array.isArray(res.dropped) ? res.dropped.filter((r) => Number.isInteger(r)) : [];
    const warnings = Array.isArray(res.warnings) ? res.warnings.filter((w) => w && typeof w.message === 'string') : [];
    const extra = [];
    if (dropped.length) {
      extra.push(h('p', { text: droppedText(dropped) }));
    }
    if (warnings.length) {
      extra.push(h('p', { text: 'Some settings do not fit the project:' }),
        h('ul', null, warnings.slice(0, 20).map((w) => h('li', null,
          h('button', { type: 'button', class: 'hf-link', text: w.message, on: { click: () => focusPath(w.path) } })))));
    }
    const line = h('p', { attrs: { role: 'status' }, text });
    const actions = h('div', { class: 'hf-row' });
    put(messages, notice(dropped.length || warnings.length ? 'warning' : 'success', line, ...extra, f.carrier.bound ? actions : null));
    // inside YouTrack the frame is as tall as the page, so the message may be far above the button that saved;
    // before afterSave, because holdQuestions comes back to what was shown last
    keepInView(messages);
    if (f.carrier.bound) afterSave(f, line, actions, changedForCustomers);
    announce(text);
  }

  /** Puts the saved version online, and says so in `line` of the message. */
  async function afterSave(form, line, actions, changedForCustomers) {
    const website = changedForCustomers && onWebsite(form)
      ? h('p', null, 'The form on your website stays as it was until you paste the new code there. ',
        button('Get the code', { small: true, onClick: () => app.go('publish', { key: form.key, open: 'website' }) }))
      : null;
    const update = async () => {
      const release = holdQuestions();
      try {
        await updateEntry(app, form.key, { onStep: (step) => { line.textContent = 'Saved. ' + step; } });
        ed.linkOld = false;
        line.textContent = 'Saved. The link shows the new version.';
        if (website && !website.isConnected) line.after(website);
        const had = actions.contains(document.activeElement);
        put(actions, ...linkButtons({ url: directLink(form, app.base), idPrefix: 'hf-saved-', onBlocked: (text) => { line.textContent = text; } }));
        if (had) actions.querySelector('button').focus({ preventScroll: true });
      } catch (e) {
        ed.linkOld = true;
        line.textContent = 'Saved, but the link still shows the earlier version. ' + errorText(e);
        keepFocus(() => put(actions, button('Update direct link', { id: 'hf-saved-update', small: true, onClick: (event, btn) => withBusy(btn, update) })));
      } finally {
        release();
      }
    };
    await update();
  }

  function handleSaveError(e) {
    if (e.conflict) {
      const latest = ed.key ? app.store.forms[ed.key] : null;
      let text = 'Someone else changed the forms of this project while you were editing. Your changes are still here. ' +
        'Check them and save again; saving replaces the other version of this form.';
      if (ed.key && !latest) {
        text = 'Someone else deleted this form while you were editing. Your changes are still here; saving creates the form again.';
        ed.key = '';
        app.place.set('editor', {});
        ed.form = null;
        ed.published = false;
      } else if (latest) {
        ed.form = latest;
        ed.baseline = JSON.stringify(FormCore.normalizeDefinition(draftFromDef(latest.def)).def);
      }
      renderHeader();
      changed();
      const box = notice('warning', h('p', { attrs: { role: 'alert' }, text }));
      box.tabIndex = -1;
      put(messages, box);
      // The warning is at the top of the editor, maybe far above the Save button that was used.
      box.focus({ preventScroll: true });
      keepInView(box);
      return;
    }
    const serverErrors = e.status === 400 && e.data && Array.isArray(e.data.errors)
      ? e.data.errors.filter((x) => x && typeof x.message === 'string')
        .map((x) => ({ path: String(x.path || 'form'), code: String(x.code || ''), message: x.message }))
      : [];
    if (serverErrors.length) {
      put(messages);
      renderSummary(true, serverErrors, 'YouTrack did not save the form. Fix these problems:');
      // the project may have changed since its fields were loaded
      refreshCatalog();
      return;
    }
    put(messages, errorNotice(e, () => save(saveBottom), 'Save again'));
    messages.querySelector('button')?.focus();
  }

  // ---------------------------------------------------------------- preview

  function destroyPreview() {
    if (ed.previewCtl && typeof ed.previewCtl.destroy === 'function') {
      try {
        ed.previewCtl.destroy();
      } catch (e) {
        // A failing preview must not break the editor.
      }
    }
    ed.previewCtl = null;
  }

  function renderPreview() {
    if (ed.destroyed) return;
    destroyPreview();
    if (typeof window.hfRunForm !== 'function') {
      put(previewBox, notice('info', h('p', { text: 'The preview is not available because the form runtime did not load.' })));
      return;
    }
    const active = document.activeElement;
    // The runtime attaches a shadow root, which an element can have only once: use a fresh mount each time.
    const mount = h('div', { class: 'hf-preview-mount', dataset: { hfTheme: currentTheme() } });
    put(previewBox, mount);
    try {
      const def = FormCore.normalizeDefinition(ed.draft).def;
      ed.previewCtl = window.hfRunForm(FormCore, {
        v: 1, base: '', carrier: '', form: ed.key || 'preview', rev: 0, def: FormCore.publicDefinition(def),
        captchaSiteKey: '', cors: false, preview: true, language: writtenIn(def)
      }, mount);
    } catch (e) {
      put(previewBox, errorNotice('The preview could not be shown: ' + errorText(e)));
    }
    if (active && active.isConnected && document.activeElement !== active && !aside.contains(active)) {
      active.focus({ preventScroll: true });
    }
  }

  const schedulePreview = debounce(renderPreview, 350);

  // ---------------------------------------------------------------- catalog (custom fields and tags)

  async function loadCatalog() {
    if (ed.catalog.loading) return;
    ed.catalog.loading = true;
    ed.catalog.error = null;
    renderCatalogStatus(ed, loadCatalog);
    const [fields, tags] = await fetchCatalog();
    if (ed.destroyed) return;
    ed.catalog.loading = false;
    const failed = [fields, tags].find((r) => r.status === 'rejected');
    ed.catalog.error = failed ? failed.reason : null;
    renderCatalogStatus(ed, loadCatalog);
    useCatalog(fields, tags);
  }

  /** Loads the project's fields and tags again without a word: they may have changed since the builder was opened. */
  function refreshCatalog() {
    if (ed.catalog.loading) return Promise.resolve();
    if (!ed.refreshing) ed.refreshing = loadQuietly().finally(() => { ed.refreshing = null; });
    return ed.refreshing;
  }

  async function loadQuietly() {
    const [fields, tags] = await fetchCatalog();
    if (ed.destroyed) return;
    if (ed.catalog.error && fields.status === 'fulfilled' && tags.status === 'fulfilled') {
      ed.catalog.error = null;
      renderCatalogStatus(ed, loadCatalog);
    }
    const same = (result, current) => result.status === 'rejected' || JSON.stringify(result.value) === JSON.stringify(current);
    if (same(fields, ed.catalog.fields) && same(tags, ed.catalog.tags)) return;
    // Rendering the rows again would close a list that is open, so that waits, but not for a save.
    const active = document.activeElement;
    if (!ed.saving && active && active.tagName === 'SELECT' && main.contains(active)) {
      await new Promise((resolve) => {
        ed.renderNow = resolve;
        active.addEventListener('blur', resolve, { once: true });
      });
      ed.renderNow = null;
      if (ed.destroyed) return;
    }
    useCatalog(fields, tags);
  }

  function fetchCatalog() {
    return Promise.allSettled([app.api.projectFields(), app.api.tags()]);
  }

  function useCatalog(fields, tags) {
    if (fields.status === 'fulfilled') app.cache.fields = ed.catalog.fields = fields.value;
    if (tags.status === 'fulfilled') app.cache.tags = ed.catalog.tags = tags.value;
    takeTypes();
    renderFieldList(ed);
    renderPresets(ed);
    changed(true);
  }

  /** A field that changed its type in YouTrack and still takes the value needs nothing from the admin. */
  function takeTypes() {
    if (!ed.catalog.fields) return;
    adoptTypes(ed.draft, ed.catalog.fields);
    if (!ed.dirty) ed.baseline = JSON.stringify(FormCore.normalizeDefinition(ed.draft).def);
  }

  function onVisible() {
    if (document.hidden) flushUnsaved();
    else refreshCatalog();
  }

  // ---------------------------------------------------------------- leaving
  // No beforeunload prompt: the frame's sandbox blocks it, and YouTrack removes the frame without asking when the
  // admin opens another page, goes back or closes the tab. So canLeave asks inside the builder, and for everything else the
  // draft is kept in this browser (keepUnsaved) and offered again (offerKept).

  function onKeyDown(event) {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && String(event.key || '').toLowerCase() === 's') {
      event.preventDefault();
      if (!document.querySelector('dialog[open]')) save(saveTop);
    }
  }

  async function canLeave() {
    // a save that is on its way decides first whether there is anything left to lose
    if (ed.writing) await ed.writing.catch(() => {});
    if (ed.adding) await ed.adding.catch(() => {});
    // A "Saved to" choice that still waits for its tag is a change too.
    await settleTargets(ed);
    if (!ed.dirty) return true;
    const choice = await askToSave();
    if (choice === 'discard') {
      app.drafts.remove(ed.key);
      ed.discarded = true;
      return true;
    }
    if (choice !== 'save') return false;
    await save(saveTop);
    // a problem in the form, or an answer of YouTrack that did not come: the editor stays and says what to do
    return !ed.destroyed && !ed.dirty && !!ed.form;
  }

  /** 'save', 'discard', or undefined to keep editing. */
  function askToSave() {
    let dlg = null;
    const choose = (value) => () => dlg.close(value);
    const saveBtn = button(ed.form && ed.form.carrier.bound ? 'Save changes' : 'Save draft', { id: 'hf-leave-save', variant: 'primary', onClick: choose('save') });
    dlg = openDialog({
      title: 'Save your changes?',
      content: [h('p', { text: 'You changed this form and did not save it. If you leave without saving, the changes are lost.' })],
      actions: [
        saveBtn,
        button('Leave without saving', { id: 'hf-leave-discard', variant: 'danger', onClick: choose('discard') }),
        button('Keep editing', { id: 'hf-leave-stay', onClick: choose(undefined) })
      ],
      initialFocus: () => saveBtn
    });
    return dlg.done;
  }

  function destroy() {
    if (!ed.discarded) flushUnsaved();
    ed.destroyed = true;
    window.removeEventListener('pagehide', flushUnsaved);
    document.removeEventListener('visibilitychange', onVisible);
    document.removeEventListener('keydown', onKeyDown);
    schedulePreview.cancel();
    destroyPreview();
  }

  function mounted() {
    if (ed.catalog.fields) takeTypes();
    renderAll();
    // "Fix this form" in the list: open what is wrong instead of leaving the admin to look for it
    if (params.fix && ed.errors.length) showProblems(summaryTop);
    if (!ed.catalog.fields || !ed.catalog.tags) loadCatalog();
    else refreshCatalog();
    document.addEventListener('visibilitychange', onVisible);
    // on the document: after a click on an empty place nothing in the editor has the focus
    document.addEventListener('keydown', onKeyDown);
    // YouTrack removes the frame: what was typed in the last moment counts, too
    window.addEventListener('pagehide', flushUnsaved);
    offerKept();
  }

  load(params.key ? app.store.forms[params.key] : null);
  return { el, destroy, canLeave, mounted };
}
