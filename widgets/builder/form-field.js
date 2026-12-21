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
 * Each ticket shows only the fields of its form. When a project admin turns this on, the app adds a list field "Form" whose
 * values are the titles of the forms, the rule writes the name of the form into every ticket first (formMark in intake.js),
 * and each project field that forms fill gets a condition of YouTrack: it is shown only when "Form" is one of those forms,
 * or empty (tickets from email and other channels keep all fields).
 *
 * Not changed: fields that every ticket needs (Cannot be empty), fields with a condition of their own (YouTrack allows one),
 * the label fields, the SLA fields and the fields that no form fills, which agents may fill by hand. A field that is hidden
 * on a ticket cannot be filled there: YouTrack hides it from agents, too.
 */
import { findTargetField } from './model.js';
import { isLabelField, inTurn } from './label-fields.js';

const FormCore = window.FormCore;
const NAMES = ['Form', 'Helpdesk form', 'Custom form'];
const EMPTY_TEXT = 'No form';

/** The value of each form in the list field: its title; a title that another form has, too, gets the key. { [key]: name } */
export function formValues(store) {
  const names = {};
  const taken = new Set();
  Object.keys(store.forms).sort().forEach((key) => {
    const title = FormCore.cleanText(store.forms[key].def.title, FormCore.LIMITS.option, false) || key;
    const name = taken.has(title.toLowerCase()) ? FormCore.cleanText(title + ' (' + key + ')', FormCore.LIMITS.option, false) : title;
    taken.add(name.toLowerCase());
    names[key] = name;
  });
  return names;
}

/**
 * Whether tickets of the form `key` show the project field `pf`, when its condition is the one of this setup: true, or false
 * until the form is saved (saving adds the form to the condition). null: the field has another condition, or none.
 */
export function formFieldShows(store, pf, key) {
  const setup = store.formField || {};
  const c = pf && pf.condition;
  if (!setup.on || !c || !setup.name || c.field.toLowerCase() !== setup.name.toLowerCase()) return null;
  const value = key && setup.values ? setup.values[key] : '';
  return !!value && c.values.indexOf(value) >= 0;
}

/** The names of the custom fields that a form fills, in its present version or in one that websites may still use. */
function filledBy(form) {
  const names = new Set();
  [form.def].concat(form.history.map((h) => h.def)).forEach((def) => {
    def.fields.forEach((f) => { if (f.target && f.target.kind === 'field') names.add(f.target.name); });
    def.presets.fields.forEach((p) => names.add(p.target.name));
  });
  return names;
}

/**
 * What the setup does with the project as it is: { field: the list field or null, name, values: { [key]: name },
 * conditions: [{ pf, forms: [key] | null }] (null removes the condition), kept: [{ pf, why }] }. `on`: whether it should be on.
 */
export function formFieldPlan(store, fields, on = store.formField.on) {
  const setup = store.formField;
  const field = setup.name ? findTargetField(fields, { kind: 'field', name: setup.name }) : null;
  const values = formValues(store);
  const conditions = [];
  const kept = [];
  const ours = (pf) => !!pf.condition && !!field && (pf.condition.fieldId ? pf.condition.fieldId === field.id : pf.condition.field === field.name);
  const filled = Object.keys(store.forms).map((key) => ({ key, names: filledBy(store.forms[key]) }));
  (fields || []).forEach((pf) => {
    if (isLabelField(pf) || (field && pf.id === field.id)) return;
    const forms = filled.filter((f) => f.names.has(pf.name)).map((f) => f.key).sort();
    if (!on || !forms.length) {
      if (ours(pf)) conditions.push({ pf, forms: null });
      return;
    }
    if (pf.marked) kept.push({ pf, why: 'every ticket needs it' });
    else if (pf.condition && !ours(pf)) kept.push({ pf, why: 'it has a condition of its own' });
    else {
      const want = forms.map((key) => values[key]).sort();
      const now = ours(pf) && pf.condition.orEmpty ? pf.condition.values.slice().sort() : null;
      if (!now || JSON.stringify(now) !== JSON.stringify(want)) conditions.push({ pf, forms });
    }
  });
  return { field, values, conditions, kept };
}

/** Whether the project is as the setup wants it. */
export function formFieldCurrent(store, fields) {
  const setup = store.formField;
  if (!setup.on) return true;
  const plan = formFieldPlan(store, fields);
  const names = plan.field ? plan.field.values : [];
  const wanted = Object.keys(plan.values).map((key) => plan.values[key]);
  // every form has its value, and a value without a form (a deleted one) is archived
  return !!plan.field && !plan.conditions.length && JSON.stringify(setup.values) === JSON.stringify(plan.values) &&
    wanted.every((name) => names.indexOf(name) >= 0) && names.every((name) => wanted.indexOf(name) >= 0);
}

/**
 * Makes the project as the setup wants it, `on` or off. YouTrack may ask the admin to approve each request; the order makes
 * every step useful on its own: the field and its values, the record for the rule, then the conditions. Turning it off
 * removes the conditions first. The field and its values stay: tickets keep the name of their form.
 */
export function applyFormField(app, on, { onStep = () => {} } = {}) {
  return inTurn(async () => {
    const { api } = app;
    await api.loadStore();
    let fields = await api.projectFields();
    if (!on) {
      await setConditions(app, formFieldPlan(app.store, fields, false), null, onStep);
      if (app.store.formField.on) await api.write('form-field', () => Object.assign({}, app.store.formField, { on: false }));
      return;
    }
    let plan = formFieldPlan(app.store, fields, true);
    let field = plan.field;
    if (!field) {
      onStep('Adding the field "Form"…');
      field = await makeField(app, fields, Object.keys(plan.values).map((key) => plan.values[key]));
      fields = await api.projectFields();
      field = fields.find((pf) => pf.id === field) || null;
      if (!field) throw new Error('YouTrack did not show the new field "Form". Load the page again and try once more.');
    }
    await keepValues(app, field, plan.values, onStep);
    await api.write('form-field', () => ({ on: true, name: field.name, values: formValues(app.store) }));
    fields = await api.projectFields();
    plan = formFieldPlan(app.store, fields, true);
    await setConditions(app, plan, plan.field, onStep);
    app.cache.fields = await api.projectFields().catch(() => app.cache.fields);
  });
}

/** The list field, under the first name that is free in the project and in YouTrack. Returns the id of the project field. */
async function makeField(app, fields, values) {
  const { api } = app;
  const all = await api.allFields();
  const taken = new Set(all.map((f) => f.name.toLowerCase()).concat(fields.map((pf) => pf.name.toLowerCase())));
  const name = NAMES.find((n) => !taken.has(n.toLowerCase())) || 'Form ' + app.project.key;
  const protoId = await api.createField(name, name, 'enum[1]');
  const bundleId = await api.createValues(name + ' (' + app.project.key + ')', values);
  return api.attachField({ protoId, entity: 'EnumProjectCustomField', bundleId, empty: EMPTY_TEXT, group: null });
}

/** A value for every form; a renamed form renames its value, so that its tickets follow; values of deleted forms are archived. */
async function keepValues(app, field, values, onStep) {
  const before = app.store.formField.values;
  const list = field.valueList.map((v) => ({ id: v.id, name: v.name, archived: v.archived }));
  const named = (name) => list.find((v) => v.name.toLowerCase() === name.toLowerCase());
  Object.keys(values).forEach((key) => {
    const value = (before[key] && named(before[key])) || named(values[key]);
    if (value) Object.assign(value, { name: values[key], archived: false });
    else list.push({ name: values[key], archived: false });
  });
  const wanted = new Set(Object.keys(values).map((key) => values[key].toLowerCase()));
  list.forEach((v) => { if (!wanted.has(v.name.toLowerCase())) v.archived = true; });
  const now = JSON.stringify(field.valueList.map((v) => [v.name, v.archived]));
  if (JSON.stringify(list.map((v) => [v.name, v.archived])) === now) return;
  onStep('Updating the values of "' + field.name + '"…');
  await app.api.keepValues(field.bundleId, list);
}

async function setConditions(app, plan, field, onStep) {
  for (const c of plan.conditions) {
    onStep('Showing "' + c.pf.name + '" only for its forms…');
    const ids = c.forms && field ? c.forms.map((key) => (field.valueList.find((v) => v.name === plan.values[key]) || {}).id).filter(Boolean) : null;
    await app.api.setCondition(c.pf, field, ids && ids.length ? ids : null);
  }
}

/** Brings the setup up to date after forms changed, while it is on. Problems are kept for the list (app.cache.formFieldError). */
export async function keepFormField(app) {
  if (!app.store.formField.on) return;
  try {
    await applyFormField(app, true);
    app.cache.formFieldError = null;
  } catch (e) {
    app.cache.formFieldError = e;
  }
}
