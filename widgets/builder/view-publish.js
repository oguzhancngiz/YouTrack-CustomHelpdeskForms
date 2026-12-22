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
 * Publish and share for one saved form. The page is about one thing, the direct link: YouTrack's own page of the online
 * form behind the custom form ("carrier" in the code). One button makes it. Whatever keeps the link from working is said
 * next to the link, with the button that repairs it. Once there is a link, optional parts can be opened: the form on the
 * admin's own website, spam protection, and advanced settings.
 */
import {
  h, button, notice, errorNotice, textField, holdQuestions, setMessages, confirmDialog, openDialog, announce, withBusy, viewHeading,
  keepFocus, keepInView, errorText, copyText, downloadText, formatDate, loader, sleep, put
} from './ui.js';
import { sendSetupTicket } from './api.js';
import {
  carrierDialog, missingBlocks, takesFiles, requiredOtherBlocks, fieldWords, BLOCK_TYPES
} from './publish-carrier.js';
import { readPageUrl, linkButtons, directLink } from './form-link.js';
import { formStatus, onSite } from './model.js';
import { keepFormField } from './form-field.js';
import { updateEntry, comparePage, stepText, boxProblem, addedBoxes, addedText } from './online-form.js';
import { makeLabelFields, inTurn, onlyHere, updatesRunning, dateBoxes, numberBoxes } from './label-fields.js';
import {
  labelFacts, labelChoice, confirmOnlyLabels, confirmBothNames, approvalText, stoppedNotice, nameList, dateWarning, numberWarning
} from './label-dialog.js';

const FormCore = window.FormCore;
const LIMITS = FormCore.LIMITS;
const POLL_MS = 1500;
const POLL_LIMIT_MS = 30000;
// Where a YouTrack administrator adds the keys (YouTrack documentation, "reCAPTCHA Settings").
const CAPTCHA_KEYS = 'Administration > Access Management > Auth Modules > Common Settings > CAPTCHA';
const DEFAULT_PORT_RE = /:(443|80)$/;

/** An address that people outside the network cannot open: a name without a dot, a local domain, a private IP address. */
function isInternal(base) {
  let host = '';
  try {
    host = new URL(base).hostname;
  } catch (e) {
    return false;
  }
  return host.indexOf('.') < 0 || /\.(local|localdomain|lan|internal|intranet|corp|home|test)$/i.test(host) ||
    /^(10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(host);
}

/**
 * The website that an entry of an online form allows, or '' when it allows none: people can type anything in Online Forms.
 * YouTrack takes "www.example.com", also with http(s):// and then with a path. It compares letter by letter, so capitals, a
 * slash without the protocol, the ports 443 and 80 and wildcards match no website (measured 2026-12-22).
 */
function allowedDomain(entry) {
  const text = String(entry).trim();
  const host = /^https?:\/\//.test(text) ? text.replace(/^https?:\/\//, '').split('/')[0] : text;
  return FormCore.cleanDomain(host) === host && !DEFAULT_PORT_RE.test(host) ? host : '';
}
const bare = (origin) => allowedDomain(origin) || String(origin).trim();
const hasDomain = (list, domain) => list.some((o) => bare(o) === bare(domain));
const withDomains = (list, more) => list.concat(more.filter((o) => !hasDomain(list, o)));

function notFoundView(app) {
  const el = h('section', { class: 'hf-view' },
    viewHeading('Form not found'),
    errorNotice('This form no longer exists. Someone may have deleted it.'),
    button('Back to all forms', { onClick: () => app.go('list') }));
  return { el, destroy() {}, canLeave: async () => true };
}

export function mountPublish(app, params) {
  const key = params.key;
  if (!app.store.forms[key]) return notFoundView(app);

  const form = () => app.store.forms[key];
  // for changes: another admin may have deleted the form
  const stored = () => app.api.stored(key);
  /** Whether another form uses this online form by now. */
  function isTaken(made) {
    return !!made && Object.keys(app.store.forms).some((k) => k !== key && app.store.forms[k].carrier.uuid === made.uuid);
  }
  const pub = {
    carriers: null,
    carriersError: null,
    captcha: null,
    captchaError: null,
    // whether the direct link shows the current version (null: not known yet)
    entryCurrent: null,
    added: [], // the boxes that YouTrack's own editor put on the page (addedBoxes)
    // why the last update of the page failed
    updateError: '',
    // the fields that YouTrack's page cannot show in a box of their own
    rest: [],
    // whether the page shows only the labels of the form; before there is a link, a choice for its setup
    labels: form().carrier.uuid || app.cache.created[key] || app.cache.creating[key] ? form().labels : true,
    // a run that added only some of the project fields for the labels: { error, again } (again: goes on with the setup)
    stopped: null,
    // the setup: idle | running | error | timeout | done; `text` is the step it is at
    setup: { phase: 'idle', text: '', error: null },
    // Online form created in this visit that is not connected yet, so "Try again" does not make a second one.
    created: isTaken(app.cache.created[key]) ? null : app.cache.created[key] || null,
    // the link that the admin sees now: a setup must not replace another one (runSetup)
    seen: { uuid: form().carrier.uuid, bound: form().carrier.bound },
    // the connected online form that another one replaces
    former: app.cache.former[key] || null,
    busy: false,
    settingUp: false,
    picking: false,
    email: '',
    // what is typed in the boxes, so that drawing a part again does not lose it
    typed: { domain: '', pageUrl: form().pageUrl },
    notes: {},
    open: new Set(params.open ? [params.open] : []),
    embedError: null,
    abort: new AbortController(),
    destroyed: false
  };

  const heading = viewHeading('');
  const badge = h('span');
  const tools = h('div', { class: 'hf-row hf-toolbar' });
  const top = h('div');
  const area = h('div');
  const el = h('section', { class: 'hf-view' },
    h('div', { class: 'hf-header' },
      h('div', { class: 'hf-header-text' },
        button('All forms', { variant: 'text', className: 'hf-back', onClick: () => app.go('list') }),
        h('div', { class: 'hf-title-row' }, heading, badge)),
      tools),
    top,
    area);

  // ---------------------------------------------------------------- what is known

  function carrierInfo() {
    const c = form() && form().carrier;
    if (!c || !c.uuid || !pub.carriers) return null;
    return pub.carriers.find((x) => x.uuid === c.uuid) || null;
  }

  /** The online form behind the link was deleted in YouTrack. */
  const isGone = () => form().carrier.bound && !!pub.carriers && !carrierInfo();

  function captchaOn() {
    const info = carrierInfo();
    return pub.captcha ? pub.captcha.useCaptcha : !!(info && info.useCaptcha);
  }

  function siteKey() {
    return pub.captcha && pub.captcha.useCaptcha ? pub.captcha.publicKey : '';
  }

  /** Domains of the form (for example from a backup) that the online form does not allow yet. */
  function waitingDomains() {
    const info = carrierInfo();
    return info ? form().origins.filter((o) => !hasDomain(info.allowedOrigins, o)) : [];
  }

  /**
   * What keeps the direct link from working as the admin expects: [{ text, action?, stops }]. `stops`: nobody can send
   * the form. `action`: [id, label, onClick(button)].
   */
  function problems() {
    const f = form();
    const info = carrierInfo();
    if (isGone()) return [{ stops: true }];
    const list = [];
    if (info && info.disabled) {
      list.push({ stops: true, text: 'The online form is turned off in YouTrack, so this link does not work.',
        action: ['hf-carrier-enable', 'Turn the online form on', (b) => patchCarrier(b, { disabled: false }, 'The online form is on.', 'link')] });
    }
    if (captchaOn() && pub.captcha && !siteKey()) {
      list.push({ stops: true, text: 'Nobody can send this form: CAPTCHA is on, but YouTrack has no reCAPTCHA keys.',
        action: ['hf-captcha-off', 'Turn off CAPTCHA', (b) => patchCarrier(b, { useCaptcha: false }, 'CAPTCHA is off.', 'link')] });
    }
    if (f.status === 'paused') {
      list.push({ text: 'This form is paused. People can still open the link, but YouTrack refuses what they send.' });
    }
    if ((pub.entryCurrent === false || !f.carrier.page) && !pub.stopped) {
      list.push({ stops: !f.carrier.page, text: (f.carrier.page
        ? pub.added.length ? addedText(pub.added) : 'This link still shows an earlier version of the form.'
        : 'This link does not work yet: its page does not have your fields.') + (pub.updateError ? ' ' + pub.updateError : ''),
      action: ['hf-entry-update', !pub.added.length ? 'Update direct link' : pub.added.length > 1 ? 'Remove them' : 'Remove it', () => updateLink()] });
    }
    return list;
  }

  // ---------------------------------------------------------------- rendering

  /** Shows an error in a part. After a conflict the store was loaded again, so everything is drawn again. */
  function partError(part, error) {
    // the notice has role=alert, so screen readers read it when it appears; announcing it too would read it twice
    pub.notes[part] = errorNotice(error);
    if (!form() || part === 'top' || (error && error.conflict)) renderAll();
    else renderPart(part);
  }

  /**
   * Runs a re-render that may replace the focused element. keepFocus gives focus to the new element with the same id.
   * When there is none, focus goes to `fallbackId` or to the heading of the part that had it, so keyboard users do not
   * start again at the top of the frame. Focus is not moved while the admin works outside this frame.
   */
  function redraw(update, fallbackId) {
    const active = document.activeElement;
    const part = active && active !== document.body && el.contains(active) ? active.closest('.hf-card, .hf-part') : null;
    keepFocus(update);
    const now = document.activeElement;
    if (!part || (now && now !== document.body && now.isConnected) || !document.hasFocus()) return;
    for (const id of [fallbackId, part.id + '-title', 'hf-part-link-title']) {
      const target = id ? document.getElementById(id) : null;
      if (!target) continue;
      target.focus();
      if (document.activeElement === target) return;
    }
  }

  function renderAll(fallbackId) {
    if (pub.destroyed) return;
    const f = form();
    if (!f) {
      put(top);
      put(area, errorNotice('This form was deleted in the meantime.'));
      return;
    }
    redraw(() => {
      renderHeader();
      put(area, linkPart(), f.carrier.bound && !isGone() ? optionalParts() : pub.notes.captcha || null);
    }, fallbackId);
  }

  function renderPart(name, fallbackId) {
    if (pub.destroyed || !form()) return;
    const old = document.getElementById('hf-part-' + name);
    if (old) redraw(() => old.replaceWith(PARTS[name]()), fallbackId);
  }

  function renderHeader() {
    const f = form();
    const paused = f.status === 'paused';
    const broken = f.carrier.bound && problems().some((p) => p.stops);
    const [kind, text] = broken && !paused ? ['error', 'Not working'] : formStatus(f);
    // the word on the button that opened the page: "Save and publish…" for a draft, "Share" for a published form
    heading.textContent = (f.carrier.bound ? 'Share: ' : 'Publish: ') + (f.def.title || f.key);
    badge.className = 'hf-badge hf-badge-' + kind;
    badge.textContent = text;
    put(tools,
      button('Edit form', { id: 'hf-edit-form', onClick: () => app.go('editor', { key }) }),
      f.carrier.bound
        ? button(paused ? 'Resume form' : 'Pause form', {
          id: 'hf-status-toggle', variant: paused ? 'primary' : 'default', onClick: (e, b) => setStatus(b, paused ? 'live' : 'paused')
        })
        : null);
    put(top, pub.notes.top);
  }

  // ---------------------------------------------------------------- the direct link

  function linkPart() {
    const { phase, text, error } = pub.setup;
    const f = form();
    if (phase !== 'running') pub.seen = { uuid: f.carrier.uuid, bound: f.carrier.bound };
    const body = [];
    if (phase === 'running') body.push(progressLine(text));
    else {
      if (phase === 'error') {
        body.push(errorNotice(error && error.declined
          ? 'You declined a request, so the setup stopped here. You can go on at any time.'
          : text.replace(/…$/, '') + ' failed. ' + errorText(error)));
      }
      if (phase === 'timeout') body.push(timeoutNotice());
      if (pub.carriersError) body.push(errorNotice(pub.carriersError, () => loadCarriers(), 'Load again'));
      body.push(stoppedHalfway(f), ...(f.carrier.bound && !isGone() ? readyLink(f) : noLink(f.carrier)));
    }
    return h('section', { class: 'hf-card', id: 'hf-part-link', attrs: { 'aria-labelledby': 'hf-part-link-title' } },
      h('h2', { id: 'hf-part-link-title', tabIndex: -1, text: 'Direct link' }),
      pub.notes.link,
      body);
  }

  function noLink(c) {
    const info = carrierInfo();
    if (c.uuid && !pub.carriers && !pub.carriersError) return [loader()];
    const again = createdCarrier(c) || info;
    const nodes = [];
    if (c.bound && !again) {
      nodes.push(notice('warning', h('p', { text: 'The online form "' + c.title + '" was deleted in YouTrack, so the link of this form no longer works. ' +
        'Create a new link and share that one.' })));
    } else if (pub.stopped) {
      return nodes; // the two ways on are in stoppedHalfway
    } else if (!again) {
      nodes.push(h('p', { text: 'Publish the form to get its link. Anyone who has the link can fill in the form, without a YouTrack account. ' +
        'After that, you can also put the form on your own website.' }));
    } else if (pub.setup.phase === 'idle') {
      nodes.push(h('p', { text: 'There is no link yet: the setup of the online form "' + again.title + '" is not finished. If you start again with a new one, ' +
        (pub.created && pub.created.uuid === again.uuid ? 'the app turns this one off.' : 'turn this one off in Online Forms.') }));
    }
    if (pub.stopped) return nodes; // the two ways on are in stoppedHalfway
    let requests = 2; // the online form itself
    if (!again) {
      const facts = labelFacts(app, form());
      if (pub.labels && facts) requests += facts.requests;
      nodes.push(labelChoice({
        form: form(), facts, fields: app.cache.fields, only: pub.labels, onChange: (only) => { pub.labels = only; renderPart('link'); }
      }));
    }
    nodes.push(h('div', { class: 'hf-row' },
      again ? button('Try again', { id: 'hf-carrier-retry', variant: 'primary', onClick: () => runSetup(async () => again, again.uuid) }) : null,
      button(again ? 'Start again with a new online form' : c.bound ? 'Create a new direct link' : 'Publish', {
        id: 'hf-carrier-create', variant: again ? 'default' : 'primary', onClick: () => runSetup(createCarrier)
      }),
      button('Use the link of an existing online form', { id: 'hf-carrier-existing', variant: 'text', onClick: (e, b) => chooseExisting(b) })));
    nodes.push(h('p', { class: 'hf-hint', text: approvalText(requests) }));
    return nodes;
  }

  function readyLink(f) {
    const list = problems();
    const nodes = [];
    if (pub.setup.phase === 'done' && !list.length) {
      nodes.push(notice('success', h('p', { text: 'The link is ready. Send it to your customers, or link to it from your website.' })));
    }
    // one primary button: the first repair, or else "Copy link"
    list.forEach((problem, i) => {
      const [id, label, repair] = problem.action || [];
      nodes.push(notice('warning', h('p', { text: problem.text }),
        id ? h('p', null, button(label, { id, small: true, variant: i ? 'default' : 'primary', onClick: (e, b) => repair(b) })) : null));
    });
    nodes.push(
      linkLine('hf-link', directLink(f, app.base), 'hf-part-link-title', !list.length),
      h('p', { class: 'hf-hint', id: 'hf-link-hint', text: 'Anyone who has this link can fill in the form, without a YouTrack account. ' +
        'The link stays the same when you change the form.' }),
      isInternal(app.base) ? h('p', { class: 'hf-hint', text: 'It starts with ' + app.base + ', the address at which you opened YouTrack. ' +
        'If your customers cannot open this address, open YouTrack at its public address and copy the link there.' }) : null,
      pub.entryCurrent === false ? null : labelsLine(f),
      aboutPage(f),
      f.carrier.setupIssue ? setupTicketLine(f.carrier.setupIssue) : null);
    return nodes;
  }

  /** A link in a box, with "Copy link" and "Open form". `labelId`: the heading that names it; `id`-hint explains it. */
  function linkLine(id, url, labelId, primary) {
    const field = h('input', {
      id: id + '-url', type: 'text', class: 'hf-input', value: url, readOnly: true, spellcheck: false,
      attrs: { 'aria-labelledby': labelId, 'aria-describedby': id + '-hint' }
    });
    field.addEventListener('focus', () => field.select());
    const blocked = h('p', { class: 'hf-small', hidden: true, attrs: { role: 'alert' } });
    return [
      h('div', { class: 'hf-link-line' }, field, linkButtons({
        url, field, idPrefix: id + '-', describedBy: labelId, primary, small: false,
        onBlocked: (text) => {
          blocked.textContent = text;
          blocked.hidden = false;
        }
      })),
      blocked];
  }

  /** What the names on the page are, and the way to change that. */
  function labelsLine(f) {
    const n = f.labels ? 0 : pub.rest.length;
    return h('div', { class: 'hf-row' },
      h('span', { text: f.labels
        ? 'It shows only your labels.'
        : 'It shows your labels, and under them YouTrack\'s own names, such as "Summary".' + (n
          ? ' ' + nameList(pub.rest.map((field) => field.label), 4) + (n === 1 ? ' has no box of its' : ' have no box of their') + ' own there: people write ' +
            (n === 1 ? 'this answer' : 'these answers') + ' into the description box, and the app does not check ' + (n === 1 ? 'it.' : 'them.') + noBoxReasons(f) : '') +
          (app.cache.fields ? dateWarning(dateBoxes(f, app.cache.fields)) + numberWarning(numberBoxes(f, app.cache.fields)) : '') }),
      // what it adds to the project can only be said when the fields of the project are known
      f.labels || app.cache.fields ? button(f.labels ? 'Change' : 'Show only my labels', {
        id: 'hf-look-change', small: true, variant: f.labels ? 'text' : 'default', onClick: () => changeLabels(!f.labels)
      }) : null);
  }

  /** Why project fields have no box on the page, as far as the admin can change it. */
  function noBoxReasons(f) {
    return pub.rest.filter((field) => field.target && field.target.kind === 'field').map((field) => {
      const problem = boxProblem(f, field, app.cache.fields);
      if (problem === 'private') return ' The project field "' + field.target.name + '" is private.';
      if (problem === 'condition') return ' The project shows "' + field.target.name + '" only for some values of another field, and this link has no box for that one.';
      if (problem !== 'required') return '';
      return ' The project wants a value for "' + field.target.name + '", but ' + (field.required
        ? 'an earlier version of this form does not ask for it: accept only the latest version (Advanced).' : '"' + field.label + '" is not required in this form.');
    }).join('');
  }

  /** What an admin asks after opening the link. */
  function aboutPage(f) {
    const info = carrierInfo();
    const similar = f.labels && info && info.blocks.some((b) => b.type === 'SimilarEntitiesFeedbackBlock');
    const details = h('details', { class: 'hf-details hf-about', open: pub.open.has('about') },
      h('summary', { id: 'hf-about-toggle', text: 'Why does this page look different from the preview?' }),
      h('ul', { class: 'hf-points' }, [
        'YouTrack draws this page. The app fills in your title, texts and fields, but it cannot change the look. Radio buttons and single checkboxes are lists there, and help texts open with a question mark.',
        f.labels && f.def.fields.some((field) => field.input === 'date')
          ? 'People type dates there (' + FormCore.t(onSite(f.def).locale, 'dateFormat') + '), and the app checks them: YouTrack\'s own date box can save the day before or after the chosen one.' : '',
        similar ? '"Similar Tickets and Articles" finds nothing on this page: it needs YouTrack\'s own Summary box.' : '',
        !f.def.attachments.enabled && takesFiles(f)
          ? 'The page still has a box for attachments, because an earlier version of this form takes files. It goes away when you accept only the latest version (Advanced).' : ''
      ].filter(Boolean).map((text) => h('li', { text }))));
    remember(details, 'about');
    return details;
  }

  // ------------------------------------------------ only the labels of the form

  const labelsOn = () => (form().carrier.bound && !isGone() ? form().labels : pub.labels);

  /** What is said, and what can be done, when not all project fields for the labels could be added. */
  function stoppedHalfway(f) {
    const facts = pub.stopped ? labelFacts(app, f) : null;
    if (!facts || !facts.add.length) return null;
    const { error, again } = pub.stopped;
    return stoppedNotice({
      facts, error, live: f.carrier.bound && !isGone() && !!f.carrier.page,
      onMore: () => (again ? runSetup(again) : changeLabels(true, true)),
      onNames: () => {
        if (!again) {
          changeLabels(false, true);
          return;
        }
        pub.labels = false;
        runSetup(again);
      }
    });
  }

  /** Changes what the page of a published form shows. `sure`: the admin was asked already. */
  async function changeLabels(on, sure = false) {
    const f = form();
    const back = () => document.getElementById('hf-look-change');
    if (!sure) {
      const facts = labelFacts(app, f);
      const mine = onlyHere(app.store, key);
      const shared = !!f.carrier.page && Object.keys(f.carrier.page.fields).some((k) => mine.indexOf(f.carrier.page.fields[k].name) < 0);
      const ok = !on ? await confirmBothNames(mine, shared, back) : !facts.add.length || await confirmOnlyLabels(facts, back);
      if (!ok) return;
    }
    if (await act(null, 'link', () => app.api.write('form/labels', () => ({ key: stored().key, labels: on })))) await updateLink();
  }

  function setupTicketLine(issueId) {
    return h('p', { class: 'hf-hint hf-setup-ticket' }, 'The setup created the ticket ' + issueId + '. It is not a request, so you can delete it. ',
      button('Delete ' + issueId, { id: 'hf-setup-delete', small: true, variant: 'text', onClick: (e, b) => deleteSetupTicket(b, issueId) }));
  }

  function progressLine(text) {
    return h('div', { class: 'hf-progress' },
      h('span', { class: 'hf-spinner', attrs: { 'aria-hidden': 'true' } }),
      h('div', null,
        h('p', { class: 'hf-progress-text', text }),
        h('p', { class: 'hf-hint', text: 'This can take up to a minute. Keep this page open.' })));
  }

  /** YouTrack did not answer. The builder knows the online form, so it says only what really applies. */
  function timeoutNotice() {
    const info = carrierInfo();
    const reasons = [];
    if (info && info.disabled) reasons.push('The online form is turned off. Turn it on in Online Forms.');
    const required = info ? requiredOtherBlocks(info) : [];
    if (required.length) {
      const words = fieldWords(required);
      reasons.push('The online form requires ' + words.list + '. Make ' + words.it + ' optional or remove ' + words.it + ' in Online Forms.');
    }
    return notice('warning',
      h('p', { text: 'YouTrack did not confirm the setup within 30 seconds, so there is no link yet.' }),
      reasons.length
        ? h('ul', null, reasons.map((text) => h('li', { text })))
        : h('p', { text: 'Check in the project settings under Apps that Custom Helpdesk Forms is on, then try again.' }),
      h('p', { class: 'hf-hint', text: 'Each try may leave a ticket "Custom Helpdesk Forms setup" in the project. You can delete it.' }));
  }

  // ---------------------------------------------------------------- the setup

  function progress(text) {
    pub.setup = { phase: 'running', text, error: null };
    renderPart('link');
    if (!pub.destroyed) announce(text);
  }

  function endSetup(phase, error = null) {
    pub.setup = { phase, text: pub.setup.text, error };
  }

  /**
   * The online form that the builder created in this visit and could not connect yet, or null.
   */
  function createdCarrier(c) {
    const made = pub.created;
    if (!made || made.uuid === c.uuid || isTaken(made)) return null;
    return pub.carriers ? pub.carriers.find((x) => x.uuid === made.uuid && !x.disabled) || null : made;
  }

  // Thrown when the form was published, or given another link, in another window: the setup would turn that link off without a question.
  const replaced = {};
  function hasOtherLink(target) {
    const now = stored().carrier;
    return now.bound && (!pub.seen.bound || now.uuid !== pub.seen.uuid) && now.uuid !== target;
  }

  /** Ends a setup for a form that has a link by now. The online form that this setup made is of no use. */
  async function keepOtherLink() {
    const unused = [pub.created, pub.turnedOn].filter(Boolean); // made, or turned on, for this setup
    pub.created = null;
    pub.former = null;
    delete app.cache.created[key];
    delete app.cache.former[key];
    await loadCarriers(true);
    for (const made of unused) if (made.uuid !== stored().carrier.uuid) await turnOff(made, false);
    const failed = pub.notes.link; // turnOff could not turn it off
    endSetup('idle');
    pub.notes.link = h('div', null, notice('warning', h('p', { attrs: { role: 'alert' }, text: 'This form got its link in another window, or by another admin, in the meantime. That link was not changed.' })), failed);
    renderAll();
    loadCaptcha();
  }

  /** Runs a setup: asks for the reporter email, gets the online form from `getCarrier`, then connects it. */
  async function runSetup(getCarrier, target = '') {
    if (pub.busy) return;
    pub.busy = true;
    pub.settingUp = true;
    pub.stopped = null;
    pub.turnedOn = null;
    let release = () => {};
    try {
      pub.notes = {};
      progress('Preparing the setup…');
      // the steps and the result are in this part, wherever the button was
      document.getElementById('hf-part-link-title')?.focus({ preventScroll: true });
      const email = await adminEmail();
      if (pub.destroyed) return;
      if (!email) {
        endSetup('idle');
        renderAll('hf-carrier-create');
        return;
      }
      release = holdQuestions();
      // only the store as it is now says which label fields other forms use
      await app.api.loadStore();
      if (hasOtherLink(target)) throw replaced;
      pub.labels = labelsOn();
      // the choice stays with the form, for a setup that goes on later
      if (form().labels !== pub.labels) await app.api.write('form/labels', () => ({ key: stored().key, labels: pub.labels }));
      if (pub.labels && (!form().carrier.bound || isGone()) && !(await addFields(getCarrier))) return;
      if (pub.destroyed) return;
      const carrier = await getCarrier();
      if (carrier && !pub.destroyed) await connect(carrier, email);
    } catch (e) {
      if (pub.destroyed || (e && e.name === 'AbortError')) return;
      if (e === replaced) {
        await keepOtherLink();
        return;
      }
      endSetup('error', e);
      renderAll('hf-carrier-retry');
    } finally {
      pub.busy = false;
      pub.settingUp = false;
      release();
    }
  }

  /**
   * The project fields for the labels come before the online form: YouTrack's questions then come at the start, and when
   * the admin stops, nothing is half done. False when not all of them could be added.
   */
  async function addFields(again) {
    try {
      await inTurn(() => makeLabelFields(app, key, { onStep: (step) => progress(stepText(step)), stopped: () => pub.destroyed }));
      return true;
    } catch (e) {
      if (pub.destroyed) return false;
      const facts = labelFacts(app, form());
      if (!facts || !facts.add.length) throw e; // no field is missing: the setup says what failed, and its button goes on
      endSetup('idle');
      pub.stopped = { error: e, again };
      renderAll('hf-look-more');
      announce('Not all fields could be added.');
      return false;
    }
  }

  /** The stored form takes the new online form first, so the present link ends before the new one works. */
  async function replaceCarrier() {
    const ok = await confirmDialog({
      title: 'Give this form another link?',
      body: [h('p', { text: 'The present link stops working right away, and so does the code on your website. Share the new link and paste the new code.' })],
      confirmLabel: 'Create another link',
      danger: true,
      returnFocus: () => document.getElementById('hf-carrier-create')
    });
    if (!ok) return;
    await loadCarriers(true); // a website may have been allowed elsewhere since
    if (!pub.destroyed && !pub.carriersError && await keepWebsites()) runSetup(createCarrier);
  }

  /** Websites that someone allowed in Online Forms go along: on the new link they wait for the admin's "Allow". */
  async function keepWebsites() {
    const info = carrierInfo();
    const more = (info ? info.allowedOrigins : []).map(allowedDomain).filter((o) => o && !hasDomain(form().origins, o));
    if (!more.length) return true;
    return act(null, 'link', () => app.api.write('form/save', () => (
      { key, def: stored().def, origins: withDomains(stored().origins, more).slice(0, LIMITS.origins) })));
  }

  async function createCarrier() {
    const title = form().def.title.slice(0, LIMITS.title);
    progress('Creating the online form…');
    let carrier = null;
    try {
      // Kept until it is connected, also when this view closes: "Try again", or the next visit, goes on with it instead of
      // making another one. Nothing would turn off the first, and it would take every request unchecked.
      const { created, creating } = app.cache;
      if (created[key] && !creating[key] && !pub.created) {
        // made by an earlier view; by now it may be deleted or turned off in YouTrack
        await loadCarriers(true);
        if (isTaken(created[key]) || !(pub.carriers || []).some((x) => x.uuid === created[key].uuid && !x.disabled)) delete created[key];
      }
      if (!creating[key] && (!created[key] || pub.created)) {
        creating[key] = makeCarrier(title).then((made) => { created[key] = made; }).finally(() => { delete creating[key]; });
      }
      await creating[key];
      carrier = created[key];
    } finally {
      // Read the list even after a failure: the online form may exist although a later request failed.
      await loadCarriers(true);
    }
    const unused = pub.created;
    pub.created = carrier;
    // "Start again with a new online form"
    if (unused && unused.uuid !== carrier.uuid) await turnOff(unused, false);
    return carrier;
  }

  /** Makes an online form with only what the setup ticket needs; the fields of the form follow after the connection. */
  async function makeCarrier(title) {
    const made = await app.api.createCarrier(title, [BLOCK_TYPES.email, BLOCK_TYPES.summary, BLOCK_TYPES.description]);
    return { id: made.id, uuid: made.uuid, title: made.title || title };
  }

  async function connect(carrier, email) {
    if (form().carrier.bound) pub.former = app.cache.former[key] = form().carrier;
    const { former } = pub;
    progress('Preparing the new link…');
    // looked at again for every try: YouTrack may have waited for the admin's answer for minutes
    const res = await app.api.write('carrier/prepare', () => {
      if (hasOtherLink(carrier.uuid)) throw replaced;
      return { key: stored().key, uuid: carrier.uuid, formId: carrier.id, title: carrier.title };
    });
    const nonce = String((res && res.nonce) || '');
    if (!FormCore.STAMP_RE.test(nonce)) throw new Error('The app did not return a setup code. Try again.');
    // the online form before this one, and one that this page made and could not connect
    for (const old of [former, pub.created]) if (old && old.uuid !== carrier.uuid) await turnOff(old, old === former);
    if (pub.destroyed) return;
    // YouTrack refuses a setup ticket without a tick, so CAPTCHA is off for it. A form that had CAPTCHA keeps it on a new link.
    const hasCaptcha = (x) => (pub.carriers || []).some((info) => info.uuid === x.uuid && info.useCaptcha);
    const captcha = [carrier, former].some((x) => x && (hasCaptcha(x) || app.cache.captchaOff.has(x.uuid)));
    if (hasCaptcha(carrier)) {
      progress('Turning off CAPTCHA for the setup…');
      await setCaptcha(carrier, false);
    }
    let status;
    try {
      if (pub.destroyed) return;
      progress('Sending a setup ticket…');
      const sent = await sendSetupTicket({ base: app.base, uuid: carrier.uuid, email, formKey: key, nonce });
      if (!sent.sent) throw new Error(sent.message);
      progress('Waiting for YouTrack…');
      status = await waitForBinding();
    } finally {
      // also when the setup failed or the admin left: the online form can be in use already
      if (captcha) await captchaAgain(carrier);
    }
    if (pub.destroyed) return;
    if (!status) {
      endSetup('timeout');
      renderAll('hf-carrier-retry');
      announce('YouTrack did not confirm the setup. There is no link yet.');
      return;
    }
    await app.api.loadStore();
    pub.created = null;
    delete app.cache.created[key];
    delete app.cache.former[key];
    app.cache.captchaOff.delete(carrier.uuid); // it is on again, or the note says that it is off
    if (pub.destroyed) return;
    pub.former = null;
    try {
      // a form from a backup can be paused: whoever publishes it wants requests
      if (!former && form().status === 'paused') await app.api.write('form/status', () => ({ key: stored().key, status: 'live' }));
      await updateEntry(app, key, { onStep: progress });
      keepFormField(app); // a new form gets its value in "Form"
    } catch (e) {
      // the form is connected, and "Update direct link" tries this step again
      if (pub.destroyed) return;
      endSetup('idle');
      pub.updateError = errorText(e);
      pub.entryCurrent = false;
      renderAll('hf-entry-update');
      announce('The link does not work yet. ' + pub.updateError);
      loadCarriers(true);
      loadCaptcha();
      return;
    }
    if (pub.destroyed) return;
    endSetup('done');
    const here = area.contains(document.activeElement);
    pub.entryCurrent = null;
    renderAll();
    // what the admin came for; only when focus was in this part, so that it is not taken from elsewhere
    if (here && document.hasFocus()) document.getElementById('hf-link-copy')?.focus({ preventScroll: true });
    announce('The direct link is ready.');
    loadCarriers(true);
    loadCaptcha();
  }

  async function setCaptcha(carrier, on) {
    if (!on) app.cache.captchaOff.add(carrier.uuid);
    await app.api.updateCarrier(carrier.id, { useCaptcha: on });
    if (on) app.cache.captchaOff.delete(carrier.uuid);
    const info = (pub.carriers || []).find((x) => x.uuid === carrier.uuid);
    if (info) info.useCaptcha = on;
  }

  async function captchaAgain(carrier) {
    const step = pub.setup.text;
    if (!pub.destroyed) progress('Turning on CAPTCHA again…');
    try {
      await setCaptcha(carrier, true);
    } catch (e) {
      pub.open.add('captcha');
      pub.notes.captcha = notice('warning', h('p', { attrs: { role: 'alert' }, text: 'CAPTCHA was on before the setup. It is off now, because YouTrack did not turn it on again: ' + errorText(e) }));
    }
    pub.setup.text = step; // an error of the setup names the step that failed
  }

  /**
   * Turns off an online form that another one replaces. Nobody can send it any more, but the page would still open and say so
   * only then (as after deleting a form, view-list.js).
   */
  async function turnOff(carrier, connected = true) {
    const info = (pub.carriers || []).find((x) => x.uuid === carrier.uuid);
    if (!info || info.disabled || isTaken(carrier)) return;
    progress('Turning off the former link…');
    try {
      await app.api.updateCarrier(info.id, { disabled: true });
      info.disabled = true;
    } catch (e) {
      // with its address: the new online form has the same title
      pub.notes.link = notice('warning', h('p', { text: (connected ? 'The former link still opens, but nobody can send the form there.' : 'The online form of the first try is still on, and the app does not check what people send there.') +
        ' Turn it off in Online Forms: ' + directLink({ carrier }, app.base) }));
    }
  }

  async function waitForBinding() {
    const deadline = Date.now() + POLL_LIMIT_MS;
    let failures = 0;
    while (Date.now() < deadline) {
      await sleep(POLL_MS, pub.abort.signal);
      try {
        const status = await app.api.carrierStatus(key);
        failures = 0;
        if (status && status.bound) return status;
      } catch (e) {
        failures += 1;
        if (failures >= 3) throw e;
      }
    }
    return null;
  }

  async function adminEmail() {
    if (pub.email) return pub.email;
    let email = '';
    try {
      email = await app.api.myEmail();
    } catch (e) {
      email = '';
    }
    if (!email || !FormCore.EMAIL_RE.test(email)) email = await askEmail();
    pub.email = email || '';
    return pub.email;
  }

  function askEmail() {
    let dlg = null;
    const ctl = textField({
      id: 'hf-setup-email', label: 'Email address', type: 'email', autocomplete: 'email', maxLength: LIMITS.email,
      hint: 'YouTrack uses it as the reporter of the setup ticket and may create a reporter account for it.'
    });
    const go = () => {
      const value = ctl.input.value.trim();
      if (!FormCore.EMAIL_RE.test(value)) {
        setMessages(ctl.error, ['Enter an email address like name@example.com.']);
        ctl.input.setAttribute('aria-invalid', 'true');
        ctl.input.focus();
        return;
      }
      dlg.close(value);
    };
    onEnter(ctl.input, go);
    dlg = openDialog({
      title: 'Email for the setup ticket',
      content: [h('p', { text: 'Your YouTrack account has no email address. The setup ticket needs one, like a customer\'s request does.' }), ctl.wrap],
      actions: [button('Continue', { variant: 'primary', onClick: go }), button('Cancel', { onClick: () => dlg.close('') })]
    });
    return dlg.done.then((value) => (typeof value === 'string' ? value : ''));
  }

  async function chooseExisting(btn) {
    if (pub.busy || pub.picking) return;
    pub.picking = true;
    try {
      // Always read the list again: online forms change in Online Forms, and a block change may have failed halfway.
      await withBusy(btn, () => loadCarriers(true));
    } finally {
      pub.picking = false;
    }
    if (pub.destroyed || pub.busy || pub.carriersError || !pub.carriers) return;
    const usedBy = new Map();
    Object.keys(app.store.forms).forEach((k) => {
      const other = app.store.forms[k];
      if (k !== key && other.carrier.uuid) usedBy.set(other.carrier.uuid, other.def.title || k);
    });
    const picked = await carrierDialog({ carriers: pub.carriers, usedBy, form: form(), returnFocus: () => document.getElementById('hf-carrier-existing') });
    if (!picked || !(await keepWebsites())) return;
    runSetup(async () => {
      if (picked.disabled) {
        progress('Turning on "' + picked.title + '"…');
        await app.api.updateCarrier(picked.id, { disabled: false });
        picked.disabled = false;
        pub.turnedOn = picked;
      }
      const missing = missingBlocks(picked);
      if (missing.length) {
        progress('Preparing "' + picked.title + '"…');
        await addBlocks(picked, missing);
      }
      return picked;
    }, picked.uuid);
  }

  /**
   * Adds blocks to an online form. The list of online forms is read again even when a request fails (for example a
   * declined approval), so the builder never offers to add a block that the online form already has.
   */
  async function addBlocks(info, kinds) {
    let ordinal = info.blocks.reduce((max, b) => Math.max(max, b.ordinal), -1) + 1;
    try {
      for (const kind of kinds) {
        await app.api.addBlock(info.id, BLOCK_TYPES[kind], ordinal);
        ordinal += 1;
      }
    } finally {
      await loadCarriers(true);
    }
  }

  async function deleteSetupTicket(btn, issueId) {
    const ok = await confirmDialog({
      title: 'Delete ticket ' + issueId + '?',
      body: [h('p', { text: 'YouTrack created this ticket only to connect the form. Deleting it cannot be undone.' })],
      confirmLabel: 'Delete ticket',
      danger: true,
      returnFocus: () => document.getElementById('hf-part-link-title')
    });
    if (!ok) return;
    await act(btn, 'link', async () => {
      try {
        await app.api.deleteIssue(issueId);
      } catch (e) {
        if (e.status !== 404) throw e;
      }
      await app.api.write('carrier/forget-setup', () => ({ key: stored().key }));
      renderAll('hf-link-copy');
      announce('Ticket ' + issueId + ' was deleted.');
    });
  }

  // ---------------------------------------------------------------- changes

  /** Runs a change for a button; an error is shown in `part`. Resolves to true when it worked. */
  async function act(btn, part, change) {
    return withBusy(btn, async () => {
      try {
        pub.notes[part] = null;
        await change();
        return true;
      } catch (e) {
        if (!pub.destroyed) partError(part, e);
        return false;
      }
    });
  }

  /** Changes the online form; errors are shown in `part`, where the button is. */
  async function patchCarrier(btn, patch, done, part) {
    const info = carrierInfo();
    if (!info) return false;
    return act(btn, part, async () => {
      const updated = await app.api.updateCarrier(info.id, patch);
      Object.keys(patch).forEach((name) => {
        info[name] = updated[name] !== undefined ? updated[name] : patch[name];
      });
      if (patch.useCaptcha !== undefined || patch.disabled !== undefined) await loadCaptcha();
      renderAll(part === 'link' ? 'hf-link-copy' : '');
      announce(done);
    });
  }

  /** Brings the page up to date. The steps are shown in place of the link. */
  async function updateLink() {
    if (pub.busy) return;
    pub.busy = true;
    pub.updateError = '';
    pub.notes.link = null;
    pub.stopped = null;
    const release = holdQuestions();
    try {
      await updateEntry(app, key, { onStep: progress });
      pub.entryCurrent = true;
    } catch (e) {
      pub.updateError = errorText(e);
      pub.entryCurrent = false;
      const facts = form() && form().labels ? labelFacts(app, form()) : null;
      if (facts && facts.add.length) pub.stopped = { error: e, again: null };
    }
    release();
    pub.busy = false;
    if (pub.destroyed) return;
    endSetup('idle');
    const error = pub.updateError;
    await loadCarriers(true);
    await refreshLinks();
    renderAll(pub.stopped ? 'hf-look-more' : undefined);
    announce(error || 'The direct link shows the latest version of this form.');
  }

  async function turnOnCaptcha(btn) {
    const ok = await confirmDialog({
      title: 'Turn on CAPTCHA?',
      body: [h('p', { text: 'The direct link keeps working. Code that you pasted into a website before stops working: copy it again and paste the new code.' })],
      confirmLabel: 'Turn on CAPTCHA',
      returnFocus: () => document.getElementById('hf-captcha-toggle')
    });
    if (!ok || !(await patchCarrier(btn, { useCaptcha: true }, 'CAPTCHA is on.', 'captcha'))) return;
    if (!pub.captcha || siteKey()) return;
    // without keys YouTrack refuses every request: do not leave the form like that
    if (!(await patchCarrier(btn, { useCaptcha: false }, 'CAPTCHA is off.', 'captcha'))) return; // the link says that nobody can send the form
    partError('captcha', new Error('CAPTCHA stays off, because YouTrack has no reCAPTCHA keys yet. An administrator adds them in ' + CAPTCHA_KEYS + '.'));
  }

  async function setStatus(btn, status) {
    await act(btn, 'top', async () => {
      await app.api.write('form/status', () => ({ key: stored().key, status }));
      renderAll();
      announce(status === 'paused' ? 'The form is paused.' : 'The form is live.');
    });
  }

  const olderVersions = () => form().history.map((x) => x.rev).sort((a, b) => a - b).join(', ');

  async function retireHistory(btn) {
    const ok = await confirmDialog({
      title: 'Accept only the latest version?',
      body: [h('p', { text: 'The code of version ' + olderVersions() + ' on your website then stops working. Paste the new code there first. The direct link keeps working.' })],
      confirmLabel: 'Accept only the latest',
      danger: true,
      returnFocus: () => document.getElementById('hf-part-advanced-title')
    });
    if (!ok) return;
    const release = holdQuestions();
    await act(btn, 'advanced', async () => {
      // the direct link first: YouTrack would refuse a page that still shows an earlier version
      await updateEntry(app, key);
      await app.api.write('form/retire-history', () => ({ key: stored().key }));
      // what older versions still needed can leave the page now
      await updateEntry(app, key);
      await loadCarriers(true);
      renderAll('hf-part-advanced-title');
      announce('Only the latest version is accepted now.');
    });
    release();
  }

  // ---------------------------------------------------------------- loading

  /** Reads the online forms. Draws the page again only when something changed, so that buttons keep their state. */
  async function loadCarriers(quiet) {
    const before = JSON.stringify(pub.carriers);
    const failed = !!pub.carriersError;
    pub.carriersError = null;
    if (!quiet && failed) renderPart('link');
    try {
      pub.carriers = await app.api.carriers();
    } catch (e) {
      pub.carriersError = e;
    }
    if (pub.destroyed) return;
    if (pub.setup.phase !== 'running' && (pub.carriersError || failed || JSON.stringify(pub.carriers) !== before)) renderAll();
    refreshLinks();
  }

  /** Finds out whether the direct link shows the present version, and which fields have no box there. */
  async function refreshLinks() {
    const running = pub.setup.phase === 'running' ? null : updatesRunning();
    if (running) {
      // the admin may have left the editor while it was bringing the link up to date: what was read before is old then
      await running;
      if (!pub.destroyed) await loadCarriers(true);
      return;
    }
    const info = carrierInfo();
    if (pub.destroyed || !form() || !form().carrier.bound || !info) return;
    let fields = null;
    try {
      fields = app.cache.fields = await app.api.projectFields();
    } catch (e) {
      return; // nothing can be said without the fields of the project
    }
    if (pub.destroyed || !form() || pub.setup.phase === 'running') return;
    const before = JSON.stringify([pub.entryCurrent, pub.added, pub.rest.map((x) => x.key)]);
    const { current, content } = comparePage(app.store, form(), info, fields);
    pub.entryCurrent = current;
    pub.added = current ? [] : addedBoxes(form(), info, content);
    pub.rest = content ? content.rest : [];
    if (JSON.stringify([pub.entryCurrent, pub.added, pub.rest.map((x) => x.key)]) !== before) renderAll();
  }

  /** The fields of the project, to say which ones the app has to add. */
  async function loadFields() {
    try {
      app.cache.fields = await app.api.projectFields();
    } catch (e) {
      return; // the texts do without the names
    }
    if (!pub.destroyed && pub.setup.phase !== 'running') renderPart('link');
  }

  async function loadCaptcha() {
    const uuid = form() && form().carrier.uuid;
    if (!uuid || pub.destroyed) return;
    try {
      pub.captcha = await app.api.captcha(uuid);
      pub.captchaError = null;
    } catch (e) {
      pub.captcha = null;
      // 404: YouTrack hides an online form that is turned off, and the direct link says so
      pub.captchaError = e;
    }
    if (pub.setup.phase !== 'running') renderAll();
  }

  // ---------------------------------------------------------------- the optional parts

  const PARTS = { link: linkPart, website: websitePart, captcha: captchaPart, advanced: advancedPart };

  function optionalParts() {
    return h('section', { class: 'hf-optional', attrs: { 'aria-labelledby': 'hf-optional-title' } },
      h('h2', { id: 'hf-optional-title', text: 'Optional' }),
      h('div', { class: 'hf-parts' }, websitePart(), captchaPart(), advancedPart()));
  }

  /** A part that opens on demand. `state`: what it is set to, shown without opening it. The body is made when it is open. */
  function optionalPart(name, title, state, body, attention) {
    const details = h('details', { class: 'hf-part', id: 'hf-part-' + name, open: pub.open.has(name) },
      h('summary', { id: 'hf-part-' + name + '-title' },
        h('h3', { text: title }),
        state ? h('span', { class: attention ? 'hf-badge hf-badge-warning' : 'hf-part-state', text: state }) : null),
      h('div', { class: 'hf-part-body' }, pub.open.has(name) ? [pub.notes[name], body()] : null));
    remember(details, name, () => {
      if (details.open && !pub.destroyed) renderPart(name);
    });
    return details;
  }

  /** Keeps a <details> open over re-renders. `then` runs when the admin opened or closed it. */
  function remember(details, name, then) {
    details.addEventListener('toggle', () => {
      if (details.open === pub.open.has(name)) return;
      if (details.open) pub.open.add(name);
      else pub.open.delete(name);
      if (then) then();
    });
  }

  // ------------------------------------------------ a website of one's own

  function websitePart() {
    const info = carrierInfo();
    const waiting = waitingDomains();
    const entries = info ? Array.from(new Set(info.allowedOrigins.map(bare))) : [];
    const domains = entries.filter(allowedDomain);
    const useless = entries.filter((o) => !allowedDomain(o));
    const state = waiting.length ? 'Website not allowed yet' : domains.length > 2 ? domains.length + ' websites' : domains.join(', ');
    return optionalPart('website', 'Show the form on your own website', state, () => {
      if (!info) return pub.carriersError ? null : loader();
      return [
        h('p', { text: 'To link from your website to the direct link, you do not need this. It shows the form itself inside one of your pages.' }),
        h('h4', { text: '1. Allow your website' }),
        waiting.length ? notice('warning',
          h('p', { text: 'YouTrack does not allow ' + waiting.join(', ') + ' yet. The form works there, but it cannot show the ticket number or why a request was refused.' }),
          h('div', { class: 'hf-row' },
            button('Allow ' + (waiting.length === 1 ? waiting[0] : 'these websites'), {
              id: 'hf-origins-apply', small: true, onClick: (e, b) => allowDomains(b, waiting)
            }),
            button('Remove ' + (waiting.length === 1 ? waiting[0] : 'them'), {
              id: 'hf-origins-drop', small: true, variant: 'text', className: 'hf-btn-text-danger', onClick: (e, b) => dropDomains(b, waiting)
            }))) : null,
        useless.length ? notice('warning', h('p', { text: useless.map((o) => '"' + o + '"').join(', ') +
          (useless.length === 1 ? ' allows no website. Remove it' : ' allow no website. Remove them') +
          ' and add the domain of your website, for example www.example.com. Each website needs its own entry.' })) : null,
        entries.length ? h('ul', { class: 'hf-chips', attrs: { 'aria-label': 'Allowed websites' } }, entries.map((domain, i) => h('li', { class: 'hf-chip' },
          h('span', { text: domain }),
          button('Remove', {
            id: 'hf-origin-remove-' + i, small: true, variant: 'text', className: 'hf-btn-text-danger', ariaLabel: 'Remove ' + domain,
            onClick: (e, b) => removeDomain(b, domain)
          })))) : null,
        domainInput(domains),
        h('h4', { text: '2. Paste the code into your page' }),
        codeBlock(domains, waiting),
        pageAddress()
      ];
    }, waiting.length > 0);
  }

  function domainInput(domains) {
    const ctl = textField({
      id: 'hf-origin-input', label: 'Domain of your website', value: pub.typed.domain, placeholder: 'www.example.com', spellcheck: false,
      autocomplete: 'off', maxLength: LIMITS.origin + 200, onInput: (value) => { pub.typed.domain = value; }
    });
    const add = button('Allow website', { id: 'hf-origin-add', onClick: (e, b) => {
      const value = ctl.input.value.trim();
      const domain = FormCore.cleanDomain(value).replace(DEFAULT_PORT_RE, ''); // browsers never name these ports
      const problem = !value ? 'Enter the domain of your website.'
        : !domain ? 'Enter a domain like www.example.com.'
          : hasDomain(domains, domain) ? domain + ' is already allowed.'
            : domains.length >= LIMITS.origins ? 'A form can have at most ' + LIMITS.origins + ' websites.' : '';
      setMessages(ctl.error, problem ? [problem] : []);
      if (problem) {
        ctl.input.setAttribute('aria-invalid', 'true');
        ctl.input.focus();
        return;
      }
      ctl.input.removeAttribute('aria-invalid');
      allowDomains(b, [domain]);
    } });
    onEnter(ctl.input, () => add.click());
    return h('div', { class: 'hf-add-row' }, ctl.wrap, add);
  }

  /** The online form as it is now: its websites may have been changed elsewhere, and YouTrack takes only the whole list. */
  async function presentCarrier() {
    await loadCarriers(true);
    if (pub.destroyed) return null;
    if (pub.carriersError) partError('website', pub.carriersError);
    return pub.carriersError ? null : carrierInfo();
  }

  /** Allows websites in YouTrack and keeps them with the form, for its backup. */
  async function allowDomains(btn, domains) {
    const info = carrierInfo();
    const names = domains.join(', ');
    const ok = await confirmDialog({
      title: 'Allow ' + names + '?',
      body: [
        h('p', { text: 'The form on this website can then show the ticket number and YouTrack\'s messages. Allow only websites that you control.' })
      ],
      confirmLabel: 'Allow',
      returnFocus: () => document.getElementById('hf-origin-input')
    });
    if (!ok || !info) return;
    const now = await presentCarrier();
    if (!now) return;
    // YouTrack first: after a declined question nothing is left behind
    if (!(await patchCarrier(btn, { allowedOrigins: withDomains(now.allowedOrigins, domains) }, names + ' is allowed. The code is ready to copy.', 'website'))) return;
    const done = await act(null, 'website', async () => {
      pub.typed.domain = '';
      await app.api.write('form/save', () => ({ key, def: stored().def, origins: withDomains(stored().origins, domains) }));
      renderAll('hf-copy');
    });
    if (done) document.getElementById('hf-copy')?.focus();
  }

  /** Forgets websites that YouTrack does not allow (from a backup, or removed in Online Forms). Nothing changes in YouTrack. */
  async function dropDomains(btn, domains) {
    await act(btn, 'website', async () => {
      await app.api.write('form/save', () => ({ key, def: stored().def, origins: stored().origins.filter((o) => !hasDomain(domains, o)) }));
      renderAll('hf-origin-input');
      announce(domains.join(', ') + (domains.length === 1 ? ' was removed.' : ' were removed.'));
    });
  }

  async function removeDomain(btn, domain) {
    const info = carrierInfo();
    const ok = await confirmDialog({
      title: 'Remove ' + domain + '?',
      body: [h('p', { text: allowedDomain(domain)
        ? 'Take the form off this website first. Its requests still become tickets, but the form can then no longer read YouTrack\'s answer: people are told that we could not confirm their request, and may send it again.'
        : 'This entry allows no website, so nothing changes for your forms.' })],
      confirmLabel: 'Remove website',
      danger: true,
      returnFocus: () => document.getElementById('hf-origin-input')
    });
    if (!ok || !info) return;
    const now = await presentCarrier();
    if (!now) return;
    const keep = (o) => bare(o) !== domain;
    if (!(await patchCarrier(btn, { allowedOrigins: now.allowedOrigins.filter(keep) }, domain + ' was removed.', 'website'))) return;
    await act(null, 'website', async () => {
      await app.api.write('form/save', () => ({ key, def: stored().def, origins: stored().origins.filter(keep) }));
      renderAll('hf-origin-input');
    });
  }

  function codeBlock(domains, waiting) {
    const f = form();
    if (carrierInfo().disabled) return h('p', { text: 'The online form is turned off in YouTrack. Turn it on (see "Direct link") to get the code.' });
    const embed = app.cache.embed;
    if (pub.embedError) return errorNotice(pub.embedError, loadEmbed, 'Load again');
    if (!embed) loadEmbed();
    // without the answer about CAPTCHA, the code would lack the site key and YouTrack would refuse its requests
    if (pub.captchaError) return errorNotice('The code needs the CAPTCHA settings. ' + errorText(pub.captchaError), loadCaptcha, 'Load again');
    if (!embed || !pub.captcha) return loader('Preparing the code…');
    let snippet;
    let page;
    try {
      const config = embed.buildConfig({
        base: app.base, carrierUuid: f.carrier.uuid, formKey: key, rev: f.rev, def: f.def, captchaSiteKey: siteKey(),
        cors: domains.length > 0 && !waiting.length
      });
      snippet = embed.buildSnippet(config);
      page = embed.buildPage(config);
    } catch (e) {
      return errorNotice('The code could not be made: ' + errorText(e));
    }
    const filename = key + '.html';
    const status = h('p', { class: 'hf-small', id: 'hf-copy-status', attrs: { role: 'status' } });
    const box = h('textarea', { id: 'hf-snippet', class: 'hf-input hf-code', readOnly: true, rows: 6, spellcheck: false, hidden: true, attrs: { 'aria-label': 'Code for your website' } });
    const copy = async (text) => {
      const ok = await copyText(text, null);
      status.textContent = ok ? 'Copied.' : 'Copying is blocked here. The code is selected: press Ctrl+C (Cmd+C on a Mac).';
      box.hidden = ok;
      if (ok) return;
      box.value = text;
      box.focus();
      box.select();
    };
    return h('div', null,
      /^http:/i.test(app.base) ? notice('warning', h('p', { text: 'This YouTrack has an http:// address. Browsers block requests from https:// pages to it, so the form cannot be sent from them.' })) : null,
      isInternal(app.base) ? h('p', { class: 'hf-hint', text: 'The code sends requests to ' + app.base + ', the address at which you opened YouTrack. If your customers cannot open it, open YouTrack at its public address and copy the code there.' }) : null,
      h('p', { text: 'Paste it where the form should appear. After you change the form, copy the code again; pages with the earlier code keep working.' }),
      h('div', { class: 'hf-row' },
        button('Copy code', { id: 'hf-copy', onClick: () => copy(snippet) }),
        button('Download as a web page', {
          id: 'hf-download', variant: 'text', onClick: () => {
            downloadText(filename, page, 'text/html');
            put(status, 'The download of ' + filename + ' started. If nothing happens, ',
              h('button', { type: 'button', class: 'hf-link', text: 'copy the page instead', on: { click: () => copy(page) } }), '.');
          }
        })),
      status,
      box,
      domains.length || waiting.length ? null : h('p', { class: 'hf-hint', text: 'No website is allowed yet. The form works, but people only read that their request was sent, not whether YouTrack accepted it.' }));
  }

  async function loadEmbed() {
    if (pub.loadingEmbed) return;
    pub.loadingEmbed = true;
    pub.embedError = null;
    try {
      app.cache.embed = await import('./embed.js');
    } catch (e) {
      pub.embedError = new Error('The code generator could not be loaded. Reload the page and try again.');
    }
    pub.loadingEmbed = false;
    renderPart('website');
  }

  function pageAddress() {
    const saved = form().pageUrl;
    const ctl = textField({
      id: 'hf-link-input', label: 'Address of that page (optional)', value: pub.typed.pageUrl,
      placeholder: 'https://www.example.com/support.html', spellcheck: false, autocomplete: 'off', maxLength: LIMITS.pageUrl,
      hint: 'Keep it here to find the page again: the list of forms shows it below the direct link.',
      onInput: (value, input) => {
        pub.typed.pageUrl = value;
        setMessages(ctl.error, []);
        input.removeAttribute('aria-invalid');
      }
    });
    const save = button('Save address', { id: 'hf-link-save', onClick: (e, b) => {
      // an empty box removes the address
      const read = !ctl.input.value.trim() && saved ? { url: '' } : readPageUrl(ctl.input.value);
      if (read.error) {
        setMessages(ctl.error, [read.error]);
        ctl.input.setAttribute('aria-invalid', 'true');
        ctl.input.focus();
        return;
      }
      act(b, 'website', async () => {
        await app.api.write('form/save', () => ({ key, def: stored().def, pageUrl: read.url }));
        pub.typed.pageUrl = form().pageUrl;
        renderAll();
        announce(read.url ? 'The address is saved.' : 'The address is removed.');
      });
    } });
    onEnter(ctl.input, () => save.click());
    return h('div', { class: 'hf-add-row' }, ctl.wrap, save);
  }

  // ------------------------------------------------ spam protection

  function captchaPart() {
    const on = captchaOn();
    const missing = on && !!pub.captcha && !siteKey();
    return optionalPart('captcha', 'Spam protection (CAPTCHA)', missing ? 'No reCAPTCHA keys' : on ? 'On' : 'Off', () => {
      const info = carrierInfo();
      if (!info) return pub.carriersError ? null : loader();
      return [
        h('p', { text: on
          ? 'CAPTCHA is on: people confirm that they are not robots before they send the form.'
          : 'With CAPTCHA, people confirm that they are not robots before they send the form: on the direct link and on your website.' }),
        h('p', null, button(on ? 'Turn off CAPTCHA' : 'Turn on CAPTCHA', {
          // one id, so focus stays on the button when it changes from "on" to "off"
          id: 'hf-captcha-toggle', onClick: (e, b) => (on ? patchCarrier(b, { useCaptcha: false }, 'CAPTCHA is off.', 'captcha') : turnOnCaptcha(b))
        })),
        h('p', { class: 'hf-hint', text: 'YouTrack needs Google reCAPTCHA v2 keys ("I\'m not a robot" checkbox) for this. An administrator adds them in ' + CAPTCHA_KEYS +
          ', for the domains of YouTrack and of your website.' })
      ];
    }, missing);
  }

  // ------------------------------------------------ advanced

  function advancedPart() {
    return optionalPart('advanced', 'Advanced', 'Online form' + (form().history.length ? ', earlier versions' : ''), () => {
      const f = form();
      const info = carrierInfo();
      return [
        h('h4', { text: 'Online form' }),
        h('p', { text: 'This form uses the online form "' + (info ? info.title : f.carrier.title) + '"' +
          (f.carrier.boundAt ? ' since ' + formatDate(f.carrier.boundAt) : '') + '. Saving the form replaces the title, texts and fields there, ' +
          'so change them only here, not in Online Forms.' }),
        h('p', { text: 'With another online form, this form gets another link. The present link and the code on your website then stop working.' }),
        h('div', { class: 'hf-row' },
          button('Create a new online form', { id: 'hf-carrier-create', onClick: replaceCarrier }),
          button('Use an existing online form', { id: 'hf-carrier-existing', onClick: (e, b) => chooseExisting(b) })),
        f.history.length ? [
          h('h4', { text: 'Earlier versions' }),
          h('p', { text: 'The code of version ' + olderVersions() + ' on your website still works.' }),
          h('p', null, button('Accept only the latest version', { id: 'hf-retire', onClick: (e, b) => retireHistory(b) }))
        ] : null
      ];
    });
  }

  function onEnter(input, run) {
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      run();
    });
  }

  // ---------------------------------------------------------------- lifecycle

  function mounted() {
    renderAll();
    const loads = [loadCarriers(), form().carrier.uuid ? loadCaptcha() : null, app.cache.fields ? null : loadFields()];
    // the part grows while its content arrives
    if (params.open) Promise.all(loads).then(refreshLinks).then(() => { if (!pub.destroyed) keepInView(document.getElementById('hf-part-' + params.open)); });
  }

  function destroy() {
    pub.destroyed = true;
    pub.abort.abort();
  }

  /** A setup runs in this view: leaving stops it. An update of the link goes on, as after saving in the editor. */
  async function canLeave() {
    return !pub.settingUp || confirmDialog({
      title: 'Leave while the link is being made?',
      body: [h('p', { text: 'The setup stops here. Open this page again to go on.' })],
      confirmLabel: 'Leave',
      cancelLabel: 'Stay',
      danger: true
    });
  }

  return { el, mounted, destroy, canLeave };
}
