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
 * What the admin reads and chooses about the names on the direct link (label-fields.js): the choice itself, what it adds to
 * the project, how often YouTrack asks, and what is said when it stopped halfway. All texts are here, so that the setup, the
 * dialog and the messages after saving say the same. Nobody sees the label fields on tickets, so the admin is asked once, when
 * a form starts to use them, and not again when it is saved.
 */
import { h, button, notice, openDialog, errorText } from './ui.js';
import { findTargetField } from './model.js';
import { labelPlan, requestCount, dateBoxes, numberBoxes } from './label-fields.js';
import { boxProblem } from './online-form.js';

const FormCore = window.FormCore;
const YOUTRACK_NAMES = { summary: 'Summary*', description: 'Description' };

const count = (n, one, many = one + 's') => n + ' ' + (n === 1 ? one : many);

/** '"A", "B" and "C"'; a long list ends with 'and 5 more'. */
export function nameList(names, most = 8) {
  const shown = names.slice(0, most).map((name) => '"' + name + '"');
  const rest = names.length - shown.length;
  if (rest) return shown.join(', ') + ' and ' + rest + ' more';
  return shown.length > 1 ? shown.slice(0, -1).join(', ') + ' and ' + shown[shown.length - 1] : shown.join('');
}

/**
 * What "Only my labels" means for a form, or null while the fields of the project are not known:
 *   add       names of the fields to add             missing   their labels, without the "*"
 *   requests  how many changes YouTrack may ask about   all    how many label fields the form needs
 *   without   labels that have no box of their own with YouTrack's names
 *   dates     labels of dates that YouTrack's own date box would ask for then
 */
export function labelFacts(app, form) {
  const { fields } = app.cache;
  if (!fields) return null;
  const plan = labelPlan(app.store, form, fields);
  const create = plan.filter((item) => item.create);
  const rest = FormCore.pagePlan(form.def, (field) => !boxProblem(form, field, fields)).rest;
  return {
    add: create.map((item) => item.spec.title),
    missing: create.map((item) => item.field.label),
    all: plan.filter((item) => !item.own).length,
    requests: requestCount(plan, fields),
    without: rest.map((key) => FormCore.fieldByKey(form.def, key).label),
    dates: dateBoxes(form, fields),
    numbers: numberBoxes(form, fields)
  };
}

/** What an admin has to know about YouTrack's date box, or ''. `labels`: see dateBoxes. */
export function dateWarning(labels) {
  return labels.length ? ' YouTrack\'s own date box can save ' + nameList(labels, 4) + ' one day too early or too late, depending on where and when people fill in the form.' : '';
}

/** The same for numbers (numberBoxes). */
export function numberWarning(labels) {
  return labels.length ? ' YouTrack\'s own number box does not check ' + nameList(labels, 4) + ' like this app: it reads 1.500 as 1.5, and it saves whole numbers above 2147483647 as other numbers.' : '';
}

/**
 * What the choice means for the project. `brief`: for the page that makes the link. There, the choice itself says the main
 * thing in one line, so that the button stays in sight, and the rest opens on demand. The dialog says all of it.
 */
function labelCost(facts, brief = false) {
  const names = facts.add.length ? h('ul', { class: 'hf-names' }, facts.add.map((name) => h('li', { text: name }))) : null;
  const points = [
    brief ? '' : 'Nobody sees these fields on tickets: the app empties them as soon as the answers are saved.',
    'One name cannot be yours: YouTrack itself writes "Email address" and the button "Send", in the language of your YouTrack. When your label for the address says something else, the link shows it, too.',
    'The link then needs this app. Before you turn the app off or remove it, change back to YouTrack\'s names: without the app, new tickets from this link ' +
      'arrive without their answers.'
  ].filter(Boolean);
  if (brief) {
    return h('details', { class: 'hf-details hf-cost' },
      h('summary', { text: names ? (facts.add.length === 1 ? 'About this field' : 'About these fields') : 'What this means' }),
      names ? h('p', { text: 'They carry the answers from the page to the place that you chose under "Saved to", and the app empties them right after that:' }) : null,
      names,
      h('ul', { class: 'hf-points' }, points.map((text) => h('li', { text }))));
  }
  return h('div', { class: 'hf-cost' },
    h('p', { text: facts.add.length
      ? 'For this, the app adds ' + count(facts.add.length, 'custom field') + ' to the project. They only carry the answers from the page to the place that you chose under "Saved to".'
      : 'The custom fields for this are already in the project.' }),
    facts.add.length ? h('details', { class: 'hf-details' },
      h('summary', { text: facts.add.length === 1 ? 'Show the name' : 'Show the ' + facts.add.length + ' names' }),
      names) : null,
    h('ul', { class: 'hf-points' }, points.map((text) => h('li', { text }))));
}

/** How often YouTrack may ask. `requests`: how many changes there are. */
export function approvalText(requests) {
  return 'YouTrack may ask you to approve the changes, at the top of this page.' + (requests > 3
    ? ' Choose "Approve and don\'t ask again" for each kind of change; with "Approve once" it can ask up to ' + requests + ' times.' : '');
}

/** A small picture of one question, as each choice shows it. Only for the eye: the texts say the same. */
function example(field, fields, only) {
  const pf = findTargetField(fields, field.target);
  const name = pf ? pf.title + (pf.marked ? '*' : '') : YOUTRACK_NAMES[field.target ? field.target.kind : ''] || 'Description';
  const label = field.label + (field.required ? '*' : '');
  return h('span', { class: 'hf-example', attrs: { 'aria-hidden': 'true' } },
    only ? null : h('span', { class: 'hf-example-text', text: label }),
    h('span', { class: 'hf-example-name', text: only ? label : name }),
    h('span', { class: 'hf-example-box' }));
}

/** The choice for the direct link, before the online form exists. onChange(only: boolean). */
export function labelChoice({ form, facts, fields, only, onChange }) {
  const sample = form.def.fields.find((f) => f.target && f.target.kind === 'summary') || form.def.fields[0];
  const option = (value, title, text, more) => {
    const id = 'hf-look-' + (value ? 'only' : 'both');
    const input = h('input', { type: 'radio', name: 'hf-look', id, checked: only === value, attrs: { 'aria-describedby': id + '-text' } });
    input.addEventListener('change', () => { if (input.checked) onChange(value); });
    return h('div', { class: 'hf-look-option' },
      h('div', { class: 'hf-choice hf-look' }, input,
        h('label', { htmlFor: id }, h('span', { class: 'hf-look-title', text: title }), h('span', { class: 'hf-hint', id: id + '-text', text })),
        example(sample, fields, value)),
      more || null);
  };
  const n = facts ? facts.without.length : 0;
  const without = n ? ' ' + nameList(facts.without, 4) + (n === 1 ? ' has no box of its' : ' have no box of their') + ' own there: people write ' +
    (n === 1 ? 'this answer' : 'these answers') + ' into the description box.' : '';
  const dates = facts ? dateWarning(facts.dates) + numberWarning(facts.numbers) : '';
  return h('fieldset', { class: 'hf-choice-list hf-looks' },
    h('legend', { class: 'hf-label', text: 'What people see on the direct link' }),
    option(true, 'Only my labels', !facts ? 'No other names.' : facts.add.length
      ? 'No other names. For this, the app adds ' + count(facts.add.length, 'custom field') + ' to the project. Nobody sees ' + (facts.add.length === 1 ? 'it' : 'them') + ' on tickets.'
      : 'No other names. The custom fields for this are already in the project.', only && facts ? labelCost(facts, true) : null),
    option(false, 'My labels and YouTrack\'s names', 'Under each label, the page also shows YouTrack\'s own name for the box.' + without + dates + ' Adds nothing to the project.'));
}

function ask(title, content, action, returnFocus) {
  let dlg = null;
  const go = button(action, { variant: 'primary', onClick: () => dlg.close(true) });
  dlg = openDialog({ title, content, returnFocus, actions: [go, button('Cancel', { onClick: () => dlg.close(false) })], initialFocus: () => go });
  return dlg.done.then((value) => value === true);
}

/** Asks before a form that is already connected gets its label fields. Resolves to true or false. */
export function confirmOnlyLabels(facts, returnFocus) {
  return ask('Show only your labels on the direct link?', [labelCost(facts), h('p', { class: 'hf-hint', text: approvalText(facts.requests + 1) })],
    facts.add.length ? 'Add ' + count(facts.add.length, 'field') : 'Show only my labels', returnFocus);
}

/** Asks before YouTrack's names come back. `names`: the fields of the app that only this form uses; `shared`: it also uses others. */
export function confirmBothNames(names, shared, returnFocus) {
  return ask('Show YouTrack\'s names again?', [
    h('p', { text: 'Under your labels, the direct link then also shows names such as "Summary".' }),
    names.length ? h('p', { text: 'The app then no longer needs ' + (names.length === 1 ? 'this custom field' : 'these custom fields') + ', and you can remove ' + (names.length === 1 ? 'it' : 'them') +
      ' in Project settings > Custom Fields: ' + nameList(names, names.length) + '.' }) : null,
    shared ? h('p', { text: (names.length ? 'Keep the other fields whose names end like that: other' : 'The custom fields for the labels stay in the project: other') + ' forms use them.' }) : null
  ], 'Show YouTrack\'s names', returnFocus);
}

/**
 * What to say when not all fields could be added. `facts`: what is missing now; `live`: the link already shows an earlier
 * version of the form. onMore / onNames: the two ways on.
 */
export function stoppedNotice({ facts, error, live, onMore, onNames }) {
  const missing = facts.add.length;
  const ready = facts.all - missing;
  const forbidden = !!error && error.status === 403;
  const reason = forbidden
    ? 'YouTrack does not let you add custom fields. A YouTrack administrator can open this page and add them.'
    : error && error.declined ? 'You declined a request, so the app stopped here.'
      : 'The app stopped here' + (error ? ': ' + errorText(error) : '.');
  return notice('warning',
    h('p', null, h('strong', { text: live ? ready + ' of ' + count(facts.all, 'field') + (ready === 1 ? ' is' : ' are') + ' ready' : 'The form is not online yet' })),
    h('p', { text: reason + ' ' + (live ? 'The direct link still shows the earlier version.' : 'Your form is saved.') }),
    live || ready ? h('p', { text: 'Missing: ' + nameList(facts.missing) + '.' }) : null,
    h('div', { class: 'hf-row' },
      button(forbidden || !live ? 'Try again' : missing === 1 ? 'Add the missing field' : ready ? 'Add the other ' + missing + ' fields' : 'Add the fields', { id: 'hf-look-more', small: true, variant: 'primary', onClick: onMore }),
      button(live ? 'Use YouTrack\'s names' : 'Publish with YouTrack\'s names', { id: 'hf-look-names', small: true, onClick: onNames })));
}
