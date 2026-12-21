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
 * Custom Helpdesk Forms – turns a submission of a custom form into the designed ticket.
 *
 * Every custom form has an online form of YouTrack, its carrier. Tickets come through it in two ways:
 *   - from a website with the code of the form. It appends an envelope with the submitted values to the description;
 *   - from YouTrack's own page of the online form (its direct link). The builder fills that page with the fields of the
 *     custom form; YouTrack puts the values into the summary, the description and the custom fields.
 * When the ticket is created, this rule:
 *   - connects a carrier: a setup ticket with a one-time code (from the builder) stamps the carrier online form;
 *   - for a stamped carrier, checks the values against the definition stored in the project (never against what the
 *     page sent), refuses the ticket with a message the page can show when something is missing or wrong, and
 *     otherwise writes the summary, custom fields, tags and a readable description without the envelope. A value that
 *     the project does not take (the project changed, the field is hidden) never costs the ticket: it goes into the
 *     description.
 * Tickets from any other channel are not touched, unless they come with answers in the app's label fields (keepAnswers).
 *
 * Nothing here relies on ctx.currentUser: for a form submission it is the reporter account that YouTrack created or
 * matched for the email address, which the submitter controls.
 */
const entities = require('@jetbrains/youtrack-scripting-api/entities');
const workflow = require('@jetbrains/youtrack-scripting-api/workflow');
const core = require('./form-core');

const REQUIRED_CODES = ['required', 'requiredCheckbox', 'requiredChoice'];
const SINGLE_BUNDLE = ['enum[1]', 'ownedField[1]', 'version[1]', 'build[1]'];
const MULTI_BUNDLE = ['enum[*]', 'ownedField[*]', 'version[*]', 'build[*]'];

function attempt(fn, fallback) {
  try {
    return fn();
  } catch (e) {
    return fallback;
  }
}

function channelOf(issue) {
  return attempt(() => issue.channel || null, null);
}

/** The carrier stamp of the channel, or '' (also for mailbox channels, which do not have the property). */
function stampOf(channel) {
  if (!channel) return '';
  const value = attempt(() => channel.extensionProperties.hfCarrier, '');
  return typeof value === 'string' ? value : '';
}

function readStore(project) {
  const raw = attempt(() => JSON.parse(project.extensionProperties.hfStore || 'null'), null);
  return core.normalizeStore(raw);
}

function findFormByStamp(store, stamp) {
  const keys = Object.keys(store.forms);
  for (let i = 0; i < keys.length; i++) {
    if (store.forms[keys[i]].carrier.stamp === stamp) return store.forms[keys[i]];
  }
  return null;
}

/**
 * The language of messages for the person who sends the form: that of the form, or the one that the page showed. It is never
 * the one of the YouTrack profile: YouTrack takes the account from the email address, which anybody can type, so the answer
 * would tell strangers who has an account and in which language.
 */
function languageFor(form, def, shown) {
  if (def.locale !== core.AUTO) return def.locale;
  return shown || ticketLanguage(form);
}

/** The language of what the app writes into tickets of such a form: that of YouTrack, which its page record knows. */
function ticketLanguage(form) {
  return (form.carrier.page && form.carrier.page.lang) || 'en';
}

// Whether this run of the rule has refused the ticket, so that `guarded` can tell a refusal from a script error.
let refusing = false;

/** Refuses the ticket. YouTrack returns the text to the submitter (400) and creates nothing. */
function reject(locale, code, keys, messageId, params) {
  refusing = true;
  console.log('custom-helpdesk-forms: refused a submission (' + code + ')');
  workflow.check(false, core.formatError(code, keys, core.t(locale, messageId, params)));
}

function labelsOf(def, keys) {
  return keys.map((key) => {
    const field = core.fieldByKey(def, key);
    return field ? field.label : key;
  }).join(', ');
}

// ------------------------------------------------------------------ carrier setup

/**
 * Handles a setup ticket from the builder. Returns true when the carrier was connected.
 * The one-time code must match, must not be expired, and the ticket must come through the online form that the
 * admin chose (same name), so that a code seen by someone else cannot connect another online form.
 */
function bindCarrier(issue, channel, store, payload) {
  const form = Object.prototype.hasOwnProperty.call(store.forms, payload.f) ? store.forms[payload.f] : null;
  const pending = Object.prototype.hasOwnProperty.call(store.pending, payload.f) ? store.pending[payload.f] : null;
  if (!form || !pending || pending.nonce !== payload.bind || pending.expires < Date.now()) return false;
  // the stored title went through cleanText (trimmed, at most LIMITS.title characters), so compare it the same way
  const cut = (text) => core.cleanText(text, core.LIMITS.title, false);
  const channelName = cut(cut(attempt(() => channel.name, '')));
  if (!form.carrier.stamp || !channelName || channelName !== form.carrier.title) return false;
  const stamped = attempt(() => {
    channel.extensionProperties.hfCarrier = form.carrier.stamp;
    return true;
  }, false);
  if (!stamped) return false;
  form.carrier.bound = true;
  form.carrier.boundAt = Date.now();
  form.carrier.setupIssue = issue.id;
  delete store.pending[payload.f];
  issue.project.extensionProperties.hfStore = JSON.stringify(store);
  issue.summary = 'Custom Helpdesk Forms: online form connected (you can delete this ticket)';
  issue.description = 'Custom Helpdesk Forms created this ticket to connect the online form "' +
    core.escapeMarkdown(form.carrier.title) + '" to the custom form "' + core.escapeMarkdown(form.def.title) +
    '". New tickets from that online form are now checked and filled in by the app. You can delete this ticket.';
  console.log('custom-helpdesk-forms: connected the carrier of form ' + form.key);
  return true;
}

// ------------------------------------------------------------------ writing values

function dateValue(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], 12) : NaN;
}

/** Whether the project shows the field for this issue (custom fields can depend on the value of another field). */
function isVisible(issue, projectField) {
  return attempt(() => projectField.isVisibleInIssue(issue) !== false, true);
}

/** The value of a list field with this name, or null when there is none or the project does not allow it here. */
function findOption(issue, projectField, name) {
  const option = attempt(() => projectField.findValueByName(name), null);
  if (!option) return null;
  const filtered = attempt(() => !!projectField.valuesCondition, false);
  return filtered && attempt(() => projectField.isValuePermittedInIssue(issue, option), true) === false ? null : option;
}

/** Writes a number. False when the field cannot hold it. `lost`: the field shows other digits than were typed. */
function setNumber(issue, name, text, type) {
  const number = type === 'integer' ? parseInt(text, 10) : parseFloat(text);
  if (type === 'integer' && !core.fitsInteger(text)) return { done: false };
  issue.fields[name] = number;
  const stored = attempt(() => Number(issue.fields[name]), NaN);
  return { done: true, lost: core.sameNumber(text, isFinite(stored) ? stored : number) ? null : text };
}

/**
 * Writes a value to a custom field of the issue, by the type the field has now. `write`: { target, value } and, for a
 * customer's value, { input, text, markdown }: the input that was used and the value as the description shows it.
 * Returns { done, lost }: `done` is false when nothing was written (the field is gone, hidden, or does not take the
 * value), and `lost` is the part of the value that the field does not show.
 * YouTrack shows "text" fields as Markdown, so a customer's value is escaped like the description (no images or
 * mentions); fixed values from the admin are written as they are.
 */
function setCustomField(issue, write) {
  const none = { done: false };
  const { target, value, input } = write;
  const projectField = attempt(() => issue.project.findFieldByName(target.name), null);
  if (!projectField) return none;
  const type = attempt(() => String(projectField.typeName), '');
  if (type !== target.type) {
    if (input ? !core.inputWrites(input, type) : !core.presetFits(type, value)) return none;
  }
  // YouTrack refuses to write a field that its condition hides
  if (!isVisible(issue, projectField)) return none;
  return attempt(() => {
    const name = target.name;
    const list = Array.isArray(value) ? value : [value];
    if (type === 'text') {
      issue.fields[name] = input ? write.markdown : list.join(', ');
    } else if (type === 'string') {
      issue.fields[name] = input ? write.text : list.join(', ');
    } else if (type === 'integer' || type === 'float') {
      return setNumber(issue, name, list[0], type);
    } else if (type === 'date') {
      // a date and time from a form whose field became a date: the day that the customer chose, whatever the time zone
      const time = dateValue(String(list[0]).slice(0, 10));
      if (!isFinite(time)) return none;
      issue.fields[name] = time;
      return { done: true, lost: String(list[0]).length > 10 ? value : null };
    } else if (type === 'date and time') {
      const time = isFinite(dateValue(list[0])) ? dateValue(list[0]) : Date.parse(list[0]);
      if (!isFinite(time)) return none;
      issue.fields[name] = time;
      // older forms may still use a field that the SLA policies overwrite
      if (core.isSlaField({ name: name, type: type })) return { done: true, lost: value };
    } else if (SINGLE_BUNDLE.indexOf(type) >= 0) {
      const option = findOption(issue, projectField, list[0]);
      if (!option) return none;
      issue.fields[name] = option;
    } else if (MULTI_BUNDLE.indexOf(type) >= 0) {
      const options = list.map((item) => findOption(issue, projectField, item));
      const found = options.filter(Boolean);
      if (!found.length) return none;
      // replace, not add: a new ticket already has the field's default values
      issue.fields[name].clear();
      found.forEach((option) => issue.fields[name].add(option));
      const lost = list.filter((item, i) => !options[i]);
      return { done: true, lost: lost.length ? lost : null };
    } else {
      return none;
    }
    return { done: true, lost: null };
  }, none);
}

/**
 * The result of a write after all fields have their final values: a later write can hide the field, or rule out a value
 * of a filtered list (YouTrack then clears it).
 */
function finalResult(issue, write) {
  if (!write.result.done) return write.result;
  const projectField = attempt(() => issue.project.findFieldByName(write.target.name), null);
  if (!projectField) return write.result;
  if (!isVisible(issue, projectField)) return { done: false };
  if (core.BUNDLE_TYPES.indexOf(attempt(() => String(projectField.typeName), '')) < 0) return write.result;
  const names = [].concat(write.value);
  const refused = names.filter((name) => !findOption(issue, projectField, name));
  if (!refused.length) return write.result;
  return refused.length === names.length ? { done: false } : { done: true, lost: refused };
}

/**
 * Writes the values of the customer and the fixed values. A field can depend on another one (it is shown, or a value
 * is allowed, only for some values of that field), whatever their order in the form, so what could not be written, or
 * only in part, is tried again while other writes succeed. Returns the writes (see setCustomField) with what became of
 * them in `result`.
 */
function writeFields(issue, writes) {
  let open = writes;
  for (let pass = 0; pass < 4 && open.length; pass++) {
    const before = open.length;
    open.forEach((w) => { w.result = setCustomField(issue, w); });
    open = open.filter((w) => !w.result.done || Array.isArray(w.result.lost));
    if (open.length === before) break;
  }
  writes.forEach((w) => { w.result = finalResult(issue, w); });
  return writes;
}

function addTag(issue, ref) {
  const tag = attempt(() => entities.Tag.findByExtensionProperties({ hfTag: ref.key }).first(), null);
  if (!tag) return false;
  return attempt(() => {
    issue.tag(tag);
    return true;
  }, false);
}

// ------------------------------------------------------------------ the rule

function intake(ctx) {
  const issue = ctx.issue;
  const channel = channelOf(issue);
  const stamp = stampOf(channel);
  const envelope = core.parseEnvelope(issue.description);
  const store = readStore(issue.project);

  if (envelope.found && !envelope.error && envelope.payload.bind && bindCarrier(issue, channel, store, envelope.payload)) return;
  const answers = takeAnswers(issue);
  if (!stamp) return keepAnswers(issue, answers);

  const form = findFormByStamp(store, stamp);
  if (!form) {
    // YouTrack's page of a form that was deleted or has another link now. The stamp does not say which: both languages.
    if (!envelope.found) return refuse({ key: '(unknown)' }, 'unknown', Object.keys(core.MESSAGES).map((loc) => core.t(loc, 'srvGone')).join(' / '));
    // an old carrier of a form that now uses another one: answer in the language of the form the page names
    const named = envelope.found && !envelope.error && typeof envelope.payload.f === 'string' &&
      Object.prototype.hasOwnProperty.call(store.forms, envelope.payload.f) ? store.forms[envelope.payload.f] : null;
    return reject(named ? languageFor(named, named.def, envelope.payload.l) : 'en', 'unknown', [], 'srvUnknown');
  }
  if (!envelope.found) return intakePage(issue, form, answers);
  const shown = envelope.error ? '' : envelope.payload.l;
  const locale = languageFor(form, form.def, shown);
  if (envelope.error || envelope.payload.f !== form.key) return reject(locale, 'bad', [], 'srvBad');
  if (form.status === 'paused') return reject(locale, 'paused', [], 'srvPaused');
  const payload = envelope.payload;
  const published = core.definitionForRevision(form, payload.r);
  if (!published) return reject(locale, 'old', [], 'srvOld');
  const def = core.inLanguage(published, ticketLanguage(form));
  const told = languageFor(form, published, shown);
  // pages with the code of the form never fill label fields: this was added by hand
  if (givenAnswers(answers).length) return reject(told, 'bad', [], 'srvBad');
  if (payload.h) return reject(told, 'spam', [], 'srvSpam');
  if (payload.t < core.LIMITS.minFillMs) return reject(told, 'tooFast', [], 'srvTooFast');

  // validateSubmission only reads plain JSON, but a request made by hand must still end in our answer, never in
  // a script error. The page sends values it already checked, in canonical form ("2.75", not "2,75"), so they are
  // not read with the form's locale rules again.
  const result = attempt(() => core.validateSubmission(def, payload.d, { strictKeys: true, canonical: true }), null);
  if (!result) return reject(told, 'bad', [], 'srvBad');
  const errors = result.errors;
  if (errors.length) {
    // The form page never sends keys the definition does not have, so such a request was made by hand. The
    // answer does not repeat what was sent.
    if (errors.some((e) => e.code === 'unknown' || e.code === 'bad')) return reject(told, 'bad', [], 'srvBad');
    const missing = errors.filter((e) => REQUIRED_CODES.indexOf(e.code) >= 0).map((e) => e.key);
    if (missing.length) return reject(told, 'required', missing, 'srvRequired', { labels: labelsOf(def, missing) });
    const wrong = errors.map((e) => e.key);
    return reject(told, 'invalid', wrong, 'srvInvalid', { labels: labelsOf(def, wrong) });
  }
  const values = result.values;

  // Everything is valid: build the ticket. `kept`: values that their target did not take, for the description.
  const kept = [];

  // YouTrack takes the reporter from the request, not from the envelope. When the account has another address (or
  // hides it), the agent still sees the one that the customer typed.
  const emailField = def.fields.filter((f) => f.target && f.target.kind === 'email')[0];
  const reporterEmail = attempt(() => String(issue.reporter.email || ''), '');
  if (emailField && String(values[emailField.key] || '').toLowerCase() !== reporterEmail.toLowerCase()) {
    kept.push(valueLine(def, emailField, values[emailField.key]));
  }
  return fill(issue, form, def, payload.r, values, { kept: kept, text: '', written: () => false });
}

/** The write of the form's name into the field that the builder set up for it (store.formField), or null. */
function formMark(project, form) {
  const setup = readStore(project).formField;
  const value = setup.on && setup.name ? setup.values[form.key] : '';
  return value ? { target: { kind: 'field', id: '0-0', name: setup.name, type: 'enum[1]' }, value: value, input: '', field: null } : null;
}

/** "Label: value" as it stands in the description. */
function valueLine(def, field, value) {
  return '**' + core.escapeMarkdown(field.label) + ':** ' + core.markdownValue(def, field, value);
}

// What YouTrack's Markdown makes of a text: links, images, HTML, mentions.
const ACTIVE_RE = /[<@]|\]\(|\]\[|\]:|!\[|:\/\/|www\.|&#?\w+;/i;

/**
 * YouTrack stores every custom field that a request names, also one made by hand with fields that the form does not have.
 * "text" fields are shown as Markdown, so an address of an image or a disguised link in them would reach the agents. Such
 * a text is escaped, unless this rule wrote it. Fields without a place in the form keep their values: other workflow rules
 * may have set them.
 */
function calmTexts(issue, writes) {
  const ours = writes.filter((w) => w.result.done).map((w) => w.target.name.toLowerCase());
  attempt(() => {
    issue.project.fields.forEach((projectField) => {
      if (attempt(() => String(projectField.typeName), '') !== 'text' || labelStamp(projectField)) return;
      if (ours.indexOf(projectField.name.toLowerCase()) >= 0) return;
      attempt(() => {
        const text = issue.fields[projectField.name];
        if (text && ACTIVE_RE.test(String(text))) issue.fields[projectField.name] = core.escapeMultiline(core.cleanText(text, core.LIMITS.envelope, true));
        return true;
      }, false);
    });
    return true;
  }, false);
}

/** Empties a field that should have a fixed value but could not get it, when somebody chose another value for it. */
function clearSent(issue, name) {
  const projectField = findField(issue, name);
  if (!projectField) return;
  attempt(() => {
    const type = String(projectField.typeName);
    if (core.BUNDLE_TYPES.indexOf(type) >= 0 && !isChosen(projectField, labelValue(issue, projectField))) return false;
    if (MULTI_BUNDLE.indexOf(type) >= 0) issue.fields[name].clear();
    else if (issue.fields[name] !== null && issue.fields[name] !== undefined) issue.fields[name] = null;
    return true;
  }, false);
}

/**
 * Fills in the ticket from checked values. `own`: { kept: lines for the description, text: Markdown that follows the
 * description paragraphs, written(field): whether YouTrack already put this value into its custom field }.
 */
function fill(issue, form, def, rev, values, own) {
  const kept = own.kept;
  const writes = [];
  const filled = Object.create(null);
  const there = [];
  def.fields.forEach((field) => {
    if (!Object.prototype.hasOwnProperty.call(values, field.key) || !field.target) return;
    const value = values[field.key];
    if (field.target.kind === 'field') {
      filled[field.target.name.toLowerCase()] = true;
      if (own.written(field)) {
        there.push({ target: field.target, value: value, input: field.input, field: field, result: { done: true, lost: null } });
        return;
      }
      writes.push({
        target: field.target, value: value, input: field.input, field: field,
        text: core.displayValue(def, field, value), markdown: core.markdownValue(def, field, value)
      });
    } else if (field.target.kind === 'tag' && value === true && !addTag(issue, field.target.tag)) {
      kept.push(valueLine(def, field, true));
    }
  });
  // Fixed values and tags come from the current definition, also for a page with older code: the page does not
  // show them, so a change to them applies at once. A field that the customer filled in is not overwritten.
  form.def.presets.fields.forEach((preset) => {
    if (filled[preset.target.name.toLowerCase()] === true) return;
    writes.push({ target: preset.target, value: preset.value, input: '', field: null });
  });
  // the name of the form first: the other fields may be shown only for it
  const mark = formMark(issue.project, form);
  if (mark) writes.unshift(mark);
  writeFields(issue, writes);
  there.forEach((w) => { w.result = finalResult(issue, w); });
  writes.concat(there).forEach((w) => {
    if (w.field) {
      if (!w.result.done) kept.push(valueLine(def, w.field, w.value));
      else if (w.result.lost) kept.push(valueLine(def, w.field, w.result.lost));
    } else if (!w.result.done || w.result.lost) {
      // not in the description, which the customer can read: fixed values are not shown to customers
      console.log('custom-helpdesk-forms: could not set a fixed value of form ' + form.key);
      if (!w.result.done) clearSent(issue, w.target.name);
    }
  });
  form.def.presets.tags.forEach((ref) => {
    if (!addTag(issue, ref)) console.log('custom-helpdesk-forms: a fixed tag of form ' + form.key + ' was not found');
  });

  calmTexts(issue, writes);

  const summary = core.composeSummary(def, values);
  if (summary) issue.summary = summary;
  const parts = [core.composeDescription(def, values, null), own.text];
  if (kept.length) parts.push(kept.join('  \n'));
  parts.push('_' + core.escapeMarkdown(core.t(def.locale, 'srvSubmittedVia', { title: def.title, rev: rev })) + '_');
  issue.description = parts.filter(Boolean).join('\n\n');
  console.log('custom-helpdesk-forms: accepted a submission of form ' + form.key + ' (version ' + rev + ')');
}

// ------------------------------------------------------------------ requests from YouTrack's own page

/** Refuses a request from YouTrack's page, which shows the text as it is (no tag for our own pages). */
function refuse(form, code, text) {
  refusing = true;
  console.log('custom-helpdesk-forms: refused a request from the online form of ' + form.key + ' (' + code + ')');
  workflow.check(false, text);
}

/**
 * What a box of YouTrack's page put into a custom field, as validateSubmission reads it: { value } (undefined when it
 * is empty), or null when there is nothing to check: the field is gone, its condition hides it, or its type changed
 * and is checked by YouTrack alone.
 */
function readBox(issue, field, projectField) {
  if (!projectField || !isVisible(issue, projectField)) return null;
  const type = attempt(() => String(projectField.typeName), '');
  if (!core.inputFits(field.input, { kind: 'field', type: type })) return null;
  return attempt(() => {
    const value = issue.fields[projectField.name];
    if (value === null || value === undefined) return { type: type, value: undefined };
    if (MULTI_BUNDLE.indexOf(type) >= 0) {
      const names = [];
      value.forEach((option) => names.push(option.name));
      return { type: type, value: names };
    }
    if (SINGLE_BUNDLE.indexOf(type) >= 0) return { type: type, value: value.name };
    if (type === 'date') return { type: type, value: new Date(value).toISOString().slice(0, 10) };
    if (type === 'date and time') return { type: type, value: new Date(value).toISOString().slice(0, 19) + 'Z' };
    // the page has a plain text box for a list that is saved to a text field: accept it in any case
    const text = String(value);
    return { type: type, value: anyCase(field, text) };
  }, null);
}

/** A choice typed into a plain text box, in any case. */
function anyCase(field, text) {
  return field.options.filter((item) => item.toLowerCase() === text.trim().toLowerCase())[0] || text;
}

/** The stamp of a label field (FormCore.labelField), or '' for every other custom field. */
function labelStamp(projectField) {
  const stamp = attempt(() => String(projectField.extensionProperties.hfLabel || ''), '');
  return core.STAMP_RE.test(stamp) ? stamp : '';
}

/** Calls `visit(projectField, stamp)` for the label fields of the project that YouTrack shows for this ticket. */
function eachLabelField(issue, visit) {
  attempt(() => {
    issue.project.fields.forEach((projectField) => {
      const stamp = labelStamp(projectField);
      if (stamp && isVisible(issue, projectField)) visit(projectField, stamp);
    });
    return true;
  }, false);
}

/** The value of a label field as validateSubmission reads it, or undefined when it is empty. */
function labelValue(issue, projectField) {
  return attempt(() => {
    const type = String(projectField.typeName);
    const value = issue.fields[projectField.name];
    if (value === null || value === undefined) return undefined;
    if (MULTI_BUNDLE.indexOf(type) >= 0) {
      const names = [];
      value.forEach((option) => names.push(option.name));
      return names.length ? names : undefined;
    }
    if (SINGLE_BUNDLE.indexOf(type) >= 0) return value.name;
    if (type === 'date') return new Date(value).toISOString().slice(0, 10);
    if (type === 'date and time') return new Date(value).toISOString().slice(0, 19) + 'Z';
    return String(value);
  }, undefined);
}

/** Whether someone chose this value of a list. The default that the project may have for it is in every new ticket. */
function isChosen(projectField, value) {
  if (value === undefined) return false;
  const defaults = [];
  attempt(() => projectField.defaultValues.forEach((item) => { defaults.push(item.name); })); // only lists have them
  return ![].concat(value).every((name) => defaults.indexOf(name) >= 0);
}

function hasAnswers(issue) {
  let found = false;
  eachLabelField(issue, (projectField) => { found = found || isChosen(projectField, labelValue(issue, projectField)); });
  return found;
}

/**
 * Takes the answers out of the label fields: { [stamp]: { label, value } }, with the `value` of labelValue. Afterwards all
 * of them are empty, also those of other forms: they only carry answers to this rule, and YouTrack stored exactly what was
 * sent, even for fields that the page does not have.
 */
function takeAnswers(issue) {
  const answers = Object.create(null);
  const filled = [];
  eachLabelField(issue, (projectField, stamp) => {
    const name = projectField.name;
    const value = labelValue(issue, projectField);
    answers[stamp] = {
      label: attempt(() => String(projectField.localizedName || name), name).replace(/ ?\*$/, ''),
      type: attempt(() => String(projectField.typeName), ''),
      value: value,
      chosen: isChosen(projectField, value),
      asked: false
    };
    if (value !== undefined) filled.unshift({ name: name, many: Array.isArray(value) });
  });
  // only now, and the last one first: emptying a field hides the fields whose condition is about it
  filled.forEach((f) => attempt(() => {
    if (f.many) issue.fields[f.name].clear();
    else issue.fields[f.name] = null;
  }));
  return answers;
}

function givenAnswers(answers) {
  return Object.keys(answers).map((stamp) => answers[stamp]).filter((answer) => answer.chosen);
}

function answerLine(answer) {
  return '**' + core.escapeMarkdown(answer.label) + ':** ' + core.escapeMultiline(core.cleanText([].concat(answer.value).join(', '), core.LIMITS.envelope, true));
}

/**
 * A ticket from an online form that the app does not know, for example a copy that someone made of one in YouTrack: its
 * answers would be lost in the label fields, so they go to the description and, when there is none, to the summary.
 */
function keepAnswers(issue, answers) {
  const given = givenAnswers(answers);
  if (!given.length) return;
  if (!String(issue.summary || '').trim()) issue.summary = core.cleanText([].concat(given[0].value).join(', '), core.LIMITS.summary, false);
  issue.description = [String(issue.description || '').trim(), given.map(answerLine).join('  \n')].filter(Boolean).join('\n\n');
}

function findField(issue, name) {
  return attempt(() => issue.project.findFieldByName(name), null);
}

/**
 * The custom field whose box a page has for `field`, or null. "Saved to" may be another one by now (Page.own). When the
 * project has no field with the old name, it was renamed and the form was repaired.
 */
function boxField(issue, page, field) {
  const own = Object.prototype.hasOwnProperty.call(page.own, field.key) ? findField(issue, page.own[field.key]) : null;
  return own || findField(issue, field.target.name);
}

/**
 * Where a page puts the answer to `field`: the stamp of its label field, '(summary)', '(description)', or 'field:' and the
 * name of another custom field. '' when it has no box for it.
 */
function boxPlace(issue, page, field) {
  if (!field.target || field.target.kind === 'email' || page.boxes.indexOf(field.key) < 0) return '';
  if (Object.prototype.hasOwnProperty.call(page.fields, field.key)) return page.fields[field.key].stamp;
  const projectField = field.target.kind === 'field' ? boxField(issue, page, field) : null;
  return projectField ? 'field:' + projectField.name : '(' + field.target.kind + ')';
}

/** All places where a page puts answers. */
function answerPlaces(issue, form, page) {
  const def = core.definitionForRevision(form, page.rev);
  return def ? def.fields.map((f) => boxPlace(issue, page, f)).concat(page.more ? '(description)' : '').filter(Boolean) : [];
}

/** Whether someone filled in one of these places. A value that is the project's default does not count. */
function isFilled(issue, answers, place) {
  if (place === '(summary)') return !!String(issue.summary || '').trim();
  if (place === '(description)') return !!String(issue.description || '').trim();
  if (place.indexOf('field:') !== 0) return !!answers[place] && answers[place].chosen;
  const projectField = findField(issue, place.slice(6));
  return !!projectField && isVisible(issue, projectField) && isChosen(projectField, labelValue(issue, projectField));
}

/**
 * The record of the page that a request came from. There are two while the online form changes, and afterwards for pages
 * that customers opened before: `other` counts when the answers stand where only that page puts them. Boxes of label fields
 * and custom fields decide first: YouTrack's own editor adds the boxes "Summary" and "Description" to any page (addedBoxes in
 * online-form.js), so a text there does not say which page it was.
 */
function usedPage(issue, form, answers) {
  const { page, other } = form.carrier;
  if (!page || !other) return page || other;
  if (!isUsable(form, other, page)) return page;
  const one = answerPlaces(issue, form, page);
  const two = answerPlaces(issue, form, other);
  const only = (a, b, sure) => a.some((place) => b.indexOf(place) < 0 && (!sure || place.charAt(0) !== '(') && isFilled(issue, answers, place));
  if (only(two, one, true) !== only(one, two, true)) return only(two, one, true) ? other : page;
  return only(two, one) && !only(one, two) ? other : page;
}

/** Whether a customer may still send page `other`: an update is under way, or the last one was not long ago. */
function isUsable(form, other, page) {
  if (other.until) return other.until > Date.now();
  return other.next === true || isLater(form, other, page);
}

/** Whether page `a` was made after page `b`. "Saved to" can change without a new version: then only the later one has that field. */
function isLater(form, a, b) {
  const def = core.definitionForRevision(form, a.rev);
  const isPresent = (page) => !!def && def.fields.every((f) => !Object.prototype.hasOwnProperty.call(page.own, f.key) ||
    (!!f.target && page.own[f.key] === f.target.name));
  return a.rev > b.rev || (a.rev === b.rev && isPresent(a) && !isPresent(b));
}

/** Whether a choice in the list of a checkbox is a tick: true, false, or null when its words are unknown. In every language:
 * the list may change a moment before the version does, and a "No" must never count as a tick. */
function ticked(field, name) {
  const says = (id) => Object.keys(core.MESSAGES).some((loc) => core.t(loc, id) === name);
  return says('no') ? false : field.required || says('yes') ? true : null;
}

/** Whether the value of a list is the project's default, which nobody chose. True when YouTrack does not say. */
function isProjectDefault(projectField, value) {
  return attempt(() => {
    const names = [];
    projectField.defaultValues.forEach((item) => names.push(item.name));
    return [].concat(value).every((name) => names.indexOf(name) >= 0);
  }, true);
}

/** Whether the project no longer offers every choice of the form: then YouTrack's page does not either. */
function listChanged(projectField, field) {
  if (core.BUNDLE_TYPES.indexOf(attempt(() => String(projectField.typeName), '')) < 0) return false;
  return field.options.some((name) => {
    const option = attempt(() => projectField.findValueByName(name), null);
    return !option || option.isArchived === true;
  });
}

/** The problems of a request in `lang`, with the labels of the form: what is missing first, then up to three wrong values. */
function problemText(fields, lang, missing, wrong) {
  const def = Object.assign({}, fields, { locale: lang });
  const parts = [];
  if (missing.length) parts.push(core.t(def.locale, 'srvRequired', { labels: missing.map((f) => f.label).join(', ') }));
  wrong.slice(0, 3).forEach((e) => {
    const field = core.fieldByKey(def, e.key);
    const shown = field.options.slice();
    while (shown.length > 1 && shown.join(', ').length > 1000) shown.pop();
    const options = shown.join(', ') + (shown.length < field.options.length ? ', ' + core.t(def.locale, 'pageMoreOptions', { n: field.options.length - shown.length }) : '');
    parts.push(field.label + ': ' + (e.code === 'option' ? core.t(def.locale, 'srvOptions', { options: options })
      : e.code === 'date' ? core.t(def.locale, 'srvDate') // typed into a text box (LABEL_TYPES)
      : core.fieldErrorMessage(def, field, e.code)));
  });
  return parts.join(' ');
}

/**
 * A request from YouTrack's own page of the online form. Its boxes are checked like the fields of the app's own pages.
 * Fields without a box were asked for in the text above the description box, so their answers are in the description.
 */
function intakePage(issue, form, answers, retry) {
  const page = retry ? retry.page : usedPage(issue, form, answers);
  const published = page ? core.definitionForRevision(form, page.rev) : null;
  if (!published) return refuse(form, 'noPage', core.t(languageFor(form, form.def), 'unavailable'));
  const def = core.inLanguage(published, ticketLanguage(form));
  const told = languageFor(form, published);
  if (form.status === 'paused') return refuse(form, 'paused', core.t(told, 'srvPaused'));

  // Nothing is ever cut without a word: a text that is too long is refused, here or with its field (validateSubmission).
  const longest = core.LIMITS.envelope;
  if ([issue.description, issue.summary].some((text) => String(text || '').length > longest)) return refuse(form, 'tooLong', core.t(told, 'tooLong', { max: longest }));
  const typed = core.cleanText(issue.description, longest, true);
  const data = {};
  const types = Object.create(null);
  const sources = Object.create(null); // the custom fields of the boxes
  const labeled = [];
  const boxes = [];
  const rest = [];
  let typedIn = null;
  def.fields.forEach((field) => {
    const kind = field.target ? field.target.kind : '';
    if (kind === 'email') return; // YouTrack took the reporter from it, or from the login
    if (Object.prototype.hasOwnProperty.call(page.fields, field.key)) {
      const answer = answers[page.fields[field.key].stamp];
      if (!answer) return; // removed from the project or hidden: nobody could answer, and the builder says so
      // its type was changed in the project: the answer goes to the description as it is, unchecked (like readBox)
      const isText = (type) => type === 'string' || type === 'text';
      const type = core.LABEL_TYPES[field.input];
      if (answer.type !== type && !(isText(answer.type) && isText(type))) return;
      const value = field.input === 'checkbox' && answer.value !== undefined ? ticked(field, answer.value) : answer.value;
      answer.asked = value !== null; // an unknown choice goes to the description like an answer that nobody asked for
      if (value !== undefined && value !== null) data[field.key] = value;
      labeled.push(field);
    } else if (page.boxes.indexOf(field.key) < 0) {
      rest.push(field);
    } else if (kind === 'summary') {
      data[field.key] = anyCase(field, String(issue.summary || ''));
      boxes.push(field);
    } else if (kind === 'description') {
      data[field.key] = typed;
      typedIn = field;
      // the box also holds the answers for the fields without one
      boxes.push(page.more ? Object.assign({}, field, { maxLength: core.LIMITS.textMax }) : field);
    } else if (kind === 'field') {
      const projectField = boxField(issue, page, field);
      const box = readBox(issue, field, projectField);
      if (!box) return;
      if (box.value !== undefined) data[field.key] = box.value;
      sources[field.key] = projectField;
      // The answer is in the box of another field than the one the form saves it to now: without a type, it is written there.
      // The other field keeps its copy: the project may require a value there, and the rule cannot see that.
      if (projectField.name.toLowerCase() === field.target.name.toLowerCase()) types[field.key] = box.type;
      boxes.push(field);
    }
  });

  const place = (key) => def.fields.findIndex((field) => field.key === key);
  const shown = Object.assign({}, def, { fields: labeled.concat(boxes).sort((x, y) => place(x.key) - place(y.key)) });
  // read as `published` says, not in the language of the ticket: nobody knows which one the person writes (see AUTO)
  const check = (fields, canonical) => core.validateSubmission(Object.assign({}, published, { fields: fields }), data, { canonical: canonical });
  // Answers in label fields are read as people type them ("2,5" in Turkish and German); values of other fields are in their stored form.
  const fromLabels = check(labeled, false);
  const isTyped = (field) => field.target.kind === 'summary';
  const fromBoxes = check(boxes.filter((f) => !isTyped(f)), true);
  const fromSummary = check(boxes.filter(isTyped), false);
  const values = Object.assign({}, fromLabels.values, fromBoxes.values, fromSummary.values);
  const errors = fromLabels.errors.concat(fromBoxes.errors, fromSummary.errors).sort((x, y) => place(x.key) - place(y.key));
  const isMissing = (e) => REQUIRED_CODES.indexOf(e.code) >= 0;
  const missing = errors.filter(isMissing).map((e) => core.fieldByKey(shown, e.key));
  if (page.more && !typed) rest.filter((f) => f.required).forEach((f) => missing.push(f));
  // A value that the form does not offer: in a label field someone changed the list in the project, so the choice goes to
  // the description. Elsewhere the page may show the project's default value, which nobody chose (alone it is no answer to
  // a required question), or the list of the project is another one by now. Then the value stays where YouTrack put it.
  const unknown = errors.filter((e) => e.code === 'option' && labeled.some((field) => field.key === e.key));
  const isDefault = (field) => {
    const names = [].concat(data[field.key]);
    const others = names.filter((name) => field.options.indexOf(name) < 0);
    return listChanged(sources[field.key], field) || ((!field.required || others.length < names.length) && isProjectDefault(sources[field.key], others));
  };
  const wrong = errors.filter((e) => !isMissing(e) && unknown.indexOf(e) < 0 && (e.code !== 'option' || !isDefault(core.fieldByKey(shown, e.key))));
  if (missing.length || wrong.length) {
    const problem = retry && retry.problem ? retry.problem : [missing.length ? 'required' : 'invalid', problemText(shown, told, missing, wrong)];
    // an update is under way, or its last step got lost: YouTrack may show the later page already
    const { other } = form.carrier;
    // The same when the earlier page was taken because of a text in an added box, which the present page does not need.
    const next = page === other ? form.carrier.page : other;
    if (!retry && next && (page === other || isLater(form, next, page))) {
      Object.keys(answers).forEach((stamp) => { answers[stamp].asked = false; });
      return intakePage(issue, form, answers, { page: next, problem: page === other ? null : problem });
    }
    // A page that was open before the last update does not have a question, or its box, that is new since then. Or the
    // answer stands in the box that it had there, which belongs to another question now.
    const before = !retry && other && other !== page ? core.definitionForRevision(form, other.rev) : null;
    const isNew = !!before && missing.some((f) => {
      const old = core.fieldByKey(before, f.key);
      const place = old ? boxPlace(issue, other, old) : '';
      return !old || (place !== boxPlace(issue, page, f) && (!place || isFilled(issue, answers, place)));
    });
    return refuse(form, problem[0], problem[1] + (isNew ? ' ' + core.t(told, 'srvReload') : ''));
  }
  // a custom field gets those of several choices that the form offers, the others go to the description
  const unknownLines = unknown.map((e) => {
    const field = core.fieldByKey(def, e.key);
    const names = [].concat(data[e.key]);
    const known = field.target.kind === 'field' ? names.filter((name) => field.options.indexOf(name) >= 0) : [];
    if (known.length) values[e.key] = known;
    return valueLine(def, field, names.filter((name) => known.indexOf(name) < 0));
  });
  // YouTrack's own editor puts a required box "Summary" on a page that has none (addedBoxes in online-form.js). What people
  // write there is an answer, too. Without another summary it simply stays the summary of the ticket.
  const summary = core.composeSummary(shown, values);
  const extra = boxes.some((field) => field.target.kind === 'summary') ? '' : core.cleanText(issue.summary, longest, false);
  const extraLine = extra && summary && extra !== summary ? ['**' + core.t(def.locale, 'srvSummary') + ':** ' + core.escapeMultiline(extra)] : [];
  fill(issue, form, shown, page.rev, values, {
    // answers that this version does not ask for: the page was open since before a change
    kept: extraLine.concat(unknownLines, givenAnswers(answers).filter((a) => !a.asked).map(answerLine)),
    text: typed && !typedIn ? core.escapeMultiline(typed) : '',
    // texts are written again, cleaned and escaped like those from the app's own pages
    written: (field) => types[field.key] !== undefined && types[field.key] !== 'string' && types[field.key] !== 'text'
  });
  // without the box of a required summary field (its project field is gone) the ticket still needs a summary
  if (!String(issue.summary || '').trim()) issue.summary = core.cleanText(def.title, core.LIMITS.summary, false);
}

/**
 * YouTrack creates the ticket as it was sent when a rule ends with a script error (verified). For a connected online form that
 * would be a way around every check, so an error refuses the ticket, too, and the person is told that something went wrong.
 */
function guarded(ctx) {
  refusing = false;
  try {
    intake(ctx);
  } catch (e) {
    if (refusing || !stampOf(channelOf(ctx.issue))) throw e;
    console.log('custom-helpdesk-forms: a script error, the request was refused: ' + attempt(() => String(e), ''));
    workflow.check(false, Object.keys(core.MESSAGES).map((loc) => core.t(loc, 'server')).join(' / '));
  }
}

exports.rule = entities.Issue.onChange({
  title: 'Custom Helpdesk Forms: check and fill in tickets from custom forms',
  guard: (ctx) => {
    const issue = ctx.issue;
    if (!issue.becomesReported) return false;
    const channel = channelOf(issue);
    if (!channel) return false;
    if (stampOf(channel)) return true;
    return String(issue.description || '').indexOf('```' + core.FENCE + '\n') >= 0 || hasAnswers(issue);
  },
  action: guarded,
  requirements: {}
});
