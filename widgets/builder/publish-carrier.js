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
 * Choosing an existing online form for a custom form, and what the setup needs from it. After the setup the builder
 * replaces the title and the fields of the online form (online-form.js).
 */
import { h, button, notice, openDialog, uid } from './ui.js';

export const BLOCK_TYPES = {
  email: 'EmailFeedbackBlock',
  summary: 'SummaryFeedbackBlock',
  description: 'DescriptionFeedbackBlock',
  attachments: 'AttachmentsFeedbackBlock'
};

export const BLOCK_LABELS = { email: 'Email', summary: 'Summary', description: 'Description', attachments: 'Attachments' };

/** Kinds of blocks that the online form still needs for the setup ticket. */
export function missingBlocks(carrier) {
  return carrier.blocks.some((b) => b.kind === 'email') ? [] : ['email'];
}

/**
 * Whether pages of the form may send files: the current version, or an older version that is still accepted (pages
 * with older code). While one of them does, the online form must keep its Attachments block, or YouTrack refuses those
 * requests, and a page without CORS cannot tell its customer.
 */
export function takesFiles(form) {
  if (form.def.attachments.enabled) return true;
  return (form.history || []).some((x) => x && x.def && x.def.attachments && x.def.attachments.enabled);
}

function blockName(b) {
  return b.fieldName || b.type.replace(/FeedbackBlock$/, '') || 'unnamed';
}

/**
 * Names of the required fields of an online form other than Email, Summary, Description and Attachments. The setup
 * ticket leaves them empty.
 */
export function requiredOtherBlocks(carrier) {
  return carrier.blocks.filter((b) => b.kind === 'other' && b.required).map(blockName);
}

/** Words for field names in a sentence: { list: 'the field A' or 'the fields A, B', it: 'it' or 'them' }. */
export function fieldWords(names) {
  return names.length === 1
    ? { list: 'the field ' + names[0], it: 'it' }
    : { list: 'the fields ' + names.join(', '), it: 'them' };
}

function optionNotes(carrier, ctx) {
  const notes = [];
  if (ctx.usedBy.has(carrier.uuid)) notes.push(['error', 'Already used by the custom form "' + ctx.usedBy.get(carrier.uuid) + '".']);
  if (carrier.disabled) notes.push(['warning', 'Turned off. Turn it on in Online Forms first, or the setup fails.']);
  if (carrier.useCaptcha) notes.push(['warning', 'CAPTCHA is on. Turn it off during the setup, or the setup ticket is refused.']);
  const required = requiredOtherBlocks(carrier);
  if (required.length) {
    const words = fieldWords(required);
    notes.push(['error', 'Requires ' + words.list + ', which the setup ticket leaves empty, so YouTrack refuses it. ' +
      'Make ' + words.it + ' optional or remove ' + words.it + ' in Online Forms first.']);
  }
  if (ctx.carriers.length === 1) notes.push(['warning', 'This is the project\'s only online form.']);
  return notes;
}

function option(carrier, ctx, name) {
  const id = uid('car');
  const notesId = id + '-notes';
  const taken = ctx.usedBy.has(carrier.uuid);
  const input = h('input', { type: 'radio', name, id, value: carrier.uuid, disabled: taken });
  input.setAttribute('aria-describedby', notesId);
  const fields = carrier.blocks.slice().sort((a, b) => a.ordinal - b.ordinal)
    .filter((b) => b.type !== 'TextFeedbackBlock')
    .map((b) => (b.kind === 'other' ? b.fieldName || 'other' : BLOCK_LABELS[b.kind]));
  return h('div', { class: 'hf-choice' },
    input,
    h('label', { htmlFor: id },
      h('span', { text: carrier.title || 'Untitled online form' }),
      h('span', { class: 'hf-hint', text: (carrier.disabled ? 'Off' : 'On') + ' · Fields: ' + (fields.join(', ') || 'none') }),
      h('span', { id: notesId, class: 'hf-choice-notes' },
        optionNotes(carrier, ctx).map(([kind, text]) => h('span', { class: 'hf-note-' + kind, text })))));
}

/**
 * Lets the admin pick an online form of the project. Resolves to the chosen carrier, or null.
 * ctx: { carriers, usedBy: Map(uuid → form title), form, returnFocus }
 */
export function carrierDialog(ctx) {
  let dlg = null;
  const name = uid('carrier');
  const error = h('p', { class: 'hf-error', hidden: true, attrs: { role: 'alert' } });
  if (!ctx.carriers.length) {
    dlg = openDialog({
      title: 'No online forms yet',
      content: [h('p', { text: 'This project has no online forms. Choose "Publish" instead.' })],
      actions: [button('Close', { variant: 'primary', onClick: () => dlg.close(null) })],
      returnFocus: ctx.returnFocus
    });
    return dlg.done.then(() => null);
  }
  const list = h('fieldset', { class: 'hf-choice-list' },
    h('legend', { class: 'hf-label', text: 'Online forms of this project' }),
    ctx.carriers.map((carrier) => option(carrier, ctx, name)));
  const use = button('Use this online form', {
    variant: 'primary',
    onClick: () => {
      const picked = list.querySelector('input:checked');
      if (!picked) {
        error.textContent = 'Choose an online form first.';
        error.hidden = false;
        return;
      }
      dlg.close(ctx.carriers.find((c) => c.uuid === picked.value) || null);
    }
  });
  dlg = openDialog({
    title: 'Use an existing online form',
    wide: true,
    content: [
      h('p', { text: 'Choose the online form that becomes "' + (ctx.form.def.title || ctx.form.key) + '".' }),
      notice('warning', h('p', { text: 'The builder replaces the title, texts and fields of this online form with those of your custom form. ' +
        'Its link and its embed code stay the same and then show your custom form.' +
        (ctx.form.carrier.bound ? ' The present link of your custom form stops working.' : '') })),
      list,
      error
    ],
    actions: [use, button('Cancel', { onClick: () => dlg.close(null) })],
    returnFocus: ctx.returnFocus
  });
  return dlg.done.then((value) => value || null);
}
