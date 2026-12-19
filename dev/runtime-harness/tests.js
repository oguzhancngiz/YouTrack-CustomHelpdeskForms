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
// Runtime tests for hfRunForm and embed.js, run in the IE11 engine by harness.ps1.
var out = [];
var failures = 0;
function log(s) { out.push(s); }
function eq(name, actual, expected) {
  var a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) failures++;
  log((a === e ? 'ok   ' : 'FAIL ') + name + (a === e ? '' : '\n       got ' + a + '\n       exp ' + e));
}
function ok(name, cond, extra) { eq(name + (extra ? ' [' + extra + ']' : ''), !!cond, true); }
function fire(node, type) {
  var ev = document.createEvent('Event');
  ev.initEvent(type, true, true);
  node.dispatchEvent(ev);
  return ev;
}
function blurTo(node, next) {
  var ev = document.createEvent('FocusEvent');
  ev.initFocusEvent('focusout', true, false, window, 0, next || null);
  node.dispatchEvent(ev);
}
function q(root, sel) { return root.querySelector(sel); }
function qa(root, sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); }
function typeIn(node, value) { node.value = value; fire(node, 'input'); }
// Moves the clock past the minimum fill time first, so that the form sends at once (section w tests the wait).
function submit(root) { window.__advance(FormCore.LIMITS.minFillMs + 500); fire(q(root, 'form'), 'submit'); window.__drain(); }
function visible(node) { return node && !node.hasAttribute('hidden'); }
function newMount() { var m = document.createElement('div'); document.body.appendChild(m); return m; }
function summaryTexts(root) { return qa(root, '.hf-summary-list a').map(function (a) { return a.textContent; }); }
function lastBody() {
  var log = window.__fetchLog[window.__fetchLog.length - 1];
  var part = log.opts.body.parts[0];
  return { name: part[0], json: JSON.parse(part[1]), url: log.url, mode: log.opts.mode, credentials: log.opts.credentials };
}
function envelopeOf(description) {
  var parsed = FormCore.parseEnvelope(description);
  return parsed.payload;
}

var RICH = FormCore.normalizeDefinition({
  title: 'Report a problem <b>&',
  intro: 'Tell us what went wrong.\nWe answer within one business day.\n\nSecond paragraph.',
  locale: 'en',
  submitLabel: 'Send request',
  successMessage: '',
  fields: [
    { key: 'email', label: 'Email address', input: 'email', required: true, target: { kind: 'email' }, help: 'We answer to this address.' },
    { key: 'subject', label: 'Subject', input: 'text', required: true, maxLength: 120, placeholder: 'Short summary', target: { kind: 'summary' } },
    { key: 'product', label: 'Product', input: 'select', required: true, options: ['Web app', 'Mobile app', 'API'], target: { kind: 'field', id: '82-1', name: 'Subsystem', type: 'enum[1]' } },
    { key: 'priority', label: 'How urgent is it?', input: 'radio', required: true, options: ['Low', 'Normal', 'High'], target: { kind: 'field', id: '82-2', name: 'Priority', type: 'enum[1]' } },
    { key: 'platforms', label: 'Platforms', input: 'multiselect', options: ['Windows', 'macOS', 'Linux'], target: { kind: 'field', id: '82-3', name: 'Platforms', type: 'enum[*]' } },
    { key: 'happened_on', label: 'Date it happened', input: 'date', target: { kind: 'field', id: '82-4', name: 'Found on', type: 'date' } },
    { key: 'call_at', label: 'Best time to call', input: 'datetime', target: { kind: 'field', id: '82-5', name: 'Call at', type: 'date and time' } },
    { key: 'amount', label: 'Amount', input: 'number', target: { kind: 'line' } },
    { key: 'users', label: 'Affected users', input: 'integer', target: { kind: 'field', id: '82-6', name: 'Affected users', type: 'integer' } },
    { key: 'page', label: 'Page address', input: 'url', target: { kind: 'line' } },
    { key: 'phone', label: 'Phone', input: 'tel', target: { kind: 'line' } },
    { key: 'details', label: 'What happened?', input: 'textarea', required: true, target: { kind: 'description' } },
    { key: 'vip', label: 'I am a premium customer', input: 'checkbox', target: { kind: 'tag', tag: { key: 'TagStamp0123456789abcdef', name: 'premium' } } },
    { key: 'terms', label: 'I agree to the terms', input: 'checkbox', required: true, target: { kind: 'line' } }
  ],
  attachments: { enabled: true, label: 'Screenshots', maxFiles: 2 }
});

function fillRich(root) {
  typeIn(q(root, '#hf-0'), 'jane@example.com');
  typeIn(q(root, '#hf-1'), 'Login fails');
  q(root, '#hf-2').value = 'API'; fire(q(root, '#hf-2'), 'change');
  q(root, '#hf-3-2').checked = true; fire(q(root, '#hf-3-2'), 'change');
  q(root, '#hf-4-0').checked = true; q(root, '#hf-4-2').checked = true; fire(q(root, '#hf-4-2'), 'change');
  typeIn(q(root, '#hf-5'), '2026-12-01');
  typeIn(q(root, '#hf-6'), '2026-12-31T14:30');
  typeIn(q(root, '#hf-7'), '12.5');
  typeIn(q(root, '#hf-8'), '42');
  typeIn(q(root, '#hf-9'), 'https://example.com/login');
  typeIn(q(root, '#hf-10'), '+90 555 000 00 00');
  typeIn(q(root, '#hf-11'), 'Line one *bold* @admin\nLine two');
  q(root, '#hf-13').checked = true; fire(q(root, '#hf-13'), 'change');
}

function richConfig(extra) {
  var config = { v: 1, base: 'https://example.invalid', carrier: '0f8fad5b-d9cb-469f-a165-70867728950e', form: 'rich-form', rev: 4,
    def: FormCore.publicDefinition(RICH.def), captchaSiteKey: '', cors: true, preview: false };
  for (var k in extra) if (extra.hasOwnProperty(k)) config[k] = extra[k];
  return config;
}

function run() {
  log('documentMode ' + document.documentMode + ', storage shim ' + window.__storageShim + ', setTimeout shim ' + (setTimeout === window.setTimeout));
  eq('rich definition is valid', RICH.errors, []);

  // ---------------------------------------------------------------- (a) Turkish default form, preview
  var mountA = newMount();
  var ctlA = hfRunForm(FormCore, { v: 1, base: '', carrier: '', form: 'support', rev: 1,
    def: FormCore.publicDefinition(FormCore.newDefinition('tr')), captchaSiteKey: '', cors: false, preview: true }, mountA);
  var a = mountA.shadowRoot;
  eq('a: controller', typeof ctlA.destroy, 'function');
  eq('a: title', q(a, 'h2').textContent, 'Destek talebi');
  eq('a: lang', q(a, '.hf').getAttribute('lang'), 'tr');
  eq('a: form labelled', q(a, 'form').getAttribute('aria-labelledby'), 'hf-title');
  eq('a: legend', q(a, '.hf-legend').textContent, '* ile işaretli alanların doldurulması zorunludur.');
  eq('a: labels', qa(a, 'label.hf-label').map(function (l) { return l.getAttribute('for') + '=' + l.textContent; }),
    ['hf-0=E-posta adresiniz*', 'hf-1=Konu*', 'hf-2=Mesajınız']);
  eq('a: mark hidden', q(a, '.hf-req').getAttribute('aria-hidden'), 'true');
  eq('a: email input', [q(a, '#hf-0').tagName, q(a, '#hf-0').getAttribute('type'), q(a, '#hf-0').hasAttribute('required'), q(a, '#hf-0').getAttribute('autocomplete'), q(a, '#hf-0').getAttribute('maxlength'), q(a, '#hf-0').getAttribute('inputmode')],
    ['INPUT', 'text', true, 'email', null, 'email']); // not type="email": see INPUT_TYPES
  eq('a: textarea', [q(a, '#hf-2').tagName, q(a, '#hf-2').hasAttribute('required'), q(a, '#hf-2').hasAttribute('maxlength')], ['TEXTAREA', false, false]);
  eq('a: button', [q(a, 'button[type=submit]').textContent, q(a, 'button[type=submit]').hasAttribute('disabled')], ['Gönder', false]);
  eq('a: summary hidden', visible(q(a, '.hf-summary')), false);
  eq('a: no captcha', q(a, '.hf-captcha'), null);
  eq('a: no file input', q(a, 'input[type=file]'), null);
  var hp = q(a, '.hf-hp input');
  eq('a: honeypot', [hp.getAttribute('tabindex'), q(a, '.hf-hp').getAttribute('aria-hidden'), hp.getAttribute('autocomplete'),
    hp.getAttribute('data-lpignore'), hp.getAttribute('data-1p-ignore'), hp.getAttribute('data-bwignore'), hp.getAttribute('data-form-type'),
    q(a, '.hf-hp label').textContent], ['-1', 'true', 'off', 'true', 'true', 'true', 'other', 'Bu alanı boş bırakın.']);
  ok('a: honeypot name means nothing to autofill', /^hf-[A-Za-z0-9]{8}$/.test(hp.getAttribute('name')), hp.getAttribute('name'));
  ok('a: style has no dark scheme in preview', q(a, 'style').textContent.indexOf('prefers-color-scheme') < 0);
  var css = q(a, 'style').textContent;
  eq('a: css braces balance', css.split('{').length, css.split('}').length);
  ok('a: honeypot clipped in place, not off-screen', css.indexOf('-10000px') < 0 && css.indexOf('.hf-hp{position:absolute;top:0;left:0;') >= 0);
  ok('a: css has theme switch', css.indexOf(':host([data-hf-theme="dark"]) .hf{') >= 0);

  // blur without changes: no error
  blurTo(q(a, '#hf-0'), q(a, '#hf-1'));
  eq('a: untouched blur shows nothing', visible(q(a, '#hf-0-error')), false);
  // typed and left: error on blur
  typeIn(q(a, '#hf-0'), 'jane@');
  eq('a: no error while typing', visible(q(a, '#hf-0-error')), false);
  blurTo(q(a, '#hf-0'), q(a, '#hf-1'));
  eq('a: blur error', [q(a, '#hf-0-error').textContent, q(a, '#hf-0').getAttribute('aria-invalid'), q(a, '#hf-0').getAttribute('aria-describedby')],
    ['ad@ornek.com gibi bir e-posta adresi girin.', 'true', 'hf-0-error']);
  typeIn(q(a, '#hf-0'), 'jane@example.com');
  eq('a: error clears on input', [visible(q(a, '#hf-0-error')), q(a, '#hf-0').hasAttribute('aria-invalid'), q(a, '#hf-0').hasAttribute('aria-describedby')], [false, false, false]);

  // submit with missing subject
  submit(a);
  eq('a: summary shown', [visible(q(a, '.hf-summary')), q(a, '.hf-summary').getAttribute('role'), q(a, '.hf-summary-title').textContent],
    [true, 'alert', 'Aşağıdaki alanları kontrol edin:']);
  eq('a: summary items', summaryTexts(a), ['Konu: Bu alanı doldurun.']);
  eq('a: summary link', q(a, '.hf-summary-list a').getAttribute('href'), '#hf-1');
  eq('a: no preview yet', visible(q(a, '.hf-preview')), false);
  typeIn(q(a, '#hf-1'), 'Giriş yapamıyorum');
  eq('a: summary hides when fixed', visible(q(a, '.hf-summary')), false);
  typeIn(q(a, '#hf-2'), 'Şifre doğru ama girmiyor.');
  window.__fetchLog = [];
  submit(a);
  eq('a: preview never fetches', window.__fetchLog.length, 0);
  eq('a: preview shown', visible(q(a, '.hf-preview')), true);
  var pre = qa(a, '.hf-preview pre').map(function (p) { return p.textContent; });
  eq('a: preview summary', pre[0], 'Giriş yapamıyorum');
  eq('a: preview description', pre[1], 'Şifre doğru ama girmiyor.');
  var envA = JSON.parse(pre[2]);
  eq('a: preview envelope', [envA.v, envA.f, envA.r, envA.d, envA.h], [1, 'support', 1, { email: 'jane@example.com', subject: 'Giriş yapamıyorum', message: 'Şifre doğru ama girmiyor.' }, '']);
  ok('a: t is a number', typeof envA.t === 'number' && envA.t >= 0);
  eq('a: preview keeps no draft', Object.keys(window.__storage.dump()).length, 0);
  ctlA.destroy();
  eq('a: destroy empties shadow root', a.childNodes.length, 0);
  ctlA.destroy();

  // ---------------------------------------------------------------- (b) rich form, preview
  var mountB = newMount();
  var ctlB = hfRunForm(FormCore, richConfig({ preview: true, captchaSiteKey: 'site-key-123' }), mountB);
  var b = mountB.shadowRoot;
  eq('b: title text kept as text', q(b, 'h2').textContent, 'Report a problem <b>&');
  eq('b: intro paragraphs', qa(b, '.hf-intro p').map(function (p) { return p.textContent; }),
    ['Tell us what went wrong.\nWe answer within one business day.', 'Second paragraph.']);
  eq('b: help described', [q(b, '#hf-0').getAttribute('aria-describedby'), q(b, '#hf-0-help').textContent], ['hf-0-help', 'We answer to this address.']);
  eq('b: placeholder, no maxlength', [q(b, '#hf-1').getAttribute('placeholder'), q(b, '#hf-1').hasAttribute('maxlength')], ['Short summary', false]);
  var sel = q(b, '#hf-2');
  eq('b: select', [sel.tagName, sel.options.length, sel.options[0].value, sel.options[0].textContent, sel.hasAttribute('required'), sel.hasAttribute('placeholder')],
    ['SELECT', 4, '', 'Choose…', true, false]);
  var radios = q(b, '#hf-3-0').parentNode.parentNode.parentNode;
  eq('b: radio group', [radios.tagName, radios.getAttribute('role'), radios.getAttribute('aria-required'), qa(radios, 'input[type=radio]').length, q(radios, 'legend').textContent],
    ['FIELDSET', 'radiogroup', 'true', 3, 'How urgent is it?*']);
  eq('b: radio names', qa(radios, 'input').map(function (r) { return r.getAttribute('name'); }), ['f-priority', 'f-priority', 'f-priority']);
  var multi = q(b, '#hf-4-0').parentNode.parentNode.parentNode;
  eq('b: checkbox group', [multi.tagName, multi.hasAttribute('role'), qa(multi, 'input[type=checkbox]').length], ['FIELDSET', false, 3]);
  // no inputmode: the iPhone number pads have no minus key and may show the wrong decimal separator
  eq('b: number/integer', [q(b, '#hf-7').getAttribute('type'), q(b, '#hf-7').getAttribute('inputmode'), q(b, '#hf-8').getAttribute('type'), q(b, '#hf-8').getAttribute('inputmode')], ['text', null, 'text', null]);
  eq('b: date/datetime', [q(b, '#hf-5').getAttribute('type'), q(b, '#hf-6').getAttribute('type')], ['date', 'datetime-local']);
  eq('b: url/tel', [q(b, '#hf-9').getAttribute('type'), q(b, '#hf-10').getAttribute('type')], ['url', 'tel']);
  eq('b: single checkbox', [q(b, '#hf-13').getAttribute('type'), q(b, '#hf-13').hasAttribute('required'), q(b, 'label[for=hf-13]').textContent], ['checkbox', true, 'I agree to the terms*']);
  eq('b: files', [q(b, '#hf-files').getAttribute('type'), q(b, '#hf-files').hasAttribute('multiple'), q(b, 'label[for=hf-files]').textContent, q(b, '#hf-files-help').textContent],
    ['file', true, 'Screenshots', 'Up to 2 files, 10 MB each.']);
  eq('b: captcha placeholder in preview', [q(b, '.hf-captcha-placeholder') !== null, mountB.querySelector('[data-hf-captcha]')], [true, null]);
  eq('b: submit label', q(b, 'button[type=submit]').textContent, 'Send request');

  submit(b);
  eq('b: all required errors', summaryTexts(b), ['Email address: Fill in this field.', 'Subject: Fill in this field.', 'Product: Fill in this field.',
    'How urgent is it?: Fill in this field.', 'What happened?: Fill in this field.', 'I agree to the terms: Select this box to continue.']);
  eq('b: group invalid state', [radios.getAttribute('aria-invalid'), radios.getAttribute('aria-describedby')], ['true', 'hf-3-error']);
  // wrong formats
  fillRich(b);
  typeIn(q(b, '#hf-7'), 'abc');
  typeIn(q(b, '#hf-9'), 'ftp://x');
  submit(b);
  eq('b: format errors', summaryTexts(b), ['Amount: Enter a number, such as 1500 or 12.5.', 'Page address: Enter a web address that starts with https://.']);
  // English forms read a comma as a thousands separator, so "12,5" is not a number there
  typeIn(q(b, '#hf-7'), '12,5');
  submit(b);
  eq('b: comma decimal refused in English', summaryTexts(b)[0], 'Amount: Enter a number, such as 1500 or 12.5.');
  typeIn(q(b, '#hf-7'), '12.5');
  typeIn(q(b, '#hf-9'), 'https://example.com/login');
  eq('b: summary cleared', visible(q(b, '.hf-summary')), false);
  submit(b);
  var preB = qa(b, '.hf-preview pre').map(function (p) { return p.textContent; });
  var envB = JSON.parse(preB[2]);
  eq('b: summary', preB[0], 'Login fails');
  ok('b: description escapes markdown and mentions', preB[1].indexOf('\\*bold\\*') >= 0 && preB[1].indexOf('@\u200Badmin') >= 0, preB[1]);
  eq('b: number normalised', envB.d.amount, '12.5');
  ok('b: datetime has offset', /^2026-12-31T14:30[+-]\d\d:\d\d$/.test(envB.d.call_at), envB.d.call_at);
  eq('b: values', [envB.d.product, envB.d.priority, envB.d.platforms, envB.d.happened_on, envB.d.users, envB.d.terms, envB.d.vip],
    ['API', 'High', ['Windows', 'Linux'], '2026-12-01', '42', true, undefined]);
  eq('b: envelope meta', [envB.f, envB.r], ['rich-form', 4]);
  ctlB.destroy();

  // ---------------------------------------------------------------- (c) rich form, real sending
  window.__storage.removeItem('hf-draft:0f8fad5b-d9cb-469f-a165-70867728950e:rich-form:4');
  var mountC = newMount();
  var ctlC = hfRunForm(FormCore, richConfig({}), mountC);
  var c = mountC.shadowRoot;
  ok('c: dark scheme in customer page', q(c, 'style').textContent.indexOf('@media (prefers-color-scheme:dark){:host(:not([data-hf-theme="light"])) .hf{') >= 0);
  fillRich(c);
  window.__runTimers();
  var draft = JSON.parse(window.__storage.getItem('hf-draft:0f8fad5b-d9cb-469f-a165-70867728950e:rich-form:4') || 'null');
  eq('c: draft saved', draft && [draft.email, draft.priority, draft.platforms, draft.terms, draft.call_at], ['jane@example.com', 'High', ['Windows', 'Linux'], true, '2026-12-31T14:30']);

  // re-render restores the draft
  ctlC.destroy();
  eq('c: destroy keeps draft', window.__storage.getItem('hf-draft:0f8fad5b-d9cb-469f-a165-70867728950e:rich-form:4') !== null, true);
  ctlC = hfRunForm(FormCore, richConfig({}), mountC);
  c = mountC.shadowRoot;
  eq('c: draft restored', [q(c, '#hf-0').value, q(c, '#hf-2').value, q(c, '#hf-3-2').checked, q(c, '#hf-4-2').checked, q(c, '#hf-13').checked, q(c, '#hf-6').value],
    ['jane@example.com', 'API', true, true, true, '2026-12-31T14:30']);

  // success with id; busy state while waiting
  window.__fetchLog = [];
  window.__fetchPlan = { kind: 'status', status: 200, body: '{"idReadable":"HELP-108"}' };
  q(c, '.hf-hp input').value = 'bot was here';
  window.__advance(FormCore.LIMITS.minFillMs + 500);
  fire(q(c, 'form'), 'submit');
  var button = q(c, 'button[type=submit]');
  eq('c: busy', [button.textContent, button.getAttribute('aria-busy'), button.hasAttribute('disabled'), q(c, '.hf-status').textContent], ['Sending…', 'true', false, 'Sending…']);
  fire(q(c, 'form'), 'submit');
  eq('c: double submit ignored', window.__fetchLog.length, 1);
  window.__drain();
  var sent = lastBody();
  eq('c: request', [sent.name, sent.url, sent.mode, sent.credentials], ['feedbackForm',
    'https://example.invalid/api/feedbackForms/0f8fad5b-d9cb-469f-a165-70867728950e/submit?fields=idReadable', 'cors', 'omit']);
  eq('c: body keys', Object.keys(sent.json).sort(), ['articleViews', 'description', 'email', 'fields', 'summary']);
  eq('c: body', [sent.json.email, sent.json.summary, sent.json.fields, sent.json.articleViews], ['jane@example.com', 'Login fails', [], []]);
  var envC = envelopeOf(sent.json.description);
  eq('c: envelope', [envC.f, envC.r, envC.h, envC.d.email], ['rich-form', 4, 'bot was here', 'jane@example.com']);
  ok('c: description = visible + blank line + fence', sent.json.description.indexOf('\n\n```helpdesk-form\n') > 0);
  eq('c: success', [visible(q(c, 'form')), visible(q(c, '.hf-success')), q(c, '.hf-success-message').textContent, q(c, '.hf-success-id').textContent],
    [false, true, 'Thank you. We received your request.', 'Your request number is HELP-108.']);
  eq('c: idle again', [button.textContent, button.hasAttribute('aria-busy'), q(c, '.hf-status').textContent], ['Send request', false, '']);
  eq('c: draft removed', window.__storage.getItem('hf-draft:0f8fad5b-d9cb-469f-a165-70867728950e:rich-form:4'), null);
  window.__runTimers();
  eq('c: draft not re-saved by a pending timer', window.__storage.getItem('hf-draft:0f8fad5b-d9cb-469f-a165-70867728950e:rich-form:4'), null);
  var sentBefore = window.__fetchLog.length;
  window.__advance(FormCore.LIMITS.minFillMs + 500);
  fire(q(c, 'form'), 'submit');
  window.__runTimers();
  eq('c: hidden form after success is not sent again', [window.__fetchLog.length, visible(q(c, '.hf-success'))], [sentBefore, true]);
  fire(q(c, '.hf-success button'), 'click');
  eq('c: send another resets', [visible(q(c, 'form')), visible(q(c, '.hf-success')), q(c, '#hf-0').value, q(c, '#hf-13').checked, q(c, '.hf-hp input').value],
    [true, false, '', false, '']);

  function attempt(plan, cors) {
    window.__fetchPlan = plan;
    fillRich(c);
    var before = window.__fetchLog.length;
    submit(c);
    return window.__fetchLog.length - before;
  }
  eq('c: 400 HF tag sent once', attempt({ kind: 'status', status: 400, body: JSON.stringify({ error: 'bad_request', error_description: 'HF:required:subject,details,nosuch Fill in these fields: Subject, What happened?.' }) }), 1);
  eq('c: 400 HF summary message', q(c, '.hf-summary-message').textContent, 'Fill in these fields: Subject, What happened?.');
  eq('c: 400 HF fields marked', summaryTexts(c), ['Subject: Fill in this field.', 'What happened?: Fill in this field.']);
  eq('c: 400 HF inline', [q(c, '#hf-1-error').textContent, q(c, '#hf-1').getAttribute('aria-invalid')], ['Fill in this field.', 'true']);
  eq('c: form stays', visible(q(c, 'form')), true);
  attempt({ kind: 'status', status: 400, body: JSON.stringify({ error: 'bad_request', error_description: 'HF:invalid:priority,page Check these fields.' }) });
  eq('c: 400 invalid wording', summaryTexts(c), ['How urgent is it?: Choose one of the options.', 'Page address: Enter a web address that starts with https://.']);
  attempt({ kind: 'status', status: 400, body: JSON.stringify({ error: 'bad_request', error_description: 'HF:tooFast: Wait a few seconds, then send the form again.' }) });
  eq('c: 400 without keys', [q(c, '.hf-summary-message').textContent, summaryTexts(c).length, visible(q(c, '.hf-summary-title'))], ['Wait a few seconds, then send the form again.', 0, false]);
  attempt({ kind: 'status', status: 400, body: '{"error":"invalid_properties"}' });
  eq('c: other 400', q(c, '.hf-summary-message').textContent, FormCore.t('en', 'server'));
  attempt({ kind: 'status', status: 404, body: '' });
  eq('c: 404', q(c, '.hf-summary-message').textContent, FormCore.t('en', 'unavailable'));
  attempt({ kind: 'status', status: 500, body: '{"error":"server_error","error_description":"reCAPTCHA keys are not configured"}' });
  eq('c: 500 recaptcha', q(c, '.hf-summary-message').textContent, FormCore.t('en', 'captchaSetup'));
  attempt({ kind: 'status', status: 500, body: 'boom' });
  eq('c: 500 other', q(c, '.hf-summary-message').textContent, FormCore.t('en', 'server'));
  attempt({ kind: 'status', status: 429, body: '' });
  eq('c: 429', q(c, '.hf-summary-message').textContent, FormCore.t('en', 'server'));
  // the online form no longer takes attachments, but this page still offers them
  attempt({ kind: 'status', status: 403, body: '{"error":"Forbidden","error_description":"Attachments not allowed"}' });
  eq('c: 403 attachments', [q(c, '.hf-summary-message').textContent, q(c, '#hf-files-error').textContent, q(c, '#hf-files').getAttribute('aria-invalid'), visible(q(c, 'form'))],
    [FormCore.t('en', 'filesRefused'), FormCore.t('en', 'filesRefused'), 'true', true]);
  attempt({ kind: 'status', status: 403, body: '{"error":"Forbidden"}' });
  eq('c: 403 other', [q(c, '.hf-summary-message').textContent, visible(q(c, '#hf-files-error'))], [FormCore.t('en', 'server'), false]);
  eq('c: files message in Turkish', FormCore.t('tr', 'filesRefused'), 'Bu form şu anda dosya eki kabul etmiyor. Formu dosya eklemeden tekrar gönderin.');
  eq('c: TypeError in cors mode sent once', attempt({ kind: 'typeerror' }), 1);
  eq('c: TypeError in cors mode', q(c, '.hf-summary-message').textContent, FormCore.t('en', 'unconfirmed'));
  eq('c: success with unreadable body', attempt({ kind: 'status', status: 200, body: 'not json' }), 1);
  eq('c: success without id', [visible(q(c, '.hf-success')), visible(q(c, '.hf-success-id'))], [true, false]);
  fire(q(c, '.hf-success button'), 'click');
  ctlC.destroy();

  // no-cors
  var mountD = newMount();
  var ctlD = hfRunForm(FormCore, richConfig({ cors: false }), mountD);
  c = mountD.shadowRoot;
  attempt({ kind: 'opaque' });
  eq('d: no-cors mode', lastBody().mode, 'no-cors');
  eq('d: opaque = sent, not confirmed', [visible(q(c, 'form')), visible(q(c, '.hf-success')), visible(q(c, '.hf-success-id')), q(c, '.hf-success').className, q(c, '.hf-success-message').textContent],
    [false, true, false, 'hf-success hf-unconfirmed', FormCore.t('en', 'sentUnconfirmed')]);
  fire(q(c, '.hf-success button'), 'click');
  attempt({ kind: 'typeerror' });
  eq('d: no-cors TypeError', q(c, '.hf-summary-message').textContent, FormCore.t('en', 'network'));
  ctlD.destroy();

  // The form's own message claims the request was received: only for an answer that could be read.
  function ownMessage(cors, plan) {
    var mount = newMount();
    var config = richConfig({ cors: cors });
    config.def = JSON.parse(JSON.stringify(config.def));
    config.def.successMessage = 'We have your request.';
    var ctl = hfRunForm(FormCore, config, mount);
    c = mount.shadowRoot;
    attempt(plan);
    var shown = [q(c, '.hf-success').className, q(c, '.hf-success-message').textContent];
    ctl.destroy();
    return shown;
  }
  eq('d: own message when confirmed', ownMessage(true, { kind: 'status', status: 200, body: '{"idReadable":"HELP-1"}' }), ['hf-success', 'We have your request.']);
  eq('d: own message not shown when unconfirmed', ownMessage(false, { kind: 'opaque' }), ['hf-success hf-unconfirmed', FormCore.t('en', 'sentUnconfirmed')]);

  // ---------------------------------------------------------------- (w) minimum fill time
  // Sent right after the form appeared (a reload that restored the draft): wait, then send with t >= minFillMs.
  window.__storage.removeItem('hf-draft:0f8fad5b-d9cb-469f-a165-70867728950e:rich-form:4');
  var mountW = newMount();
  var ctlW = hfRunForm(FormCore, richConfig({}), mountW);
  var w = mountW.shadowRoot;
  fillRich(w);
  // one file when Send is clicked (fake FileList on the input instance, as in section i)
  var fileW = q(w, '#hf-files');
  var fakeW = true;
  try {
    Object.defineProperty(fileW, 'files', { value: [{ name: 'a.png', size: 1 }], configurable: true });
  } catch (e) { fakeW = false; }
  fakeW = fakeW && fileW.files.length === 1;
  window.__fetchLog = [];
  window.__fetchPlan = { kind: 'status', status: 200, body: '{"idReadable":"HELP-9"}' };
  fire(q(w, 'form'), 'submit');
  window.__drain();
  var waitW = 0;
  for (var tidW in window.__timers) if (window.__timers.hasOwnProperty(tidW)) waitW = Math.max(waitW, window.__delays[tidW] || 0);
  var buttonW = q(w, 'button[type=submit]');
  eq('w: early send waits, busy', [window.__fetchLog.length, buttonW.textContent, buttonW.getAttribute('aria-busy'), q(w, '.hf-status').textContent],
    [0, 'Sending…', 'true', 'Sending…']);
  ok('w: waits for the rest of the minimum fill time', waitW > 1000 && waitW <= FormCore.LIMITS.minFillMs + 250, String(waitW));
  fire(q(w, 'form'), 'submit');
  window.__drain();
  eq('w: clicks while waiting are ignored', window.__fetchLog.length, 0);
  // files picked while waiting (too many, one too large) were never checked: they must not be sent
  if (fakeW) {
    Object.defineProperty(fileW, 'files', { value: [{ name: 'b.png', size: 1 }, { name: 'c.png', size: 11 * 1024 * 1024 },
      { name: 'd.png', size: 1 }], configurable: true });
    fire(fileW, 'change');
  }
  window.__advance(waitW);
  window.__runTimers();
  window.__drain();
  eq('w: sent once after the wait', window.__fetchLog.length, 1);
  if (fakeW) {
    eq('w: sends the files checked at the click', window.__fetchLog[0].opts.body.parts.map(function (p) { return p[0] + ':' + (p[2] || ''); }),
      ['feedbackForm:', 'files:a.png']);
  } else {
    log('skip  w: file tests (cannot fake FileList in this engine)');
  }
  var envW = envelopeOf(lastBody().json.description);
  ok('w: fill time is long enough', envW.t >= FormCore.LIMITS.minFillMs, String(envW.t));
  eq('w: success', [visible(q(w, '.hf-success')), q(w, '.hf-success-id').textContent], [true, 'Your request number is HELP-9.']);
  ctlW.destroy();
  // destroyed while waiting: nothing is sent, also when the timer was already due
  var mountW2 = newMount();
  var ctlW2 = hfRunForm(FormCore, richConfig({}), mountW2);
  fillRich(mountW2.shadowRoot);
  fire(q(mountW2.shadowRoot, 'form'), 'submit');
  var dueW = [];
  for (var tidW2 in window.__timers) {
    if (window.__timers.hasOwnProperty(tidW2) && window.__delays[tidW2] > 1000) dueW.push(window.__timers[tidW2]);
  }
  ctlW2.destroy();
  eq('w: destroy clears the wait', [dueW.length, Object.keys(window.__timers).length], [1, 0]);
  dueW.forEach(function (fn) { fn(); });
  window.__drain();
  eq('w: destroyed while waiting never sends', window.__fetchLog.length, 1);
  window.__storage.removeItem('hf-draft:0f8fad5b-d9cb-469f-a165-70867728950e:rich-form:4');

  // ---------------------------------------------------------------- (m) no language of its own: that of the browser
  var autoDef = FormCore.normalizeDefinition({ title: 'T', locale: 'auto', fields: FormCore.newDefinition('en').fields }).def;
  var autoForm = function (language) {
    var mount = newMount();
    var ctl = hfRunForm(FormCore, { v: 1, base: '', carrier: '', form: 'auto', rev: 1, def: FormCore.publicDefinition(autoDef),
      captchaSiteKey: '', cors: false, preview: true, language: language }, mount);
    var r = mount.shadowRoot;
    typeIn(q(r, '#hf-0'), 'a@b.co');
    typeIn(q(r, '#hf-1'), 'Hi');
    submit(r);
    var result = [q(r, '.hf').getAttribute('lang'), q(r, 'button[type=submit]').textContent, JSON.parse(qa(r, '.hf-preview pre')[2].textContent).l];
    ctl.destroy();
    window.__storage.removeItem('hf-draft::auto:1');
    return result;
  };
  eq('m: the language of the preview', autoForm('de'), ['de', 'Senden', 'de']);
  var own = FormCore.languageOf(navigator.language || navigator.browserLanguage) || 'en';
  eq('m: the language of the browser', autoForm(undefined), [own, FormCore.t(own, 'send'), own]);

  // ---------------------------------------------------------------- (o) fields with the names of form properties, two forms on one page
  var oddDef = FormCore.normalizeDefinition({ title: 'T', locale: 'en', fields: FormCore.newDefinition('en').fields.concat(['hidden', 'reset', 'submit', 'elements'].map(function (key) {
    return { key: key, label: key, input: 'text', target: { kind: 'line' } };
  })) });
  eq('o: definition valid', oddDef.errors, []);
  var oddForm = function (carrier) {
    var mount = newMount();
    return { ctl: hfRunForm(FormCore, { v: 1, base: '', carrier: carrier, form: 'odd', rev: 1, def: FormCore.publicDefinition(oddDef.def), captchaSiteKey: '', cors: false, preview: true }, mount), r: mount.shadowRoot };
  };
  var oddA = oddForm('a');
  typeIn(q(oddA.r, '#hf-0'), 'a@b.co');
  typeIn(q(oddA.r, '#hf-1'), 'Secret');
  submit(oddA.r);
  eq('o: a field called "hidden" does not stop the form', JSON.parse(qa(oddA.r, '.hf-preview pre')[2].textContent).d.subject, 'Secret');
  eq('o: names of controls never hide properties of the form', qa(oddA.r, '.hf-form [name]').every(function (c) { return c.getAttribute('name').indexOf('-') > 0; }), true);
  oddA.ctl.destroy();

  // ---------------------------------------------------------------- (n) Turkish numbers: canonical in the envelope
  var trDef = FormCore.normalizeDefinition({ title: 'Tutar', locale: 'tr', fields: [
    { key: 'email', label: 'E-posta', input: 'email', required: true, target: { kind: 'email' } },
    { key: 's', label: 'Konu', input: 'text', required: true, target: { kind: 'summary' } },
    { key: 'amount', label: 'Tutar', input: 'number', target: { kind: 'field', id: '1-2', name: 'Amount', type: 'float' } }] });
  eq('n: definition valid', trDef.errors, []);
  trDef = trDef.def;
  var mountN = newMount();
  var ctlN = hfRunForm(FormCore, { v: 1, base: '', carrier: '', form: 'tutar', rev: 1, def: FormCore.publicDefinition(trDef),
    captchaSiteKey: '', cors: false, preview: true }, mountN);
  var nR = mountN.shadowRoot;
  typeIn(q(nR, '#hf-0'), 'a@b.co');
  typeIn(q(nR, '#hf-1'), 'Fatura');
  typeIn(q(nR, '#hf-2'), '2,750');
  submit(nR);
  var envN = JSON.parse(qa(nR, '.hf-preview pre')[2].textContent);
  eq('n: envelope number is canonical', envN.d.amount, '2.750');
  var srvN = FormCore.validateSubmission(trDef, envN.d, { strictKeys: true, canonical: true });
  eq('n: server reads it as 2.75', [srvN.errors, srvN.values.amount, parseFloat(srvN.values.amount)], [[], '2.750', 2.75]);
  ctlN.destroy();
  eq('n: client and server agree', ['2,750', '0,125', '-1,250', '1.500,25', '12,5', '1.500', '42'].map(function (typed) {
    var client = FormCore.validateSubmission(trDef, { email: 'a@b.co', s: 'x', amount: typed }).values.amount;
    var server = FormCore.validateSubmission(trDef, { email: 'a@b.co', s: 'x', amount: client }, { strictKeys: true, canonical: true }).values.amount;
    return typed + '>' + client + '>' + server;
  }), ['2,750>2.750>2.750', '0,125>0.125>0.125', '-1,250>-1.250>-1.250', '1.500,25>1500.25>1500.25', '12,5>12.5>12.5', '1.500>1500>1500', '42>42>42']);
  eq('n: canonical refuses typed forms', ['1.500,5', '12,5', '1,500', '1 500'].map(function (typed) {
    return FormCore.validateSubmission(trDef, { email: 'a@b.co', s: 'x', amount: typed }, { canonical: true })
      .errors.map(function (e) { return e.key + ':' + e.code; }).join();
  }), ['amount:number', 'amount:number', 'amount:number', 'amount:number']);
  eq('n: message catalogue has the same keys in en and tr', Object.keys(FormCore.MESSAGES.en).sort(), Object.keys(FormCore.MESSAGES.tr).sort());

  // ---------------------------------------------------------------- CAPTCHA
  var calls = { render: [], reset: 0, token: '' };
  window.grecaptcha = {
    render: function (host, opts) { calls.render.push([host.getAttribute('slot'), opts.sitekey, opts.theme]); return 0; },
    getResponse: function () { return calls.token; },
    reset: function () { calls.reset++; }
  };
  var mountE = newMount();
  var ctlE = hfRunForm(FormCore, richConfig({ captchaSiteKey: 'site-key-123' }), mountE);
  c = mountE.shadowRoot;
  var host = mountE.querySelector('[data-hf-captcha]');
  eq('e: host in light DOM', [host !== null, host && host.parentNode === mountE, host && host.getAttribute('slot')], [true, true, 'hf-captcha']);
  eq('e: slot in shadow', q(c, 'slot').getAttribute('name'), 'hf-captcha');
  eq('e: rendered', calls.render, [['hf-captcha', 'site-key-123', 'light']]);
  var count = attempt({ kind: 'status', status: 200, body: '{}' });
  eq('e: empty token blocks sending', [count, q(c, '.hf-summary-message').textContent, q(c, '#hf-captcha-error').textContent],
    [0, FormCore.t('en', 'captcha'), FormCore.t('en', 'captcha')]);
  calls.token = 'token-abc';
  count = attempt({ kind: 'status', status: 404, body: '' });
  eq('e: token sent', [count, lastBody().json.captchaToken], [1, 'token-abc']);
  eq('e: reset after failure', calls.reset, 1);
  ctlE.destroy();
  eq('e: destroy removes host', mountE.querySelector('[data-hf-captcha]'), null);
  // script loading path
  window.grecaptcha = undefined;
  var appended = [];
  document.head.appendChild = function (node) { appended.push(node); return node; };
  var mountF = newMount();
  var ctlF = hfRunForm(FormCore, richConfig({ captchaSiteKey: 'site-key-456' }), mountF);
  var mountG = newMount();
  var ctlG = hfRunForm(FormCore, richConfig({ captchaSiteKey: 'site-key-456', form: 'other-form' }), mountG);
  delete document.head.appendChild;
  var scripts = appended.filter(function (s) { return (s.getAttribute('src') || '').indexOf('recaptcha') >= 0; });
  eq('f: one script for two forms', scripts.map(function (s) { return s.getAttribute('src'); }),
    ['https://www.google.com/recaptcha/api.js?render=explicit&onload=hfRecaptchaOnload&hl=en']);
  eq('f: queue', window.hfRecaptchaOnload.queue.length, 2);
  ctlG.destroy();
  eq('f: destroyed form leaves the queue', window.hfRecaptchaOnload.queue.length, 1);
  calls.render = [];
  window.grecaptcha = { render: function (h, o) { calls.render.push(o.sitekey); return 7; }, getResponse: function () { return ''; }, reset: function () {} };
  window.hfRecaptchaOnload();
  eq('f: onload renders', calls.render, ['site-key-456']);
  ctlF.destroy();

  // ---------------------------------------------------------------- edge cases
  window.grecaptcha = undefined;
  var mountH = newMount();
  window.__storage.setItem('hf-draft:0f8fad5b-d9cb-469f-a165-70867728950e:rich-form:4', JSON.stringify({ product: 'Not an option', priority: ['High', 'Low'], email: 42, terms: 'yes', subject: 'Kept' }));
  var ctlH = hfRunForm(FormCore, richConfig({}), mountH);
  var h = mountH.shadowRoot;
  eq('h: tampered draft ignored safely', [q(h, '#hf-2').value, q(h, '#hf-3-0').checked, q(h, '#hf-3-2').checked, q(h, '#hf-0').value, q(h, '#hf-13').checked, q(h, '#hf-1').value],
    ['', false, false, '', false, 'Kept']);
  // second run on the same mount reuses the shadow root
  var ctlH2 = hfRunForm(FormCore, richConfig({}), mountH);
  eq('h: re-render replaces content', [mountH.shadowRoot === h, qa(h, '.hf').length, qa(h, 'style').length], [true, 1, 1]);
  ctlH.destroy();
  eq('h: destroying the older run keeps the newer form', qa(h, '.hf').length, 1);
  ctlH2.destroy();
  eq('h: destroying the newer run empties the root', h.childNodes.length, 0);
  window.__storage.removeItem('hf-draft:0f8fad5b-d9cb-469f-a165-70867728950e:rich-form:4');

  var mountI = newMount();
  var ctlI = hfRunForm(FormCore, richConfig({}), mountI);
  var iR = mountI.shadowRoot;
  submit(iR);
  var link = q(iR, '.hf-summary-list a');
  var clickEv = document.createEvent('MouseEvent');
  clickEv.initMouseEvent('click', true, true, window, 1, 0, 0, 0, 0, false, false, false, false, 0, null);
  var notPrevented = link.dispatchEvent(clickEv);
  eq('i: summary link handled in script', [link.getAttribute('data-hf-link'), notPrevented], ['0', false]);
  // server error on a field that also fails locally uses the local message
  fillRich(iR);
  typeIn(q(iR, '#hf-11'), '');
  typeIn(q(iR, '#hf-0'), 'jane@example.com');
  window.__fetchPlan = { kind: 'status', status: 400, body: JSON.stringify({ error_description: 'HF:email:email Enter a valid email address.' }) };
  typeIn(q(iR, '#hf-11'), 'Text');
  submit(iR);
  eq('i: email code wording', summaryTexts(iR), ['Email address: Enter an email address like name@example.com.']);
  // files: fake FileList on the input instance
  var fileInput = q(iR, '#hf-files');
  var canFake = true;
  try {
    Object.defineProperty(fileInput, 'files', { value: [{ name: 'a.png', size: 100 }, { name: 'b.png', size: 11 * 1024 * 1024 }], configurable: true });
  } catch (e) { canFake = false; }
  if (canFake && fileInput.files.length === 2) {
    fire(fileInput, 'change');
    eq('i: file too large on change', [q(iR, '#hf-files-error').textContent, fileInput.getAttribute('aria-invalid')], ['b.png is larger than 10 MB.', 'true']);
    Object.defineProperty(fileInput, 'files', { value: [{ name: 'a.png', size: 1 }, { name: 'b.png', size: 1 }, { name: 'c.png', size: 1 }], configurable: true });
    var before2 = window.__fetchLog.length;
    submit(iR);
    eq('i: too many files blocks sending', [window.__fetchLog.length - before2, summaryTexts(iR)], [0, ['Screenshots: Attach 2 files or fewer.']]);
    Object.defineProperty(fileInput, 'files', { value: [{ name: 'a.png', size: 1 }], configurable: true });
    fire(fileInput, 'change');
    eq('i: fixed files clear the summary', visible(q(iR, '.hf-summary')), false);
    window.__fetchPlan = { kind: 'status', status: 200, body: '{"idReadable":"HELP-2"}' };
    submit(iR);
    var parts = window.__fetchLog[window.__fetchLog.length - 1].opts.body.parts;
    eq('i: files sent as parts', parts.map(function (p) { return p[0] + ':' + (p[2] || ''); }), ['feedbackForm:', 'files:a.png']);
  } else {
    log('skip  file tests (cannot fake FileList in this engine)');
  }
  ctlI.destroy();

  var mountOne = newMount();
  var oneFile = richConfig({});
  oneFile.def.attachments.maxFiles = 1;
  var ctlOne = hfRunForm(FormCore, oneFile, mountOne);
  eq('i: one file', [q(mountOne.shadowRoot, '#hf-files').hasAttribute('multiple'), q(mountOne.shadowRoot, '#hf-files-help').textContent], [false, 'One file, up to 10 MB.']);
  ctlOne.destroy();

  var mountJ = newMount();
  var ctlJ = hfRunForm(FormCore, richConfig({ base: 'javascript:alert(1)' }), mountJ);
  var before3 = window.__fetchLog.length;
  fillRich(mountJ.shadowRoot);
  submit(mountJ.shadowRoot);
  eq('j: unusable base never fetches', [window.__fetchLog.length - before3, q(mountJ.shadowRoot, '.hf-summary-message').textContent], [0, FormCore.t('en', 'unavailable')]);
  ctlJ.destroy();
  var threwJ = '';
  try { hfRunForm(FormCore, { def: null }, newMount()); } catch (e) { threwJ = e.message; }
  ok('j: missing def throws', threwJ.indexOf('hfRunForm') === 0);

  // ---------------------------------------------------------------- embed.js
  var threw = function (fn) { try { fn(); return ''; } catch (e) { return e.message; } };
  var good = { base: 'https://acme.youtrack.cloud/', carrierUuid: '0F8FAD5B-D9CB-469F-A165-70867728950E', formKey: 'rich-form', rev: 4, def: RICH.def, captchaSiteKey: '', cors: true };
  var cfg = buildConfig(good);
  eq('embed: config', [cfg.v, cfg.base, cfg.carrier, cfg.form, cfg.rev, cfg.cors, cfg.preview, cfg.def.fields[2].target], [1, 'https://acme.youtrack.cloud',
    '0f8fad5b-d9cb-469f-a165-70867728950e', 'rich-form', 4, true, false, { kind: 'field' }]);
  ok('embed: no field names or tag stamps leak', JSON.stringify(cfg).indexOf('Subsystem') < 0 && JSON.stringify(cfg).indexOf('TagStamp') < 0 && JSON.stringify(cfg).indexOf('82-1') < 0);
  function bad(changes) { var o = {}; for (var k in good) o[k] = good[k]; for (var j in changes) o[j] = changes[j]; return threw(function () { buildConfig(o); }); }
  ok('embed: rejects javascript: base', bad({ base: 'javascript:alert(1)' }));
  ok('embed: rejects user info', bad({ base: 'https://user@evil.example' }));
  ok('embed: rejects quote in base', bad({ base: 'https://a.example/"><script>' }));
  ok('embed: rejects bad uuid', bad({ carrierUuid: 'x"><' }));
  ok('embed: rejects bad key', bad({ formKey: 'a"b' }));
  ok('embed: rejects bad rev', bad({ rev: 0 }));
  ok('embed: rejects bad site key', bad({ captchaSiteKey: 'a b' }));
  eq('embed: base path kept', buildConfig({ base: 'https://example.com/youtrack/', carrierUuid: good.carrierUuid, formKey: 'x1', rev: 1, def: RICH.def }).base, 'https://example.com/youtrack');

  var evilDef = JSON.parse(JSON.stringify(RICH.def));
  evilDef.title = 'Evil --> <\/script><script>alert(1)<\/script> \u2028 Şş';
  evilDef.fields[1].label = '</script><!-- \u2029';
  var evil = buildConfig({ base: good.base, carrierUuid: good.carrierUuid, formKey: 'rich-form', rev: 4, def: evilDef });
  var previewCfg = {}; for (var pk in evil) previewCfg[pk] = evil[pk]; previewCfg.preview = true;
  ok('embed: snippet always sends', buildSnippet(previewCfg).indexOf('"preview":false') > 0 && buildSnippet(previewCfg).indexOf('"preview":true') < 0);
  var snippet = buildSnippet(evil);
  var firstLine = snippet.split('\n')[0];
  ok('embed: comment is safe', firstLine.indexOf('<!-- ') === 0 && firstLine.slice(5, -4).indexOf('--') < 0 && firstLine.slice(5, -4).indexOf('>') < 0, firstLine);
  eq('embed: one script element', [snippet.split('\n<script>\n').length - 1, snippet.split('</script>').length - 1, snippet.split('<!--').length - 1], [1, 1, 1]);
  ok('embed: script is ASCII', !/[^\u0000-\u007f]/.test(snippet.slice(snippet.indexOf('<script>'))));
  ok('embed: mount div', snippet.indexOf('<div id="hf-form-rich-form"></div>\n<script>') > 0);
  var scriptText = snippet.slice(snippet.indexOf('<script>') + 8, snippet.lastIndexOf('</script>'));
  ok('embed: no <!-- in script', scriptText.indexOf('<!--') < 0);
  var parsedOk = threw(function () { new Function(scriptText); });
  eq('embed: script parses', parsedOk, '');

  // run the snippet twice (same form pasted twice) and check globals
  var before = {};
  for (var key in window) before[key] = true;
  var holder = document.createElement('div');
  document.body.appendChild(holder);
  var m1 = document.createElement('div'); m1.id = 'hf-form-rich-form'; holder.appendChild(m1);
  var m2 = document.createElement('div'); m2.id = 'hf-form-rich-form'; holder.appendChild(m2);
  (1, eval)(scriptText);
  (1, eval)(scriptText);
  var added = [];
  for (var key2 in window) if (!before[key2]) added.push(key2);
  eq('embed: snippet adds no globals', added, []);
  eq('embed: both mounts rendered', [m1.hasAttribute('data-hf-started'), m2.hasAttribute('data-hf-started'),
    m1.shadowRoot && q(m1.shadowRoot, 'h2').textContent, m2.shadowRoot && q(m2.shadowRoot, '#hf-1') !== null], [true, true, FormCore.normalizeDefinition(evilDef).def.title, true]);
  eq('embed: label text intact', q(m1.shadowRoot, 'label[for=hf-1]').textContent, FormCore.normalizeDefinition(evilDef).def.fields[1].label + '*');

  var page = buildPage(buildConfig({ base: good.base, carrierUuid: good.carrierUuid, formKey: 'rich-form', rev: 4, def: RICH.def, captchaSiteKey: 'site-key-123' }));
  ok('page: doctype + lang', page.indexOf('<!DOCTYPE html>\n<html lang="en">') === 0);
  ok('page: title escaped', page.indexOf('<title>Report a problem &lt;b&gt;&amp;</title>') > 0);
  ok('page: viewport', page.indexOf('<meta name="viewport" content="width=device-width, initial-scale=1">') > 0);
  var csp = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(page);
  eq('page: csp', csp && csp[1], "default-src 'none'; script-src 'unsafe-inline' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/; " +
    "style-src 'unsafe-inline'; connect-src https://acme.youtrack.cloud https://www.google.com/recaptcha/; " +
    "frame-src https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/; base-uri 'none'; form-action 'none'");
  ok('page: contains the snippet', page.indexOf('<main>\n<!-- Custom Helpdesk Forms: Report a problem b& (version 4) -->\n<div id="hf-form-rich-form"></div>') > 0, page.slice(0, 900));

  log(failures ? failures + ' FAILED' : 'ALL PASSED');
}

try {
  run();
} catch (e) {
  failures++;
  log('EXCEPTION ' + (e && (e.stack || e.message || e.description)) + ' ' + String(e));
  log(failures + ' FAILED');
}
document.getElementById('out').value = out.join('\n');
