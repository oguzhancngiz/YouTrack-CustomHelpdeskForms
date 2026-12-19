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
 * Builder-side helpers around the form model: display names, field keys, allowed inputs, the "Saved to" values.
 * The rules themselves (which input fits which target, limits, validation) come from FormCore.
 */

const FormCore = window.FormCore;

// ------------------------------------------------------------------ languages

let site = 'en';
/** The language of this YouTrack ("fr"): its page of an online form speaks it to people who are not signed in. */
export const siteLanguage = () => site;
export const setSiteLanguage = (tag) => { site = String(tag || 'en').slice(0, 2).toLowerCase(); };

/** The definition as YouTrack's page shows it. */
export const onSite = (def) => FormCore.inLanguage(def, site);

/** The language for new labels and for the preview: that of the form, or that of the admin when the form has none. */
export const writtenIn = (def) => (def.locale === FormCore.AUTO
  ? FormCore.languageOf(window.YTApp && window.YTApp.locale) || 'en' : FormCore.locale(def.locale));

export const INPUT_LABELS = {
  text: 'Single-line text',
  textarea: 'Multi-line text',
  email: 'Email address',
  tel: 'Phone number',
  url: 'Web address',
  number: 'Number',
  integer: 'Whole number',
  date: 'Date',
  datetime: 'Date and time',
  select: 'Dropdown list',
  radio: 'Radio buttons',
  multiselect: 'Checkboxes (several choices)',
  checkbox: 'Single checkbox (yes/no)'
};

const TYPE_LABELS = {
  'string': 'string',
  'text': 'text',
  'integer': 'integer',
  'float': 'float',
  'date': 'date',
  'date and time': 'date and time',
  'enum[1]': 'enum',
  'enum[*]': 'enum, multiple values',
  'ownedField[1]': 'owned field',
  'ownedField[*]': 'owned field, multiple values',
  'version[1]': 'version',
  'version[*]': 'version, multiple values',
  'build[1]': 'build',
  'build[*]': 'build, multiple values'
};

export const KIND_LABELS = {
  email: 'Reporter email',
  summary: 'Ticket summary',
  description: 'Ticket description',
  line: 'Line in description'
};

// Where an answer goes, in the short text of a row.
const SAVED_TEXTS = {
  email: 'saved as the reporter',
  summary: 'saved to ticket summary',
  description: 'saved to ticket description',
  line: 'saved as a line in the description'
};

/** The state of a form in one badge: [kind, text]. The same words in every view. */
export function formStatus(form) {
  if (!form.carrier.bound) return ['neutral', 'Draft'];
  return form.status === 'paused' ? ['warning', 'Paused'] : ['success', 'Published'];
}

/** Whether the admin said that the form is on a website: only then do messages mention its code there. */
export function onWebsite(form) {
  return form.origins.length > 0 || !!form.pageUrl;
}

export function inputLabel(input) {
  return INPUT_LABELS[input] || input;
}

export function typeLabel(type) {
  return TYPE_LABELS[type] || type;
}

export function isOptionInput(input) {
  return FormCore.OPTION_INPUTS.indexOf(input) >= 0;
}

export function isTextInput(input) {
  return ['text', 'textarea', 'email', 'tel', 'url'].indexOf(input) >= 0;
}

/** Inputs that show a placeholder in the helpdesk form. */
export function usesPlaceholder(input) {
  return ['text', 'textarea', 'email', 'tel', 'url', 'number', 'integer'].indexOf(input) >= 0;
}

export function isBundleType(type) {
  return FormCore.BUNDLE_TYPES.indexOf(type) >= 0;
}

export function isMultiType(type) {
  return /\[\*\]$/.test(type);
}

/** Inputs that may feed a target (all inputs when there is no target yet). */
export function allowedInputs(target) {
  if (!target) return FormCore.INPUTS.slice();
  if (target.kind === 'field') {
    return Object.prototype.hasOwnProperty.call(FormCore.FIELD_TYPE_INPUTS, target.type)
      ? FormCore.FIELD_TYPE_INPUTS[target.type].slice()
      : FormCore.INPUTS.slice();
  }
  return (FormCore.KIND_INPUTS[target.kind] || FormCore.INPUTS).slice();
}

/** Human name of a target, for notes and summaries. */
export function targetLabel(target) {
  if (!target) return 'no target';
  if (target.kind === 'field') return 'the custom field "' + target.name + '"';
  if (target.kind === 'tag') return 'the tag "' + (target.tag && target.tag.name) + '"';
  return KIND_LABELS[target.kind] || target.kind;
}

/** The short text of a row about its target: 'saved to ticket summary'. */
export function savedText(target) {
  if (!target) return 'not saved anywhere yet';
  if (target.kind === 'field') return 'saved to ' + target.name;
  if (target.kind === 'tag') return 'adds the tag "' + (target.tag ? target.tag.name : '') + '" when checked';
  return SAVED_TEXTS[target.kind] || target.kind;
}

/**
 * The text of an error without the name of its field in front ('Subject: enter a label.' becomes 'Enter a label.'), for
 * the row and the controls of that field.
 */
export function ownMessage(def, err) {
  const index = Number((/^fields\.(\d+)(\.|$)/.exec(err.path) || [])[1]);
  const field = def.fields[index];
  const name = field ? (field.label || 'Field ' + (index + 1)) + ': ' : '';
  if (!name || !err.message.startsWith(name)) return err.message;
  const text = err.message.slice(name.length);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The project field that a saved target writes to, or null. Matched by name, as the intake rule does: the id is
 * another one after an import into another project, or when the field was removed and added again.
 */
export function findTargetField(fields, target) {
  if (!target || target.kind !== 'field') return null;
  return (fields || []).find((pf) => pf.name === target.name) || null;
}

/** Why a target has no project field: the field has a new name, or it is gone. Null when the field is there. */
export function lostField(fields, target) {
  if (!target || target.kind !== 'field' || !fields || findTargetField(fields, target)) return null;
  const renamed = fields.find((pf) => pf.id === target.id);
  return { newName: renamed ? renamed.name : '' };
}

/** What happens to websites when a form lets go of older versions (LIMITS.history). */
export const droppedText = (revs) => 'Websites that still have the code of version ' + revs.join(', ') + ' can no longer send this form. Paste the new code there.';

/**
 * The tag of YouTrack that a stored one names, or null when this admin cannot see it or nobody can say which one it is: two
 * people can have tags with the same name. `ownerOf(ref)`: the login of its owner, or ''.
 */
export function findTag(ref, tags, ownerOf) {
  if (!ref) return null;
  const named = (tags || []).filter((t) => t.name === ref.name);
  const owner = ownerOf ? ownerOf(ref) : '';
  if (owner) return named.find((t) => t.ownerLogin === owner) || null;
  return named.length === 1 ? named[0] : null;
}

/** The value of the "Saved to" select for a target. `ownerOf`: see findTag. */
export function targetValue(target, tags, fields, ownerOf) {
  if (!target) return '';
  if (target.kind === 'field') {
    const pf = findTargetField(fields, target);
    return pf ? 'field:' + pf.id : 'field-current';
  }
  if (target.kind === 'tag') {
    const tag = findTag(target.tag, tags, ownerOf);
    return tag ? 'tag:' + tag.id : 'tag-current';
  }
  return target.kind;
}

/** Field key from a label: lowercase, a-z0-9_, starts with a letter, at most 32 characters. */
export function keyFromLabel(label) {
  let key = String(label || '').toLowerCase()
    .replace(/ı/g, 'i')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!/^[a-z]/.test(key)) key = key ? 'field_' + key : 'field';
  return key.slice(0, FormCore.LIMITS.keyLength).replace(/_+$/, '') || 'field';
}

/** `base`, or base_2, base_3… when taken. */
export function uniqueKey(base, taken) {
  if (!taken.has(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const suffix = '_' + n;
    const key = base.slice(0, FormCore.LIMITS.keyLength - suffix.length) + suffix;
    if (!taken.has(key)) return key;
  }
  return base;
}

/** Deep copy of a stored definition that the editor may change freely. */
export function draftFromDef(def) {
  const draft = JSON.parse(JSON.stringify(def));
  draft.fields.forEach((field) => {
    // A stored 0 means "not a text input"; leaving it would clamp to 1 when the input becomes text.
    if (!field.maxLength) delete field.maxLength;
  });
  return draft;
}

// ------------------------------------------------------------------ does the form fit the project?

const clean = (name) => FormCore.cleanText(name, 1000, false);

/** Names that the list field `pf` does not have; archived values count as values, YouTrack still takes them. */
export function namesOutside(names, pf) {
  if (!pf || !pf.bundle) return [];
  const known = new Set(pf.values.concat(pf.archived || []).map(clean));
  return names.filter((name) => name && !known.has(clean(name)));
}

/** The archived ones among `names`. */
export function archivedNames(names, pf) {
  if (!pf || !pf.bundle || !pf.archived) return [];
  const current = new Set(pf.values.map(clean));
  const archived = new Set(pf.archived.map(clean));
  return names.filter((name) => name && archived.has(clean(name)) && !current.has(clean(name)));
}

export function quoted(names) {
  return names.slice(0, 5).map((n) => '"' + n + '"').join(', ') + (names.length > 5 ? ' and ' + (names.length - 5) + ' more' : '');
}

/**
 * Why a value could not be saved to the custom field that `target` names, or null. `fits(type)`: whether the value can
 * be written to a field of that type; `names`: the list values that may be written.
 */
function targetProblem(target, fields, fits, names, label) {
  if (!target || target.kind !== 'field' || !fields || FormCore.isSlaField(target)) return null;
  const pf = findTargetField(fields, target);
  if (!pf && fields.unseen && fields.unseen.indexOf(target.name) >= 0) return null; // it is there, only this admin may not see it
  if (!pf) {
    const { newName } = lostField(fields, target);
    return newName
      ? { code: 'projectRenamed', message: label + ': the custom field "' + target.name + '" is now called "' + newName + '".' }
      : { code: 'projectMissing', message: label + ': the custom field "' + target.name + '" is no longer in this project, you may not see it, or it now has a type that a form cannot fill.' };
  }
  if (pf.type !== target.type && !fits(pf.type)) {
    return { code: 'projectType', message: label + ': the custom field "' + pf.name + '" now has the type ' + typeLabel(pf.type) + ', which does not take this value.' };
  }
  const outside = namesOutside(names, pf);
  return outside.length
    ? { code: 'projectValues', message: label + ': ' + quoted(outside) + (outside.length === 1 ? ' is not a value' : ' are not values') + ' of the custom field "' + pf.name + '".' }
    : null;
}

/**
 * Everything in a definition (or draft) that this project cannot store, in the form of the errors of
 * normalizeDefinition: [{ path, code, message }]. `fields`: the project's custom fields, or null while they load.
 * The backend checks the same when the form is saved.
 */
export function projectErrors(def, fields) {
  const errors = [];
  def.fields.forEach((field, i) => {
    const problem = targetProblem(field.target, fields, (type) => FormCore.inputWrites(field.input, type),
      isOptionInput(field.input) ? field.options || [] : [], field.label || 'Field ' + (i + 1));
    if (problem) errors.push({ ...problem, path: 'fields.' + i + (problem.code === 'projectValues' ? '.options' : '.target') });
  });
  def.presets.fields.forEach((preset, i) => {
    const problem = targetProblem(preset.target, fields, (type) => FormCore.presetFits(type, preset.value),
      [].concat(preset.value || []), 'Fixed value for ' + (preset.target ? preset.target.name : 'a field'));
    if (problem) errors.push({ ...problem, path: 'presets.fields.' + i + (problem.code === 'projectValues' ? '.value' : '') });
  });
  return errors;
}

/**
 * Takes over what changed in YouTrack and needs nothing from the admin: the present type of a custom field that still
 * takes the value, and its id (after an import, or when the field was removed and added again).
 */
export function adoptTypes(def, fields) {
  const adopt = (target, fits) => {
    const pf = findTargetField(fields, target);
    if (!pf) return;
    target.id = pf.id;
    if (pf.type !== target.type && fits(pf.type)) target.type = pf.type;
  };
  def.fields.forEach((field) => adopt(field.target, (type) => FormCore.inputFits(field.input, { kind: 'field', type })));
  def.presets.fields.forEach((preset) => adopt(preset.target, (type) => FormCore.presetFits(type, preset.value)));
}

/** When the project shows a conditional field, as the end of a sentence: '"Type" is "Order"'. */
export function conditionText(condition) {
  const values = condition.values.length ? quoted(condition.values) + (condition.orEmpty ? ' or empty' : '') : 'empty';
  return '"' + condition.field + '" is ' + values;
}
