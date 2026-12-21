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
 * Form list: every form of the project with its status, plus backup export and import.
 */
import {
  h, button, badge, notice, errorNotice, confirmDialog, openDialog, announce, withBusy, downloadText, formatDate,
  viewHeading, keepFocus, keepInView, holdQuestions, put, errorText
} from './ui.js';
import { linkButtons, directLink } from './form-link.js';
import { projectErrors, formStatus, onWebsite, savedText, droppedText } from './model.js';
import { linkTrouble, updateEntry, comparePage, addedBoxes, addedText } from './online-form.js';
import { onlyHere, updatesRunning } from './label-fields.js';
import { nameList } from './label-dialog.js';
import { formFieldPlan, formFieldCurrent, applyFormField, keepFormField } from './form-field.js';

const FormCore = window.FormCore;
// more than the backup of a full store (MAX_STORE_CHARS in backend.js) in any script, also with line breaks
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
const MAX_REV = 1e6; // as in importForms (backend.js)

function sortedForms(store) {
  return Object.keys(store.forms).map((key) => store.forms[key])
    .sort((a, b) => a.def.title.localeCompare(b.def.title) || a.key.localeCompare(b.key));
}

function updatedLine(form) {
  return form.updatedAt ? 'Updated ' + formatDate(form.updatedAt) + (form.updatedBy ? ' by ' + form.updatedBy : '') : '';
}

/**
 * The older versions of a backup form that the backend keeps (backend.js importForms does the same checks): a whole
 * revision from 1 to below the form's revision, each revision once, and a definition that the rule can work with.
 */
function olderVersions(list, rev) {
  const seen = new Set();
  const versions = [];
  (Array.isArray(list) ? list : []).slice(0, FormCore.LIMITS.history).forEach((entry) => {
    if (!entry || typeof entry !== 'object' || !Number.isInteger(entry.rev)) return;
    if (entry.rev < 1 || entry.rev >= rev || seen.has(entry.rev)) return;
    const norm = FormCore.normalizeDefinition(entry.def);
    if (norm.errors.some((e) => !e.soft && !e.path.startsWith('presets'))) return;
    seen.add(entry.rev);
    versions.push({ rev: entry.rev, def: norm.def });
  });
  return versions;
}

function versionCount(count) {
  return count === 1 ? '1 older version' : count + ' older versions';
}

export function mountList(app) {
  const el = h('section', { class: 'hf-view', attrs: { 'aria-labelledby': 'hf-list-title' } });
  const messages = h('div', { class: 'hf-messages' });
  const kept = h('div');
  const listArea = h('div');
  // what is wrong with the direct links: form key → 'gone' | 'off' | 'boxes' | 'old' (linkTrouble)
  const trouble = new Map();
  const added = new Map(); // form key → the names of the boxes, for 'boxes'
  const stopped = (form) => form.carrier.bound && form.status !== 'paused' && (!form.carrier.page || ['gone', 'off'].indexOf(trouble.get(form.key)) >= 0);
  const fileInput = h('input', {
    type: 'file', accept: '.json,application/json', class: 'hf-sr-only', tabIndex: -1,
    attrs: { 'aria-hidden': 'true' }
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (file) importFile(file);
  });

  function showMessage(node) {
    put(messages, node);
  }

  function showError(error) {
    // errorNotice has role="alert", so screen readers read it once; announce() here would read it a second time
    showMessage(errorNotice(error));
    rerender();
    // inside YouTrack the frame is as tall as its content, so the message may be far above the card that failed
    keepInView(messages);
  }

  // ---------------------------------------------------------------- list

  /**
   * Rebuilds the list after a change. Keyboard focus stays on the same button (the buttons have stable ids); when
   * that button is gone, focus moves to the heading instead of falling to the page.
   */
  function rerender() {
    const hadFocus = listArea.contains(document.activeElement);
    keepFocus(render);
    if (hadFocus && !el.contains(document.activeElement)) el.querySelector('h1').focus();
  }

  function render() {
    const forms = sortedForms(app.store);
    // while there is nothing to list, the box below has the button and says what happens
    toolbar.hidden = intro.hidden = !forms.length;
    if (!forms.length) {
      put(listArea, emptyState());
      return;
    }
    const touched = forms.filter((form) => trouble.get(form.key) === 'boxes');
    put(listArea,
      touched.length > 1 ? notice('warning',
        h('p', { text: touched.length + ' links also show boxes of YouTrack, such as "Description". YouTrack adds them when somebody opens "Edit form" in Online Forms. Change your forms only here.' }),
        h('p', null, button('Remove them from all ' + touched.length + ' links', { id: 'hf-boxes-all', small: true, variant: 'primary', onClick: (event, btn) => updatePages(touched, btn) }))) : null,
      h('ul', { class: 'hf-forms', attrs: { 'aria-label': 'Forms' } }, forms.map(formCard)),
      h('div', { class: 'hf-row hf-list-foot' },
        button('Export backup', { id: 'hf-export', small: true, variant: 'text', onClick: exportBackup }),
        button('Import backup', { id: 'hf-import', small: true, variant: 'text', onClick: () => fileInput.click() })),
      ticketFieldsPart());
  }

  // ---------------------------------------------------------------- the fields of each form on its tickets (form-field.js)

  function ticketFieldsPart() {
    const setup = app.store.formField;
    const fields = app.cache.fields;
    const body = [];
    if (!fields) body.push(h('p', { class: 'hf-hint', text: 'Loading the fields of the project…' }));
    else if (setup.on) {
      body.push(h('p', { text: 'Each ticket shows only the fields of its form. The field "' + setup.name + '" says which form a ticket came from; ' +
        'tickets from email and other channels show all fields.' }));
      const error = app.cache.formFieldError;
      if (error || !formFieldCurrent(app.store, fields)) {
        body.push(notice('warning', h('p', { text: (error ? 'The fields could not be brought up to date: ' + errorText(error) : 'Some fields do not follow the forms yet.') }),
          h('p', null, button('Update the fields', { id: 'hf-ticket-fields-update', small: true, variant: 'primary', onClick: (e, btn) => setTicketFields(btn, true) }))));
      }
      body.push(h('div', { class: 'hf-row' }, button('Show all fields again…', { id: 'hf-ticket-fields-off', small: true, onClick: (e, btn) => askTicketFields(btn, false) })));
    } else {
      body.push(h('p', { text: 'Every ticket shows all custom fields of the project. You can show on each ticket only the fields that its form fills.' }),
        h('div', { class: 'hf-row' }, button('Show only the fields of each form…', { id: 'hf-ticket-fields-on', small: true, onClick: (e, btn) => askTicketFields(btn, true) })));
    }
    return h('section', { class: 'hf-section hf-ticket-fields', attrs: { 'aria-labelledby': 'hf-ticket-fields-title' } },
      h('h2', { id: 'hf-ticket-fields-title', text: 'Fields on tickets' }), ...body);
  }

  async function askTicketFields(btn, on) {
    const fields = app.cache.fields || [];
    const plan = formFieldPlan(app.store, fields, on);
    const title = (key) => app.store.forms[key].def.title || key;
    const item = (c) => h('li', null, h('strong', { text: c.pf.name }), ': ' + c.forms.map(title).join(', '));
    const content = on ? [
      h('p', { text: (plan.field ? 'The field "' + plan.field.name + '"' : 'A new list field "Form"') + ' gets the titles of your forms, and every ticket from a form gets its title there.' }),
      plan.conditions.length ? h('p', { text: 'These fields are then shown only on tickets of the forms that fill them, and on tickets without a form:' }) : null,
      plan.conditions.length ? h('ul', null, plan.conditions.filter((c) => c.forms).map(item)) : h('p', { text: 'No field needs a condition now. Fields that your forms fill later get one when you save the form.' }),
      plan.kept.length ? h('p', { class: 'hf-hint', text: 'Shown on every ticket: ' + plan.kept.map((k) => k.pf.name + ' (' + k.why + ')').join(', ') + '. Fields that no form fills stay as they are, too.' }) : null,
      h('p', { class: 'hf-hint', text: 'A hidden field cannot be filled on that ticket, also not by agents. Change the form of the ticket, or come back here, to show it again. ' +
        'YouTrack may ask you to approve each change.' })
    ] : [
      h('p', { text: 'All fields are shown on all tickets again. The field "' + app.store.formField.name + '" stays, so tickets keep the name of their form; ' +
        'you can remove it in Project settings > Custom Fields.' })
    ];
    const ok = await confirmDialog({
      title: on ? 'Show only the fields of each form?' : 'Show all fields again?',
      body: content,
      confirmLabel: on ? 'Set up' : 'Show all fields',
      returnFocus: () => btn
    });
    if (ok) await setTicketFields(btn, on);
  }

  async function setTicketFields(btn, on) {
    await withBusy(btn, async () => {
      const release = holdQuestions();
      try {
        await applyFormField(app, on, { onStep: (text) => { btn.textContent = text; } });
        app.cache.formFieldError = null;
        showMessage(notice('success', h('p', { attrs: { role: 'status' }, text: on ? 'Each ticket now shows only the fields of its form.' : 'All tickets show all fields again.' })));
      } catch (e) {
        app.cache.formFieldError = on ? e : null;
        showError(e);
      } finally {
        release();
      }
    });
    rerender();
    keepInView(messages);
  }

  /** The way to the first ticket, for the empty list and for "How it works". */
  function wayToTicket() {
    const step = (name, text) => h('li', null, h('strong', { text: name }), ' ' + text);
    return h('ol', { class: 'hf-way' },
      step('Design', 'the form: your own labels, which answers are required, and where each answer is saved in the ticket.'),
      step('Publish', 'it. You get a link.'),
      step('Share', 'the link, or put the form on your website. Customers do not need an account.'));
  }

  function emptyState() {
    return h('div', { class: 'hf-empty' },
      h('h2', { text: 'Create your first form' }),
      h('p', { text: 'Each request becomes a ticket in ' + (app.project.name || 'this project') + '.' }),
      wayToTicket(),
      h('div', { class: 'hf-row' },
        button('New form', { id: 'hf-empty-create', variant: 'primary', onClick: newForm }),
        button('Import a backup', { id: 'hf-empty-import', variant: 'text', onClick: () => fileInput.click() })));
  }

  function formCard(form) {
    const titleId = 'hf-form-' + form.key;
    // form keys never contain "_", so these ids cannot clash with the ids of another card
    const actionId = (name) => titleId + '_' + name;
    const published = form.carrier.bound;
    const paused = form.status === 'paused';
    return h('li', { class: 'hf-card hf-form-card', attrs: { 'aria-labelledby': titleId } },
      h('div', { class: 'hf-form-head' },
        h('h2', { class: 'hf-form-title', id: titleId, text: form.def.title || form.key }),
        badge(...(stopped(form) ? ['error', 'Not working'] : formStatus(form)))),
      published
        ? linkRows(form, titleId, actionId)
        : h('p', { class: 'hf-muted', text: 'Not online yet. Publish it to get the link for your customers.' }),
      troubleNotice(form, actionId),
      projectNotice(form, actionId),
      h('div', { class: 'hf-row hf-form-actions' },
        published ? null : button('Publish…', {
          id: actionId('publish'), variant: 'primary', describedBy: titleId, onClick: () => app.go('publish', { key: form.key })
        }),
        button('Edit', { id: actionId('edit'), describedBy: titleId, onClick: () => app.go('editor', { key: form.key }) }),
        published ? button('Share', { id: actionId('share'), describedBy: titleId, onClick: () => app.go('publish', { key: form.key }) }) : null,
        published ? button(paused ? 'Resume' : 'Pause', {
          id: actionId('status'),
          describedBy: titleId,
          onClick: (event, btn) => setStatus(form, paused ? 'live' : 'paused', btn)
        }) : null,
        h('span', { class: 'hf-muted hf-small hf-form-updated', text: updatedLine(form) }),
        button('Delete', { id: actionId('delete'), variant: 'text', className: 'hf-btn-text-danger', describedBy: titleId, onClick: () => removeForm(form.key) })));
  }

  /** Problems of a stored form: a newer rule of the app, or fields and values that the project no longer has. */
  function formProblems(form) {
    return FormCore.normalizeDefinition(form.def).errors.concat(projectErrors(form.def, app.cache.fields));
  }

  /**
   * What the form saves to and the project no longer has: fields and values can be renamed or removed in YouTrack long
   * after the form was made. The tickets still arrive, but these values end up in their description.
   */
  function projectNotice(form, actionId) {
    const errors = formProblems(form);
    if (!errors.length) return null;
    return notice('warning',
      h('p', { text: 'Some answers cannot be saved where you chose:' }),
      h('ul', null, errors.slice(0, 5).map((e) => h('li', { text: e.message })),
        errors.length > 5 ? h('li', { text: (errors.length - 5) + ' more' }) : null),
      h('p', null, button('Fix this form', {
        id: actionId('fix'), small: true, variant: 'primary', onClick: () => app.go('editor', { key: form.key, fix: true })
      })));
  }

  /** Compares the forms with the present custom fields of the project. Without them the list works as usual. */
  async function checkProject() {
    if (!Object.keys(app.store.forms).length) return;
    try {
      const fields = await app.api.projectFields();
      const same = JSON.stringify(fields) === JSON.stringify(app.cache.fields);
      app.cache.fields = fields;
      if (!same && el.isConnected) rerender();
    } catch (e) {
      // the editor reports it when the fields are needed
    }
    checkPages();
  }

  /** The direct link, and the address of the admin's own page when there is one, each with its buttons. */
  function linkRows(form, titleId, actionId) {
    const row = (label, url, id) => h('div', { class: 'hf-row hf-form-link' },
      h('span', { class: 'hf-muted hf-small', text: label }),
      h('span', { class: 'hf-form-url', title: url, text: url }),
      linkButtons({
        url, idPrefix: actionId(id), describedBy: titleId,
        onBlocked: (text) => {
          showMessage(notice('warning', h('p', { attrs: { role: 'alert' }, text })));
          keepInView(messages); // the card may be far below it
        }
      }));
    // a link that does not work is not offered for copying (troubleNotice says why)
    const dead = !form.carrier.page || ['gone', 'off'].indexOf(trouble.get(form.key)) >= 0;
    return [
      dead ? null : row('Direct link', directLink(form, app.base), 'link-'),
      form.pageUrl ? row('Your page', form.pageUrl, 'page-') : null
    ];
  }

  /** Says why the direct link does not work, or that it still shows an earlier version, with the way to repair it. */
  function troubleNotice(form, actionId) {
    // a page without its fields needs no look at YouTrack: the store says it
    const what = form.carrier.bound && (trouble.get(form.key) || (form.carrier.page ? '' : 'old'));
    if (!what) return null;
    const text = {
      gone: 'The direct link no longer works: its online form was deleted in YouTrack.',
      off: 'The direct link does not work: its online form is turned off in YouTrack.',
      boxes: addedText(added.get(form.key) || ['Summary', 'Description']),
      old: form.carrier.page
        ? 'The direct link still shows an earlier version of this form.'
        : 'The direct link does not work yet: its page does not have your fields.'
    }[what];
    return notice('warning',
      h('p', { text }),
      h('p', null, what === 'old' || what === 'boxes'
        ? button(what === 'old' ? 'Update direct link' : (added.get(form.key) || []).length === 1 ? 'Remove it' : 'Remove them', { id: actionId('update'), small: true, variant: 'primary', onClick: (event, btn) => updatePages([form], btn) })
        : button('Repair the link', { id: actionId('repair'), small: true, variant: 'primary', describedBy: 'hf-form-' + form.key, onClick: () => app.go('publish', { key: form.key }) })));
  }

  /** Brings the links of these forms up to date, one after the other. It ends at the first that fails. */
  async function updatePages(forms, btn) {
    await withBusy(btn, async () => {
      const release = holdQuestions();
      try {
        for (const form of forms) await updateEntry(app, form.key);
        const text = forms.length > 1 ? 'The direct links of ' + forms.length + ' forms show only your fields again.'
          : 'The direct link of "' + (forms[0].def.title || forms[0].key) + '" shows its latest version.';
        showMessage(notice('success', h('p', { text })));
        announce(text);
      } catch (e) {
        showError(e);
      } finally {
        release();
      }
      await checkPages();
    });
  }

  /** Finds the forms whose direct link does not work or is not up to date (`trouble`). */
  async function checkPages() {
    // the admin may have left the editor, or this list, while links were brought up to date, one after the other
    while (updatesRunning()) await updatesRunning();
    const forms = sortedForms(app.store).filter((f) => f.carrier.bound);
    if (!forms.length || !app.cache.fields) return;
    let carriers = [];
    try {
      carriers = await app.api.carriers();
    } catch (e) {
      return; // the Share view reports it
    }
    const before = JSON.stringify(Array.from(trouble));
    trouble.clear();
    forms.forEach((f) => {
      const info = carriers.find((c) => c.uuid === f.carrier.uuid) || null;
      const what = linkTrouble(app.store, f, info, app.cache.fields);
      if (what) trouble.set(f.key, what);
      if (what === 'boxes') added.set(f.key, addedBoxes(f, info, comparePage(app.store, f, info, app.cache.fields).content));
    });
    if (JSON.stringify(Array.from(trouble)) !== before && el.isConnected) rerender();
  }

  async function setStatus(form, status, btn) {
    await withBusy(btn, async () => {
      try {
        await app.api.write('form/status', () => ({ key: app.api.stored(form.key).key, status }));
        const title = form.def.title || form.key;
        const text = status === 'paused'
          ? '"' + title + '" is paused. Customers cannot send it until you resume it.'
          : 'Customers can send "' + title + '" again.';
        showMessage(notice('success', h('p', { text })));
        rerender();
        announce(text);
      } catch (e) {
        showError(e);
      }
    });
  }

  async function removeForm(key) {
    let form = null;
    try {
      // the list may be from before another admin, or another window, published the form
      await app.api.loadStore();
      form = app.api.stored(key);
    } catch (e) {
      showError(e);
      return;
    }
    const title = form.def.title || form.key;
    const published = form.carrier.bound;
    const labels = onlyHere(app.store, form.key);
    const ok = await confirmDialog({
      title: 'Delete "' + title + '"?',
      body: [
        h('p', { text: published
          ? 'Its link stops working. Tickets that customers already sent stay in the project.'
          : 'This draft was never published, so no customer has used it.' }),
        !published && form.carrier.uuid && h('p', { text: 'The online form "' + form.carrier.title + '" of the unfinished setup stays in Online Forms, and anyone with its link can use it. Turn it off there if you do not need it.' }),
        published && onWebsite(form) && h('p', { text: 'Remove the form from your website, too: it can no longer send requests.' }),
        labels.length > 0 && h('p', { text: 'The custom fields for its labels stay in the project. No other form uses ' + nameList(labels, labels.length) +
          ', so you can remove ' + (labels.length === 1 ? 'it' : 'them') + ' in Project settings > Custom Fields.' }),
        h('p', { text: 'You cannot undo this.' })
      ],
      confirmLabel: 'Delete form',
      danger: true,
      returnFocus: () => el.querySelector('h1')
    });
    if (!ok) return;
    const changed = {};
    try {
      await app.api.write('form/delete', () => {
        const now = app.api.stored(key);
        // the admin agreed to delete a draft, or a form with another link
        if (now.carrier.bound !== form.carrier.bound || now.carrier.uuid !== form.carrier.uuid) throw changed;
        return { key };
      });
    } catch (e) {
      if (e === changed) {
        rerender();
        await removeForm(key);
      } else showError(e);
      return;
    }
    keepFormField(app).then(() => { if (el.isConnected) rerender(); }); // the value of the form is archived
    let text = '"' + title + '" was deleted.';
    let kind = 'success';
    if (published && trouble.get(form.key) !== 'gone') {
      // Otherwise the page stays open: customers would fill it in and be refused only when they send it.
      try {
        await app.api.updateCarrier(form.carrier.formId, { disabled: true });
        text = '"' + title + '" was deleted and its link is turned off.';
      } catch (e) {
        kind = 'warning';
        text = '"' + title + '" was deleted, but its link still opens. Delete "' + title + '" in Online Forms, too.';
      }
    }
    if (!published && form.carrier.formId) {
      kind = 'warning';
      text = '"' + title + '" was deleted. Its setup was never finished, so the online form "' + form.carrier.title + '" is still on. Turn it off in Online Forms if you do not need it.';
    }
    showMessage(notice(kind, h('p', { text })));
    render();
    el.querySelector('h1').focus();
    announce(text);
  }

  // ---------------------------------------------------------------- backup

  async function exportBackup() {
    try {
      await app.api.loadStore();
    } catch (e) {
      showError(e);
      return;
    }
    const forms = {};
    sortedForms(app.store).forEach((form) => {
      // rev and history let pages with the exported code keep working after a restore
      forms[form.key] = { def: form.def, rev: form.rev, history: form.history, status: form.status, origins: form.origins.slice() };
    });
    const backup = {
      app: 'custom-helpdesk-forms',
      v: FormCore.VERSION,
      project: app.project.key,
      exportedAt: new Date().toISOString(),
      forms
    };
    const day = new Date().toISOString().slice(0, 10);
    const safeKey = app.project.key.replace(/[^A-Za-z0-9_-]/g, '') || 'project';
    // without line breaks: with them, the file of a project with many versions is twice as large
    downloadText('helpdesk-forms-' + safeKey + '-' + day + '.json', JSON.stringify(backup), 'application/json');
    announce('Backup downloaded.');
  }

  /** The forms map of a backup: { forms: {...} } as exported here, or a bare map of store.forms entries. */
  function backupForms(data) {
    const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
    if (!isMap(data)) return null;
    if (isMap(data.forms)) return data.forms;
    const values = Object.keys(data).map((k) => data[k]);
    return values.length && values.every((v) => isMap(v) && isMap(v.def)) ? data : null;
  }

  function readBackup(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new Error('This file is not a Custom Helpdesk Forms backup: it is not valid JSON.');
    }
    const forms = backupForms(data);
    if (!forms) throw new Error('This file is not a Custom Helpdesk Forms backup: it has no forms.');
    const keys = Object.keys(forms);
    const items = [];
    let skipped = 0;
    keys.forEach((key) => {
      const raw = forms[key];
      if (!FormCore.FORM_KEY_RE.test(key) || !raw || typeof raw !== 'object') {
        skipped += 1;
        return;
      }
      const norm = FormCore.normalizeDefinition(raw.def);
      const rev = Number.isInteger(raw.rev) && raw.rev >= 1 ? Math.min(raw.rev, MAX_REV) : 1;
      items.push({
        key,
        def: norm.def,
        errors: norm.errors.filter((e) => !e.soft),
        status: raw.status === 'paused' ? 'paused' : 'live',
        rev,
        history: olderVersions(raw.history, rev),
        origins: (Array.isArray(raw.origins) ? raw.origins : [])
          .map((o) => (typeof o === 'string' ? FormCore.cleanDomain(o) : ''))
          .filter((o, i, all) => o && all.indexOf(o) === i)
          .slice(0, FormCore.LIMITS.origins),
        exists: Object.prototype.hasOwnProperty.call(app.store.forms, key)
      });
    });
    if (!items.length) throw new Error('The backup does not contain any form that can be imported.');
    return { items, skipped };
  }

  /** Older versions that come along with an item: only for new keys (a replaced form keeps its own versions). */
  function importedVersions(item) {
    return item.errors.length || item.exists ? [] : item.history;
  }

  /** What a replaced form does differently with its answers. Nobody sees that on the form, and websites use it at once. */
  function destinationChanges(now, next) {
    const values = (def) => def.presets.fields.map((f) => ({ of: 'field ' + f.target.name, text: f.target.name + ': ' + [].concat(f.value).join(', ') }))
      .concat(def.presets.tags.map((t) => ({ of: 'tag ' + t.name, text: 'the tag "' + t.name + '"' })));
    const had = values(now);
    const gets = values(next);
    // By the question that people read: a file can have any key for it.
    const same = (list, field) => list.find((f) => f.key === field.key && f.label === field.label) || list.find((f) => f.label === field.label);
    return next.fields.map((field) => {
      const old = same(now.fields, field);
      if (!old) return '"' + field.label + '": new question, ' + savedText(field.target);
      return savedText(old.target) !== savedText(field.target)
        ? '"' + field.label + '": ' + savedText(field.target) + ' (until now: ' + savedText(old.target) + ')' : '';
    }).concat(now.fields.filter((field) => !same(next.fields, field)).map((field) => '"' + field.label + '" is no longer asked'))
      .concat(gets.filter((v) => !had.some((x) => x.text === v.text)).map((v) => 'Every ticket gets ' + v.text))
      .concat(had.filter((v) => !gets.some((x) => x.of === v.of)).map((v) => 'Tickets no longer get ' + v.text)).filter(Boolean);
  }

  /** One form of the backup. `keepOlder`: the admin chose to keep older versions. */
  function importRow(item, keepOlder) {
    const now = item.exists ? app.store.forms[item.key] : null;
    const older = importedVersions(item).length;
    let state = 'New form. Publish it after the import to get its link.';
    if (item.errors.length) state = 'Cannot be imported: ' + item.errors[0].message;
    else if (now) state = 'Replaces "' + now.def.title + '" in this project.' + (now.carrier.bound ? ' Its link stays the same.' : '');
    if (older && keepOlder) state += ' Also accepts requests from ' + versionCount(older) + ' of its code.';
    const changes = now && !item.errors.length ? destinationChanges(now.def, item.def) : [];
    return h('li', { class: item.errors.length ? 'hf-import-bad' : '' },
      h('strong', { text: item.def.title || item.key }),
      h('br'),
      h('span', { class: 'hf-small', text: state }),
      changes.length ? h('div', { class: 'hf-small hf-import-changes' },
        h('span', { text: 'It changes where answers go and what every ticket gets:' }),
        h('ul', null, changes.map((text) => h('li', { text })))) : null);
  }

  async function importFile(file) {
    if (file.size > MAX_IMPORT_BYTES) {
      showMessage(errorNotice('This file is larger than 25 MB, more than the forms of a project can take.'));
      keepInView(messages);
      return;
    }
    let parsed;
    try {
      parsed = readBackup(await file.text());
    } catch (e) {
      showMessage(errorNotice(e));
      keepInView(messages); // the button is below the list, the message above it
      return;
    }
    const valid = parsed.items.filter((i) => !i.errors.length);
    const total = new Set(Object.keys(app.store.forms).concat(valid.map((i) => i.key))).size;
    const rows = h('ul', { class: 'hf-import-list' }, parsed.items.map((i) => importRow(i, false)));
    // Older versions stay out unless the admin asks for them: this dialog cannot show what they do, and YouTrack
    // would accept requests made with them.
    let keepBox = null;
    let keepOption = null;
    if (valid.some((i) => importedVersions(i).length)) {
      keepBox = h('input', { type: 'checkbox', id: 'hf-import-keep', attrs: { 'aria-describedby': 'hf-import-keep-hint' } });
      keepBox.addEventListener('change', () => put(rows, parsed.items.map((i) => importRow(i, keepBox.checked))));
      keepOption = h('div', { class: 'hf-choice' },
        keepBox,
        h('div', null,
          h('label', { htmlFor: 'hf-import-keep', text: 'Keep websites working that still have an earlier code of these forms' }),
          h('p', { class: 'hf-hint', id: 'hf-import-keep-hint', text: 'Only for a backup that you made yourself: what the earlier versions contain is not shown here.' })));
    }
    const body = [
      h('p', { text: 'The file "' + file.name + '" contains these forms:' }),
      rows,
      parsed.skipped ? h('p', { class: 'hf-small', text: parsed.skipped + ' entries of the file cannot be read and are skipped.' }) : null,
      h('p', { text: 'All other forms of this project stay as they are.' }),
      keepOption,
      total > FormCore.LIMITS.forms
        ? notice('warning', h('p', { text: 'A project can have at most ' + FormCore.LIMITS.forms + ' forms; YouTrack may refuse some of them.' }))
        : null
    ];
    if (!valid.length) {
      const dlg = openDialog({
        title: 'Nothing to import',
        content: body.concat(h('p', { text: 'None of these forms can be imported because of the problems listed above.' })),
        actions: [button('Close', { variant: 'primary', onClick: () => dlg.close() })],
        returnFocus: () => el.querySelector('h1')
      });
      return;
    }
    const ok = await confirmDialog({
      title: 'Import ' + valid.length + (valid.length === 1 ? ' form?' : ' forms?'),
      body,
      confirmLabel: 'Import',
      returnFocus: () => el.querySelector('h1')
    });
    if (!ok) return;
    const keepOlder = !!keepBox && keepBox.checked;
    const forms = {};
    valid.forEach((i) => {
      forms[i.key] = { def: i.def, rev: i.rev, history: keepOlder ? importedVersions(i) : [], status: i.status, origins: i.origins };
    });
    try {
      const res = await app.api.write('import', { forms, keepHistory: keepOlder });
      const warnings = res && Array.isArray(res.warnings) ? res.warnings.filter((w) => w && typeof w.message === 'string') : [];
      const dropped = res && Array.isArray(res.dropped) ? res.dropped : [];
      const text = 'Imported ' + valid.length + (valid.length === 1 ? ' form.' : ' forms.') +
        (valid.some((i) => !i.exists) ? ' Publish the new ones to get their links.' : '');
      rerender();
      showMessage(notice(warnings.length || dropped.length ? 'warning' : 'success',
        h('p', { text: text + (warnings.length ? ' Some settings do not fit this project; open the forms and fix them:' : '') }),
        warnings.length ? h('ul', null, warnings.slice(0, 20).map((w) => h('li', { text: w.message }))) : null,
        dropped.map((d) => h('p', { text: '"' + d.title + '": ' + droppedText(d.revs) }))));
      keepInView(messages);
      announce(text + (warnings.length ? ' Some settings do not fit this project. The list is above the forms.' : ''));
      // a replaced form keeps its link, which still shows the version from before: the cards say so now
      await checkPages();
      keepFormField(app).then(() => { if (el.isConnected) rerender(); });
    } catch (e) {
      showError(e);
    }
  }

  // ---------------------------------------------------------------- frame

  function newForm() {
    if (Object.keys(app.store.forms).length >= FormCore.LIMITS.forms) {
      showMessage(notice('warning', h('p', { text: 'A project can have at most ' + FormCore.LIMITS.forms + ' forms. Delete a form you no longer need first.' })));
      return;
    }
    app.go('editor', {});
  }

  function showHelp() {
    const dlg = openDialog({
      title: 'How custom forms work',
      content: [
        wayToTicket(),
        h('p', { text: 'Published forms also appear in Online Forms. Change them only here: the app replaces what you change there. Do not open "Edit form" there: YouTrack adds the boxes "Summary" and "Description" as soon as its editor opens.' }),
        h('p', { text: 'YouTrack asks before the app changes the project. With "Approve and don\'t ask again" it asks once for each kind of change. An administrator can approve this for ' +
          'everyone in Administration > Apps > Custom Helpdesk Forms > Access.' }),
        h('p', { text: 'Before you remove this app or turn it off, open Share for every form and change the link back to YouTrack\'s names, or turn off its online form. ' +
          'Without the app, tickets from these links arrive without their answers: they stay in fields that nobody sees.' })
      ],
      actions: [button('Close', { variant: 'primary', onClick: () => dlg.close() })]
    });
  }

  const intro = h('p', { class: 'hf-muted', text: 'Each request becomes a ticket in ' + (app.project.name || 'this project') + '. ' +
    'Online Forms shows the same forms. Change them only here: YouTrack\'s "Edit form" adds boxes of its own.' });
  const toolbar = h('div', { class: 'hf-row hf-toolbar' },
    button('New form', { id: 'hf-new', variant: 'primary', onClick: newForm }),
    button('How it works', { variant: 'text', onClick: showHelp }));

  el.append(
    h('div', { class: 'hf-header' },
      h('div', { class: 'hf-header-text' }, Object.assign(viewHeading('Custom helpdesk forms'), { id: 'hf-list-title' }), intro),
      toolbar),
    kept,
    messages,
    listArea,
    fileInput);
  render();

  /** Changes that the editor kept in this browser because the admin left without saving (drafts.js). */
  async function showKept() {
    const drafts = (await app.drafts.list()).filter((d) => !d.formKey || app.store.forms[d.formKey]);
    if (!el.isConnected || !drafts.length) return;
    const name = (d) => (d.formKey ? app.store.forms[d.formKey].def.title || d.formKey : (d.title || 'Untitled') + ' (new form)');
    const box = notice('warning',
      h('p', { text: 'You left ' + (drafts.length === 1 ? 'a form' : drafts.length + ' forms') + ' without saving. This browser kept the changes:' }),
      h('div', { class: 'hf-row' }, drafts.map((d, i) => button(name(d) + ' · ' + formatDate(d.at), {
        id: 'hf-kept-' + i, small: true, onClick: () => app.go('editor', d.formKey ? { key: d.formKey } : {})
      }))));
    box.classList.add('hf-kept');
    put(kept, box);
  }

  function mounted() {
    checkProject();
    showKept();
  }

  return { el, mounted, destroy() {}, canLeave: async () => true };
}
