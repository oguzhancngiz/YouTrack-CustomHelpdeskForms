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
 * The page of a custom form on YouTrack. Every custom form has an online form of YouTrack behind it (its carrier), and
 * that online form has a page of its own: the "Direct link" that YouTrack shows under Online Forms. The builder gives
 * that page the title, the texts and the fields of the custom form, so the link opens the custom form itself, and the
 * intake rule checks what is sent there like everything else.
 *
 * YouTrack's page has one box each for the email address, the summary and the description, and one for every custom
 * field that is put there, and it names its boxes itself. There are two ways to show the labels of the form:
 *   - with label fields (Form.labels, label-fields.js): every box belongs to a custom field that is named like the label,
 *     so the page shows the form as it was designed. The rule copies the answers to where the form saves them;
 *   - without them, the labels stand above the boxes as texts (Markdown), and fields that cannot have a box are asked
 *     for in the text above the description box (FormCore.pagePlan).
 */
import { BLOCK_TYPES, takesFiles } from './publish-carrier.js';
import { findTargetField, onSite, siteLanguage } from './model.js';
import { labelPlan, labelBoxes, ownBox, makeLabelFields, boxProblem, inTurn, claimedElsewhere } from './label-fields.js';

export { boxProblem };

const FormCore = window.FormCore;
const TEXT = 'TextFeedbackBlock';
const FIELD = 'CustomFieldFeedbackBlock';
// Blocks that an admin can add in YouTrack: suggested articles and the customer group. They stay.
const KEPT = ['SimilarEntitiesFeedbackBlock', 'CustomerGroupFeedbackBlock'];
const SHOWN_OPTIONS = 40;

// ------------------------------------------------------------------ the texts

const esc = (text) => FormCore.escapeMarkdown(text);
const say = (def, id, params) => FormCore.t(def.locale, id, params);

function optionList(def, options) {
  const more = options.length - SHOWN_OPTIONS;
  return options.slice(0, SHOWN_OPTIONS).join(' / ') + (more > 0 ? ' / ' + say(def, 'pageMoreOptions', { n: more }) : '');
}

/** The label of a field with its help, and `notes` (Markdown) below. */
function labelText(field, notes = []) {
  return ['**' + esc(field.label) + '**' + (field.required ? ' \\*' : '')]
    .concat(field.help ? FormCore.escapeMultiline(field.help) : [], notes).join('  \n');
}

/** What to say about the choices of a field, when its box shows others: more values, or only a line to type in. */
function optionHint(def, field, pf) {
  if (!field.options.length) return '';
  const options = { options: optionList(def, field.options) };
  if (!pf.bundle) return say(def, 'pageWrite', options);
  if (pf.values.every((value) => field.options.indexOf(value) >= 0)) return '';
  return say(def, field.input === 'multiselect' ? 'pageChooseSome' : 'pageChoose', options);
}

/** Asks for the fields without a box, above the description box. */
function restText(def, rest) {
  const items = rest.map((field) => {
    const options = field.input === 'checkbox' ? [say(def, 'yes'), say(def, 'no')] : field.options;
    return '- **' + esc(field.label) + '**' + (field.required ? ' \\*' : '') +
      (options.length ? ' (' + esc(optionList(def, options)) + ')' : '') +
      (field.help ? ': ' + esc(FormCore.cleanText(field.help, FormCore.LIMITS.help, false)) : '');
  });
  return esc(say(def, 'pageAlso')) + '\n\n' + items.join('\n');
}

// Labels that say the same as "Email address", the name that YouTrack gives its box.
const EMAIL_NAMES = {
  en: /^(your )?e ?mail( address)?$/,
  tr: /^(e ?posta|mail)( adresi(niz)?)?$/,
  de: /^(ihre |deine )?e ?mail( adresse)?$/
};

/**
 * How YouTrack's page shows the label of the email field: '' (YouTrack's own name for the box says the same), 'above' (as a
 * text above the box) or 'help' (behind the question mark next to the name). YouTrack writes its name in the language of the
 * profile, or in its own when nobody is signed in, and no form can change that. So a form in another language has its label
 * above the box, where everybody sees it.
 */
export function emailLabelPlace(def, label) {
  const words = label.toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/[^a-zäçğöşü]+/g, ' ').trim();
  const said = Object.keys(EMAIL_NAMES).filter((lang) => EMAIL_NAMES[lang].test(words));
  if (said.indexOf(siteLanguage()) >= 0 || !label.trim()) return '';
  if (def.locale === FormCore.AUTO) return said.length ? '' : 'help';
  return def.locale === siteLanguage() ? 'help' : 'above';
}

// ------------------------------------------------------------------ the page

/**
 * What YouTrack's page should show for `form`. `info`: the online form as it is now; `fields`: the project's fields;
 * `labels`: the label fields to use (labelBoxes).
 * Returns { title, confirmationText, blocks, page, rest }: blocks { type, text?, description?, field?, id? } in order,
 * the record that the intake rule needs (Page in form-core.js), and the fields without a box.
 */
export function pageContent(form, info, fields, labels = new Map()) {
  const def = onSite(form.def);
  const plan = FormCore.pagePlan(def, (field) => !boxProblem(form, field, fields), (field) => labels.has(field.key));
  const rest = plan.rest.map((key) => FormCore.fieldByKey(def, key));
  const blocks = [];
  const text = (value) => { if (value) blocks.push({ type: TEXT, text: value }); };

  const customField = (field) => {
    const pf = findTargetField(fields, field.target);
    const hint = optionHint(def, field, pf);
    if (form.labels && ownBox(field, fields)) {
      blocks.push({ type: FIELD, field: pf, description: field.help });
      return;
    }
    if (pf.condition) {
      // The box comes and goes with the value of another field, but a text would stay: use the hint next to its name.
      const own = field.label === pf.title ? '' : field.label;
      blocks.push({ type: FIELD, field: pf, description: [own, field.help, hint].filter(Boolean).join('\n') });
      return;
    }
    const sameName = field.label === pf.title && (pf.marked || !field.required);
    if (!sameName || field.help || hint) text(labelText(field, hint ? [esc(hint)] : []));
    blocks.push({ type: FIELD, field: pf });
  };

  text(def.intro && FormCore.escapeMultiline(def.intro));
  let asked = !rest.length;
  def.fields.forEach((field) => {
    if (plan.boxes.indexOf(field.key) < 0) return;
    const kind = field.target.kind;
    if (labels.has(field.key)) {
      blocks.push({ type: FIELD, field: labels.get(field.key), description: field.help });
      return;
    }
    if (kind === 'email' && form.labels) {
      const place = emailLabelPlace(form.def, field.label);
      // YouTrack hides its email box from people who are signed in, but not this text: it says why nothing is under it
      if (place === 'above') text(esc(field.label) + '  \n_' + esc(say(def, 'pageSignedIn')) + '_');
      blocks.push({ type: BLOCK_TYPES.email, description: [place === 'help' && field.label, field.help].filter(Boolean).join('\n') });
      return;
    }
    if (kind === 'field') {
      customField(field);
      return;
    }
    if (kind === 'description') {
      text(labelText(field) + (asked ? '' : '\n\n' + restText(def, rest)));
      asked = true;
    } else {
      text(labelText(field, kind === 'email' ? ['_' + esc(say(def, 'pageSignedIn')) + '_']
        : field.options.length ? [esc(optionHint(def, field, {}))] : []));
    }
    blocks.push({ type: BLOCK_TYPES[kind] });
  });
  if (!asked) {
    text('**' + esc(say(def, 'pageMore')) + '**' + (rest.some((f) => f.required) ? ' \\*' : '') + '\n\n' + restText(def, rest));
    blocks.push({ type: BLOCK_TYPES.description });
  }
  if (takesFiles(form)) {
    if (def.attachments.enabled && def.attachments.label) text('**' + esc(def.attachments.label) + '**');
    blocks.push({ type: BLOCK_TYPES.attachments });
  }
  info.blocks.filter((b) => KEPT.indexOf(b.type) >= 0).forEach((b) => blocks.push({ type: b.type, kept: true }));

  const named = {};
  const own = {}; // the custom fields behind the other boxes: the rule reads the answers there, also when "Saved to" changed
  plan.boxes.forEach((key) => {
    const { target } = FormCore.fieldByKey(def, key);
    if (labels.has(key)) named[key] = { id: labels.get(key).id, name: labels.get(key).name };
    else if (target.kind === 'field') own[key] = findTargetField(fields, target).name;
  });
  const page = { rev: form.rev, boxes: plan.boxes, more: rest.length > 0, fields: named, own };
  if (form.def.locale === FormCore.AUTO) page.lang = def.locale;
  return {
    title: def.title,
    confirmationText: def.successMessage || say(def, 'success'),
    blocks,
    page,
    rest
  };
}

const fieldId = (block) => (block.field ? block.field.id : '');

function inOrder(info) {
  return info.blocks.slice().sort((a, b) => a.ordinal - b.ordinal);
}

/** Whether the online form has these blocks; `texts`: with the same texts, too. */
function sameBlocks(info, content, texts) {
  const have = inOrder(info);
  return have.length === content.blocks.length && content.blocks.every((want, i) => want.type === have[i].type &&
    fieldId(want) === have[i].fieldId &&
    (!texts || want.kept || ((want.text || '') === have[i].text && (want.description || '') === have[i].description)));
}

function sameContent(info, content) {
  return info.title === content.title && info.confirmationText === content.confirmationText && sameBlocks(info, content, true);
}

/** The blocks for YouTrack. Blocks that stay keep their id; an id that YouTrack does not know is dropped silently. */
function blockList(info, content) {
  const free = inOrder(info);
  return content.blocks.map((want, ordinal) => {
    if (want.type === TEXT) return { $type: TEXT, ordinal, text: want.text };
    const at = free.findIndex((b) => b.type === want.type && b.fieldId === fieldId(want));
    const old = at < 0 ? null : free.splice(at, 1)[0];
    const block = { $type: want.type, ordinal };
    if (old) block.id = old.id;
    else if (want.field) block.projectField = { id: want.field.id, $type: want.field.entity };
    if (!want.kept) block.description = want.description || null;
    return block;
  });
}

/** Page without the stamps of its label fields, which only the backend sets. */
function pageRecord(page) {
  if (!page) return '';
  const fields = Object.keys(page.fields).sort().map((key) => [key, page.fields[key].id, page.fields[key].name]);
  return JSON.stringify([page.rev, page.boxes, page.more, page.lang || '', fields, Object.keys(page.own).sort().map((key) => [key, page.own[key]])]);
}

/**
 * Compares the direct link with the form: { current, content, plan }. `current` is also true when nothing can be said (no
 * carrier, no field list); `plan`: what the label fields need (labelPlan), or null when the form does not use them.
 */
export function comparePage(store, form, info, fields) {
  if (!form.carrier.bound || !info || !fields) return { current: true, content: null, plan: null };
  const plan = form.labels ? labelPlan(store, form, fields) : null;
  const content = pageContent(form, info, fields, plan ? labelBoxes(plan) : new Map());
  const current = sameContent(info, content) && pageRecord(form.carrier.page) === pageRecord(content.page) &&
    !(plan && plan.some((item) => item.create || item.change));
  return { current, content, plan };
}

const ADDED = { [BLOCK_TYPES.summary]: 'Summary', [BLOCK_TYPES.description]: 'Description' };

/**
 * The names of the boxes that YouTrack's own editor has put on the direct link. It saves as soon as somebody opens it with
 * "Edit form", without a click on anything, and adds the boxes "Summary" and "Description" to a form that does without them
 * (verified). `content`: what the page should show. Empty when the page is another one for a reason of its own: then the
 * link is simply not up to date.
 */
export function addedBoxes(form, info, content) {
  if (!content || pageRecord(form.carrier.page) !== pageRecord(content.page)) return [];
  const wanted = content.blocks.map((block) => block.type);
  return inOrder(info).filter((block) => ADDED[block.type] && wanted.indexOf(block.type) < 0).map((block) => ADDED[block.type]).sort().reverse();
}

/** What addedBoxes means for the people who open the link. */
export function addedText(names) {
  const boxes = names.map((name) => '"' + name + '"').join(' and ');
  return 'The direct link also shows ' + (names.length > 1 ? 'the boxes ' : 'the box ') + boxes + '. YouTrack adds ' + (names.length > 1 ? 'them' : 'it') +
    ' when somebody opens "Edit form" in Online Forms. Change this form only here.';
}

/** The progress of makeLabelFields as a text. */
export function stepText(step) {
  return step.title ? 'Changing the field "' + step.title + '"…' : 'Adding fields to the project (' + (step.done + 1) + ' of ' + step.of + ')…';
}

/**
 * What is wrong with the direct link of a connected form: 'gone' (its online form was deleted in YouTrack), 'off' (it is
 * turned off there), 'boxes' (YouTrack's editor added boxes, see addedBoxes), 'old' (it does not show the present version), or
 * ''. `info`: the online form as it is now, or null.
 */
export function linkTrouble(store, form, info, fields) {
  if (!info) return 'gone';
  if (info.disabled) return 'off';
  const { current, content } = comparePage(store, form, info, fields);
  return current ? '' : addedBoxes(form, info, content).length ? 'boxes' : 'old';
}

/**
 * Brings YouTrack's page of a custom form up to date, with its label fields. Does nothing when it already is, or when
 * the form was never connected. Returns true when it changed something. YouTrack may ask the admin to approve the
 * requests. `onStep(text)` reports the progress.
 */
export function updateEntry(app, key, options = {}) {
  if (options.onStep) options.onStep('Updating the direct link…'); // it may have to wait for another update
  return inTurn(() => bringUpToDate(app, key, options));
}

// Thrown when the form, or a label field of its page, changed while a request waited for the admin's answer.
const outdated = {};

async function bringUpToDate(app, key, options) {
  for (let round = 1; ; round++) {
    try {
      return (await showPresent(app, key, options)) || round > 1;
    } catch (e) {
      if (e !== outdated) throw e;
      if (round === 3) throw new Error('The form was changed several times in the meantime. Try again.');
    }
  }
}

async function showPresent(app, key, { onStep = () => {} } = {}) {
  // another admin may have saved a newer version: the page must never go back to the one that this tab knows
  await app.api.loadStore();
  if (!app.api.stored(key).carrier.bound) return false;
  const online = async () => {
    const info = (await app.api.carriers()).find((c) => c.uuid === app.store.forms[key].carrier.uuid);
    if (!info) throw new Error('The online form of this form is no longer in the project. Open Share and create a new direct link.');
    return info;
  };
  await online(); // before anything is added to the project
  let made = 0;
  let form = null;
  let fields = [];
  let plan = [];
  for (let tries = 1; ; tries++) {
    if (app.store.forms[key].labels) made += await makeLabelFields(app, key, { onStep: (step) => onStep(stepText(step)) });
    // YouTrack may have waited for the admin's answer for minutes: only the newest version says what the fields should look like
    if (made) await app.api.loadStore();
    form = app.api.stored(key);
    onStep('Updating the direct link…');
    fields = await app.api.projectFields();
    plan = form.labels ? labelPlan(app.store, form, fields) : [];
    // the form may have been saved again meanwhile; never show a page that has a description box instead of a label field
    if (!plan.some((item) => item.create || item.change)) break;
    if (tries === 3) throw new Error('Not all fields for the labels are ready. Try again.');
  }
  const info = await online();
  const content = pageContent(form, info, fields, labelBoxes(plan));
  const current = sameContent(info, content);
  const recorded = pageRecord(form.carrier.page) === pageRecord(content.page);
  const isSame = (now) => now.rev === form.rev && now.labels === form.labels && now.carrier.uuid === form.carrier.uuid &&
    pageRecord(now.carrier.page) === pageRecord(form.carrier.page);
  /** `shown`: YouTrack has this page already, so the rule must know it, whatever was saved meanwhile. */
  const record = ({ next = false, shown = false }) => app.api.write('carrier/page', () => {
    const claimed = claimedElsewhere(app.store, form);
    const taken = Object.values(content.page.fields).some((field) => claimed.has(field.id));
    if (!shown && (taken || !isSame(app.api.stored(key)))) throw outdated;
    return Object.assign({ key, uuid: form.carrier.uuid, page: content.page }, next && { next });
  });
  if (!current) {
    // The rule has to know the new page before customers see it: the answer of the next request may get lost.
    if (!recorded && pageRecord(form.carrier.other) !== pageRecord(content.page)) await record({ next: true });
    const answer = await app.api.updateCarrier(info.id, {
      title: content.title, confirmationText: content.confirmationText, blocks: blockList(info, content)
    });
    // While that waited for the admin's answer, another admin may have put a newer version online, and now it is the older one again.
    await app.api.loadStore();
    const now = app.api.stored(key);
    if (!isSame(now)) {
      // Until the next round is through, customers see this page. The backend refuses a version that it no longer keeps.
      if (now.carrier.uuid === form.carrier.uuid) await record({ shown: true }).catch(() => {});
      throw outdated;
    }
    if (answer.blocks && !sameBlocks(answer, content, false)) {
      throw new Error('YouTrack did not take over every field of the form. Try again.');
    }
  }
  if (!recorded) await record({ shown: !current });
  return !current || !recorded || made > 0;
}
