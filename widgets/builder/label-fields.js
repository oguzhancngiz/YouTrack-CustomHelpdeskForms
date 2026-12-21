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
 * Label fields: custom fields that the app makes so that YouTrack's own page of a form (the direct link) shows the labels
 * of the form and no other names. YouTrack writes the name of a custom field next to its box, and there is no other way
 * to choose that name. FormCore.labelField says what the field must look like; this module finds the ones that are
 * there, makes the missing ones and changes those that no longer fit.
 *
 * They only carry the answers: the intake rule saves each answer where the form says and empties the field. Nobody sees
 * them in tickets: they are private and visible only to a user group without members (YouTrack's page still shows their
 * boxes). So a changed label or list touches no old answer. The project is the authority for which ones exist: the app
 * knows them by their name (FormCore.LABEL_NAME_RE) and by the pages that use them (Page.fields).
 * Forms with the same question share a field.
 */
import { findTargetField, onSite } from './model.js';

const FormCore = window.FormCore;
const NAME_LENGTH = 150;
const NAME_TRIES = 5;
// YouTrack wants a text for an empty field; this one looks empty.
const BLANK = '\u2800';
const ENTITIES = {
  'string': 'SimpleProjectCustomField', 'text': 'TextProjectCustomField', 'date and time': 'SimpleProjectCustomField',
  'enum[1]': 'EnumProjectCustomField', 'enum[*]': 'EnumProjectCustomField'
};

const sameList = (a, b) => a.length === b.length && a.every((item, i) => item === b[i]);

const emptyText = (spec) => spec.hint || BLANK;

/** Whether a custom field looks like `spec` (FormCore.labelField) on YouTrack's page, and is hidden in tickets. */
function looksLike(pf, spec) {
  return pf.type === spec.type && !differences({ pf, spec }).length;
}

/** What has to be changed at a label field: 'title', 'values', 'settings' (those of the project). Each is one request. */
function differences({ pf, spec }) {
  const list = [];
  if (pf.title !== spec.title) list.push('title');
  if (!sameList(pf.values, spec.values)) list.push('values');
  if (pf.empty !== emptyText(spec) || pf.marked || pf.isPublic || !pf.hidden) list.push('settings');
  return list;
}

/**
 * The field that a form field is saved to, when its own box already looks like the field in the form: the same name, the
 * same values in the same order, and a "*" (YouTrack shows one for what the whole project requires) only when the form
 * requires it.
 */
export function ownBox(field, fields) {
  const pf = findTargetField(fields, field.target);
  if (!pf || !pf.isPublic || pf.condition || pf.title !== field.label || pf.marked !== !!field.required) return null;
  if (!FormCore.inputFits(field.input, { kind: 'field', type: pf.type })) return null;
  // YouTrack's box reads "1.500" as 1.5 and keeps no more than 32 bits, and its date box can be a day off (LABEL_TYPES in
  // form-core.js); a label field keeps what people type
  if (['number', 'integer', 'date'].indexOf(field.input) >= 0) return null;
  if (field.options.length && !(pf.bundle && sameList(pf.values, field.options))) return null;
  return pf;
}

/** Whether every version of the form that YouTrack still accepts requires a value for this custom field. */
function alwaysFilled(form, name) {
  return [form.def].concat(form.history.map((h) => h.def)).every((def) => def.fields.some((f) => f.required && f.target &&
    f.target.kind === 'field' && f.target.name === name));
}

/**
 * Why a field that is saved to a custom field has no box on YouTrack's page, or '' when it has one.
 *   'missing'   the project has no such field, or it has a type that does not take the value
 *   'private'   the page would show the name and all values of a private field to everyone
 *   'required'  the project does not want it empty, but the form (or an older version that websites may still use)
 *               lets it empty: once the field is in the online form, YouTrack refuses such requests (verified)
 *   'condition' the project shows the field only for some values of another one, and that one has no box on the page:
 *               YouTrack then never shows the box
 * `seen`: the fields that led here, for conditions that point at each other.
 */
export function boxProblem(form, field, fields, seen = []) {
  const pf = findTargetField(fields, field.target);
  if (!pf || !FormCore.inputFits(field.input, { kind: 'field', type: pf.type })) return 'missing';
  if (!pf.isPublic) return 'private';
  if (pf.required && !alwaysFilled(form, pf.name)) return 'required';
  // a field that is also shown while the other one is empty (showForNullValue) has its box: the page leaves that one empty
  return pf.condition && !pf.condition.orEmpty && !hasBox(form, pf.condition.field, fields, seen.concat(pf.name)) ? 'condition' : '';
}

/** Whether the custom field `name` has a box of its own on YouTrack's page. */
function hasBox(form, name, fields, seen) {
  return seen.indexOf(name) < 0 && form.def.fields.some((f) => f.target && f.target.kind === 'field' && f.target.name === name &&
    !boxProblem(form, f, fields, seen));
}

/** The labels of the questions that YouTrack's page shows with its own date box, which can be a day off (see LABEL_TYPES). */
export const dateBoxes = (form, fields) => ownBoxes(form, fields, ['date']);

/** The same for numbers: YouTrack's box reads "1.500" as 1.5, and a whole number above 32 bits becomes another one. */
export const numberBoxes = (form, fields) => ownBoxes(form, fields, ['number', 'integer']);

function ownBoxes(form, fields, inputs) {
  return FormCore.pagePlan(form.def, (field) => !boxProblem(form, field, fields)).boxes.map((key) => FormCore.fieldByKey(form.def, key))
    .filter((field) => inputs.indexOf(field.input) >= 0 && field.target.kind === 'field').map((field) => field.label);
}

/** The ids of the fields that the pages of the forms use; `except`: the key of a form that does not count. */
function usedFields(store, except) {
  const used = new Set();
  Object.keys(store.forms).forEach((key) => {
    if (key === except) return;
    const { page, other, past } = store.forms[key].carrier;
    // `other`: the page that an update is about to show, or the one before, which customers may still have open
    [page, other].filter(Boolean).forEach((record) => Object.keys(record.fields).forEach((k) => used.add(record.fields[k].id)));
    Object.keys(past || {}).forEach((id) => { if (past[id] > Date.now()) used.add(id); }); // pages before that
  });
  return used;
}

// The claims of this window, { [field id]: until when } as in the store. The same form may be open in another window, with
// other questions.
const ownClaims = new Map();

/**
 * The label fields that updates in other windows are about to give another name. Not those on a page of `form`: there, only
 * "*", the choices and the placeholder change (labelPlan).
 */
export function claimedElsewhere(store, form) {
  const { page, other } = form.carrier;
  const shown = new Set([page, other].filter(Boolean).flatMap((record) => Object.values(record.fields).map((field) => field.id)));
  const claims = store.claims || {};
  return new Set(Object.keys(claims).filter((id) => claims[id] > Date.now() && ownClaims.get(id) !== claims[id] && !shown.has(id)));
}

/** Whether the app made this custom field. A field of the customer may have a similar name ("Size (DHL form label)"). */
export const isLabelField = (pf) => FormCore.LABEL_NAME_RE.test(pf.name) && !pf.isPublic && !!pf.hidden;

/** The fields that an admin can save answers to: all but the label fields and the field of the form's name. Null while they load. */
export function savingFields(store, fields) {
  const used = usedFields(store);
  const formName = (store.formField || {}).name;
  return fields && fields.filter((pf) => !isLabelField(pf) && !used.has(pf.id) && pf.name !== formName);
}

/**
 * What the label fields of a form need. Returns one entry per form field except the reporter's address:
 *   { field, own }                       its own box is fine as it is
 *   { field, spec, pf }                  the label field `pf` is fine
 *   { field, spec, pf, change: true, unused }    `pf` must be changed to look like `spec`; `unused`: no page shows it
 *   { field, spec, create: true }        a new custom field is needed
 * A field that another form or another project uses is never changed. `fields`: the custom fields of the project.
 */
export function labelPlan(store, form, fields) {
  const everywhere = usedFields(store);
  const elsewhere = usedFields(store, form.key);
  const before = Object.assign({}, form.carrier.other && form.carrier.other.fields, form.carrier.page && form.carrier.page.fields);
  const claimed = claimedElsewhere(store, form);
  // YouTrack's page shows a field with a condition only next to the field that the condition is about
  const free = new Set(fields.filter((pf) => (everywhere.has(pf.id) || isLabelField(pf)) && !pf.condition && !claimed.has(pf.id)));
  const plan = form.def.fields.filter((f) => !f.target || f.target.kind !== 'email').map((field) => {
    const own = ownBox(field, fields);
    // the page has no box for a field that older versions on websites leave empty (boxProblem)
    if (own && !boxProblem(form, field, fields)) return { field, own };
    return { field, spec: FormCore.labelField(onSite(form.def), field) };
  });
  const isLast = (item, pf) => !!before[item.field.key] && before[item.field.key].id === pf.id;
  const sameQuestion = (item, pf) => pf.title === item.field.label || pf.title === item.field.label + '*';
  const mayChange = (item, pf) => pf.type === item.spec.type && !elsewhere.has(pf.id) && !pf.shared;
  const round = (fits, { change = false, unused = false } = {}) => plan.filter((item) => item.spec && !item.pf).forEach((item) => {
    const pf = Array.from(free).find((x) => fits(item, x));
    if (!pf) return;
    free.delete(pf);
    item.pf = pf;
    if (change) Object.assign(item, { change, unused });
  });
  // first every question keeps its own field, then others that fit are used, and only then one is changed
  round((item, pf) => isLast(item, pf) && looksLike(pf, item.spec));
  round((item, pf) => looksLike(pf, item.spec));
  // A field on a page keeps its question: what people typed there, and the pages they have open, belong to the old words.
  round((item, pf) => isLast(item, pf) && sameQuestion(item, pf) && mayChange(item, pf), { change: true });
  round((item, pf) => !everywhere.has(pf.id) && mayChange(item, pf), { change: true, unused: true });
  plan.forEach((item) => { if (item.spec && !item.pf) item.create = true; });
  return plan;
}

/** How many requests the label fields of `plan` need (createLabelField, changeLabelField, ownGroup). YouTrack may ask about each. */
export function requestCount(plan, fields) {
  const open = plan.filter((item) => item.create || item.change);
  const group = open.some((item) => item.create || !item.pf.hidden) && !fields.some(isLabelField);
  return open.reduce((sum, item) => sum + (item.create ? (item.spec.values.length ? 3 : 2) : differences(item).length), group ? 1 : 0);
}

/** The label fields that a form can use now: Map(form field key → custom field). */
export function labelBoxes(plan) {
  const boxes = new Map();
  plan.forEach((item) => { if (item.pf && !item.change) boxes.set(item.field.key, item.pf); });
  return boxes;
}

// ------------------------------------------------------------------ making and changing them

/** Names for a label field, best first (see FormCore.LABEL_NAME_RE). YouTrack does not take ":" and advises against others. */
function fieldNames(label, projectKey) {
  const text = FormCore.cleanText(String(label).replace(/[<>/:"{}]/g, ' ').replace(/\s+/g, ' '), NAME_LENGTH, false) || 'Answer';
  const names = [];
  for (let i = 1; i < 200; i++) names.push(text + ' (' + projectKey + ' form label' + (i > 1 ? ' ' + i : '') + ')');
  return names;
}

// Updates run one after the other: two at the same time would make the same fields twice, and the first one would show
// the new version of a form before its fields are there.
let turn = Promise.resolve();
let waiting = 0;
export function inTurn(work) {
  waiting += 1;
  const run = turn.then(work);
  turn = run.catch(() => {}).then(() => { waiting -= 1; });
  return run;
}

/** A promise for the end of the updates that are running, or null. Until then a link may look like an earlier version. */
export const updatesRunning = () => (waiting ? turn : null);

/** The names of the label fields that the pages of this form use and no other form does. */
export function onlyHere(store, key) {
  const elsewhere = usedFields(store, key);
  const names = new Map();
  const { page, other } = store.forms[key].carrier;
  [other, page].filter(Boolean).forEach((record) => Object.keys(record.fields).forEach((k) => {
    if (!elsewhere.has(record.fields[k].id)) names.set(record.fields[k].id, record.fields[k].name);
  }));
  return Array.from(names.values());
}

// Sets of values that an earlier try made for nothing, because the admin declined the request after it: values → id.
const spareSets = new WeakMap();

const isTaken = (error) => !!error.data && error.data.error === 'must-be-unique';

/**
 * Calls `use(name)` with the first name that is free. `taken` has the names that are known (in lower case); YouTrack
 * refuses the others, for example those of projects that this admin cannot see.
 */
async function withFreeName(names, taken, use) {
  for (let tries = 1; ; tries++) {
    const name = names.find((n) => !taken.has(n.toLowerCase())) || names[0] + ' ' + Date.now();
    taken.add(name.toLowerCase());
    try {
      return await use(name);
    } catch (e) {
      if (tries >= NAME_TRIES || !isTaken(e)) throw e;
    }
  }
}

function hiddenFieldsError() {
  return new Error('YouTrack does not show you the private fields of this project, so the app cannot see the fields that it made. ' +
    'You need the permission "Read Issue Private Fields" in this project.');
}

/**
 * The only group that sees the label fields in tickets: a group of the app without members, because nobody needs the empty
 * fields there. It is the one of the label fields that are there, or one with this name, or a new one.
 */
async function ownGroup(api, fields) {
  const used = fields.find(isLabelField);
  if (used) return { id: used.hidden };
  const name = api.project.key + ' form labels (keep empty)';
  const known = (await api.groups()).find((group) => group.name === name && !group.users);
  return { id: known ? known.id : await api.createGroup(name) };
}

/** Makes the label field of `item` and adds it to the project. Takes one that an earlier try made but could not add. */
async function createLabelField(api, item, all, taken, group) {
  const { spec } = item;
  const names = fieldNames(item.field.label, api.project.key);
  if (all.some((f) => names.indexOf(f.name) >= 0 && f.projects.indexOf(api.project.id) >= 0 && !taken.inProject.has(f.name.toLowerCase()))) throw hiddenFieldsError();
  const leftover = all.find((f) => !f.projects.length && f.type === spec.type && f.title === spec.title && names.indexOf(f.name) >= 0 &&
    !taken.inProject.has(f.name.toLowerCase()));
  if (leftover) all.splice(all.indexOf(leftover), 1); // not for a second question with the same label
  const proto = leftover || await withFreeName(names, taken.names, async (name) => ({ name, id: await api.createField(name, spec.title, spec.type) }));
  if (!spareSets.has(api)) spareSets.set(api, new Map());
  const spare = spareSets.get(api);
  const list = JSON.stringify(spec.values);
  // the set gets the name of the field: YouTrack has just said that it is free
  const bundleId = !spec.values.length ? '' : spare.get(list) || await withFreeName([proto.name].concat(names), new Set(), (name) => api.createValues(name, spec.values));
  spare.delete(list);
  try {
    return await api.attachField({ protoId: proto.id, entity: ENTITIES[spec.type], bundleId, empty: emptyText(spec), group });
  } catch (e) {
    if (bundleId && e.declined) spare.set(list, bundleId);
    throw e;
  }
}

async function changeLabelField(api, item, taken, group) {
  const { pf, spec } = item;
  const changed = differences(item);
  if (changed.indexOf('title') >= 0) {
    const names = fieldNames(item.field.label, api.project.key);
    if (names.indexOf(pf.name) >= 0) await api.renameField(pf.protoId, pf.name, spec.title);
    else await withFreeName(names, taken.names, (name) => api.renameField(pf.protoId, name, spec.title));
  }
  if (changed.indexOf('values') >= 0) await api.setValues(pf.bundleId, pf.valueList, spec.values);
  if (changed.indexOf('settings') >= 0) {
    await api.changeProjectField(pf.id, pf.entity, { empty: emptyText(spec), group: pf.hidden ? null : group });
  }
}

/**
 * Reserves a label field for this form before YouTrack is asked to change it: the request may wait for the admin's answer for
 * minutes. False when another form, or another window, uses the field by now.
 */
async function claimField(app, key, { pf: { id }, unused }) {
  const taken = {};
  try {
    await app.api.write('form/claim', () => {
      // another window of this form may have put a field that no page used on its page
      if (usedFields(app.store, unused ? undefined : key).has(id) || claimedElsewhere(app.store, app.api.stored(key)).has(id)) throw taken;
      return { key, ids: [id] };
    });
    ownClaims.set(id, (app.store.claims || {})[id]);
    return true;
  } catch (e) {
    if (e === taken) return false;
    throw e;
  }
}

/**
 * Makes and changes the label fields that the form needs, one after the other: YouTrack may ask the admin to approve every
 * request, and after a refused one the next try goes on where this one stopped. `onStep` reports the progress:
 * { done, of } while fields are added, { title } when one is changed. Returns how many fields it made or changed.
 */
export async function makeLabelFields(app, key, { onStep = () => {}, stopped = () => false } = {}) {
  const { api } = app;
  // Only the present store says which label fields are in use: another admin may have published a form since the last write here.
  await api.loadStore();
  if (!app.store.forms[key]) throw new Error('This form was deleted in the meantime.');
  const fields = await api.projectFields();
  const work = labelPlan(app.store, app.store.forms[key], fields).filter((item) => item.create || item.change);
  if (!work.length) return 0;
  const all = await api.allFields();
  const inProject = new Set(api.projectFieldNames().map((name) => name.toLowerCase()));
  const names = { inProject, names: new Set(all.map((f) => f.name.toLowerCase()).concat(Array.from(inProject))) };
  const of = work.filter((item) => item.create).length;
  let done = 0;
  if (of) onStep({ done, of });
  try {
    const group = work.some((item) => item.create || !item.pf.hidden) ? await ownGroup(api, fields) : null;
    for (const item of work) {
      if (stopped()) break;
      if (item.change) {
        onStep({ title: item.spec.title });
        // when another form took the field, the caller makes a new plan
        if (await claimField(app, key, item)) await changeLabelField(api, item, names, group);
      } else {
        onStep({ done, of });
        const id = await createLabelField(api, item, all, names, group);
        done += 1;
        // without the right to read private fields the app would not find its fields again
        if (done === 1 && !(await api.projectFields()).some((pf) => pf.id === id)) throw hiddenFieldsError();
      }
    }
  } finally {
    // also after a refused request: the builder then says how many fields are ready
    app.cache.fields = await api.projectFields().catch(() => app.cache.fields);
  }
  return work.length;
}
