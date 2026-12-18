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
 * Custom Helpdesk Forms – the helpdesk form that people fill in (classic script; declares one global, hfRunForm).
 *
 * The builder copies hfRunForm.toString() into the snippet and the standalone page that customers put on their own
 * website, next to the source of FormCore.factory. So hfRunForm uses nothing outside its own body except its three
 * arguments and standard browser globals, and every helper is declared inside it. The code is plain ES5 so that it
 * runs in any browser a visitor may have.
 *
 *   hfRunForm(Core, config, mount) -> { destroy() }
 *     Core    the FormCore API (form-core.js)
 *     config  { v, base, carrier, form, rev, def: FormCore.publicDefinition(def), captchaSiteKey, cors, preview }
 *     mount   an element; the form is rendered into its shadow root
 *
 * Look: light, or dark when the visitor's system prefers it (not in the preview). data-hf-theme="light" or "dark" on
 * the mount fixes it. The page can also set these custom properties on the mount element:
 *   --hf-font, --hf-font-size, --hf-radius, --hf-bg, --hf-text, --hf-muted, --hf-border, --hf-line, --hf-input-bg,
 *   --hf-accent, --hf-accent-hover, --hf-accent-text, --hf-error, --hf-error-bg, --hf-success, --hf-success-bg,
 *   --hf-focus
 */
function hfRunForm(Core, config, mount) {
  'use strict';

  var MAX_FILE_BYTES = 10 * 1024 * 1024;
  var DRAFT_DELAY_MS = 400;
  var ISSUE_ID_RE = /^[A-Za-z0-9_-]{1,40}-\d{1,9}$/;
  var LOCAL_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;
  var RECAPTCHA_SRC = 'https://www.google.com/recaptcha/api.js?render=explicit&onload=hfRecaptchaOnload&hl=';
  var INPUT_TYPES = { email: 'email', tel: 'tel', url: 'url', date: 'date', datetime: 'datetime-local' };
  var PLACEHOLDER_INPUTS = ['text', 'textarea', 'email', 'tel', 'url', 'number', 'integer'];
  // Local error code that says the same as the server's 'invalid' for an input, so both read alike.
  var INVALID_CODES = { email: 'email', number: 'number', integer: 'integer', date: 'date', datetime: 'datetime',
    url: 'url', tel: 'tel', select: 'option', radio: 'option', multiselect: 'option' };
  var LIGHT = { bg: '#ffffff', text: '#1f2328', muted: '#57606a', border: '#6e7781', line: '#d0d7de',
    'input-bg': '#ffffff', accent: '#0969da', 'accent-hover': '#0757ba', 'accent-text': '#ffffff',
    error: '#cf222e', 'error-bg': '#fff5f5', success: '#1a7f37', 'success-bg': '#f0fff4', focus: '#0969da' };
  var DARK = { bg: '#0d1117', text: '#e6edf3', muted: '#9da7b3', border: '#8b949e', line: '#30363d',
    'input-bg': '#010409', accent: '#4493f8', 'accent-hover': '#79b8ff', 'accent-text': '#0d1117',
    error: '#ff7b72', 'error-bg': '#2d1214', success: '#3fb950', 'success-bg': '#0f2417', focus: '#79b8ff' };

  if (!Core || !config || !config.def || !Array.isArray(config.def.fields) || !mount) {
    throw new Error('hfRunForm: Core, config.def and mount are required.');
  }

  // a form without a language of its own speaks the one of the browser; `language` is for the preview
  var loc = config.def.locale === Core.AUTO ? config.language || browserLanguage() : Core.locale(config.def.locale);
  var def = Core.inLanguage(config.def, loc);
  var preview = config.preview === true;
  var root = mount.shadowRoot || mount.attachShadow({ mode: 'open' });
  // the online form is part of the name: two projects can have forms with the same key on one website
  var draftKey = 'hf-draft:' + (config.carrier || '') + ':' + config.form + ':' + config.rev;
  var listeners = [];
  var ctls = [];
  var byRef = Object.create(null);
  var files = null;
  var ui = {};
  var captcha = { host: null, widgetId: null, errorEl: null };
  var dirty = Object.create(null);
  var summaryItems = Object.create(null);
  var draftTimer = 0;
  var sendTimer = 0;
  var busy = false;
  var destroyed = false;
  var startedAt = Date.now();

  // ------------------------------------------------------------------ small helpers

  /** Controls are properties of their form, so a field with the key "hidden" or "reset" would replace the form's own. */
  function controlName(field) {
    return 'f-' + field.key;
  }

  function browserLanguage() {
    var tags = typeof navigator === 'undefined' ? [] : navigator.languages || [navigator.language];
    for (var i = 0; i < tags.length; i++) if (Core.languageOf(tags[i])) return Core.languageOf(tags[i]);
    return 'en';
  }

  function tx(id, params) {
    return Core.t(loc, id, params);
  }

  function has(obj, key) {
    return obj !== null && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key);
  }

  /** Creates an element. `attrs.text` becomes textContent, every other entry an attribute (true: present). */
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    var names = attrs ? Object.keys(attrs) : [];
    for (var i = 0; i < names.length; i++) {
      var value = attrs[names[i]];
      if (value === null || value === undefined || value === false) continue;
      if (names[i] === 'text') node.textContent = String(value);
      else node.setAttribute(names[i], value === true ? '' : String(value));
    }
    (children || []).forEach(function (child) {
      if (child) node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    });
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function on(target, type, handler) {
    target.addEventListener(type, handler);
    listeners.push([target, type, handler]);
  }

  function focusNode(node) {
    try {
      node.focus({ preventScroll: true });
    } catch (e) {
      // Some browsers throw when the element cannot take focus; the user can still reach it.
    }
  }

  function matches(query) {
    try {
      return window.matchMedia(query).matches;
    } catch (e) {
      return false;
    }
  }

  function reveal(node) {
    try {
      node.scrollIntoView({ block: 'center', behavior: matches('(prefers-reduced-motion: reduce)') ? 'auto' : 'smooth' });
    } catch (e) {
      // Scrolling is a convenience only.
    }
  }

  function submitLabel() {
    return def.submitLabel || tx('send');
  }

  function byKey(key) {
    for (var i = 0; i < ctls.length; i++) if (ctls[i].key === key) return ctls[i];
    return null;
  }

  // ------------------------------------------------------------------ rendering

  function render() {
    clear(root);
    removeStaleCaptchaHosts();
    ui.style = el('style', { text: styles() });
    root.appendChild(ui.style);
    var box = el('div', { 'class': 'hf', lang: loc });
    ui.box = box;
    if (def.title) box.appendChild(el('h2', { 'class': 'hf-title', id: 'hf-title', text: def.title }));
    var intro = renderIntro();
    if (intro) box.appendChild(intro);

    ui.form = el('form', { 'class': 'hf-form', novalidate: true, 'aria-labelledby': def.title ? 'hf-title' : null });
    if (def.fields.some(function (field) { return field.required; })) {
      ui.form.appendChild(el('p', { 'class': 'hf-legend', text: tx('requiredLegend') }));
    }
    ui.form.appendChild(renderSummary());
    def.fields.forEach(function (field, index) { ui.form.appendChild(renderField(field, index)); });
    ui.form.appendChild(renderHoneypot());
    if (def.attachments && def.attachments.enabled) ui.form.appendChild(renderFiles());
    if (config.captchaSiteKey) ui.form.appendChild(renderCaptcha());
    ui.button = el('button', { type: 'submit', 'class': 'hf-button', text: submitLabel() });
    ui.form.appendChild(el('div', { 'class': 'hf-actions' }, [ui.button]));
    box.appendChild(ui.form);

    ui.status = el('div', { 'class': 'hf-status', role: 'status', 'aria-live': 'polite' });
    box.appendChild(ui.status);
    if (preview) {
      ui.preview = el('div', { 'class': 'hf-preview', tabindex: '-1', hidden: true });
      box.appendChild(ui.preview);
    }
    box.appendChild(renderSuccess());
    root.appendChild(box);
  }

  function renderIntro() {
    var box = el('div', { 'class': 'hf-intro' });
    String(def.intro || '').split(/\n[ \t]*\n/).forEach(function (paragraph) {
      var text = paragraph.trim();
      if (text) box.appendChild(el('p', { text: text }));
    });
    return box.firstChild ? box : null;
  }

  function renderSummary() {
    ui.summaryTitle = el('h3', { 'class': 'hf-summary-title', text: tx('errorSummary') });
    ui.summaryMessage = el('p', { 'class': 'hf-summary-message' });
    ui.summaryList = el('ul', { 'class': 'hf-summary-list' });
    ui.summary = el('div', { 'class': 'hf-summary', role: 'alert', tabindex: '-1', hidden: true },
      [ui.summaryTitle, ui.summaryMessage, ui.summaryList]);
    return ui.summary;
  }

  /** A controller: everything the form needs to read, check and mark one input (or one group of inputs). */
  function newCtl(ref, key, label, input, id) {
    var ctl = { ref: ref, key: key, label: label, input: input, id: id, helpId: '', errorId: id + '-error',
      controls: [], target: null, wrap: null, errorEl: null, field: null };
    byRef[ref] = ctl;
    return ctl;
  }

  function renderField(field, index) {
    var input = Core.INPUTS.indexOf(field.input) >= 0 ? field.input : 'text';
    var ctl = newCtl(String(index), field.key, field.label, input, 'hf-' + index);
    ctl.field = field;
    ctls.push(ctl);
    var parts = input === 'radio' || input === 'multiselect' ? renderGroup(ctl)
      : input === 'checkbox' ? renderCheckbox(ctl) : renderSingle(ctl);
    ctl.wrap = el('div', { 'class': 'hf-field' }, parts);
    describe(ctl);
    return ctl.wrap;
  }

  /** The "*" after a label. Hidden from screen readers where the input itself says "required". */
  function requiredMark(required, spoken) {
    return required ? el('span', { 'class': 'hf-req', 'aria-hidden': spoken ? null : 'true', text: '*' }) : null;
  }

  function helpNode(ctl, text) {
    if (!text) return null;
    ctl.helpId = ctl.id + '-help';
    return el('p', { 'class': 'hf-help', id: ctl.helpId, text: text });
  }

  function errorNode(ctl) {
    ctl.errorEl = el('p', { 'class': 'hf-error', id: ctl.errorId, hidden: true });
    return ctl.errorEl;
  }

  function renderSingle(ctl) {
    var field = ctl.field;
    var label = el('label', { 'class': 'hf-label', 'for': ctl.id }, [field.label, requiredMark(field.required, false)]);
    var help = helpNode(ctl, field.help);
    var control = createControl(ctl);
    ctl.controls.push(control);
    ctl.target = control;
    return [label, help, control, errorNode(ctl)];
  }

  function createControl(ctl) {
    var field = ctl.field;
    var input = ctl.input;
    var attrs = {
      id: ctl.id, name: controlName(field), 'class': 'hf-input', 'data-hf': ctl.ref, required: field.required === true,
      placeholder: PLACEHOLDER_INPUTS.indexOf(input) >= 0 && field.placeholder ? field.placeholder : null
    };
    // No maxlength: browsers cut a pasted text at that length without a word, and half a link or log would be sent.
    // A text that is too long gets an error instead (onInput).
    if (input === 'textarea') {
      attrs.rows = 5;
      return el('textarea', attrs);
    }
    if (input === 'select') {
      var select = el('select', attrs, [el('option', { value: '', text: tx('choose') })]);
      field.options.forEach(function (option) { select.appendChild(el('option', { value: option, text: option })); });
      return select;
    }
    // Number and integer inputs get no inputmode: the iPhone number pads have no minus key, and the decimal pad shows
    // only the separator of the device's region, which may not be the one the form's locale reads.
    attrs.type = has(INPUT_TYPES, input) ? INPUT_TYPES[input] : 'text';
    if (input === 'email' || input === 'tel' || input === 'url') attrs.autocomplete = input;
    if (input === 'email' || input === 'url') {
      attrs.spellcheck = 'false';
      attrs.autocapitalize = 'none';
    }
    return el('input', attrs);
  }

  /** Radio buttons or checkboxes (multiselect) in a fieldset; the fieldset carries the description and state. */
  function renderGroup(ctl) {
    var field = ctl.field;
    var radio = ctl.input === 'radio';
    // A checkbox group has no way to say "required" to screen readers, so its "*" is read out (see the legend).
    var legend = el('legend', { 'class': 'hf-label' }, [field.label, requiredMark(field.required, !radio)]);
    var help = helpNode(ctl, field.help);
    var list = el('div', { 'class': 'hf-options' });
    field.options.forEach(function (option, i) {
      var id = ctl.id + '-' + i;
      var box = el('input', { type: radio ? 'radio' : 'checkbox', id: id, name: controlName(field), value: option,
        'data-hf': ctl.ref, required: radio && field.required === true });
      ctl.controls.push(box);
      list.appendChild(el('div', { 'class': 'hf-option' }, [box, el('label', { 'for': id, text: option })]));
    });
    ctl.target = el('fieldset', { 'class': 'hf-group', role: radio ? 'radiogroup' : null,
      'aria-required': radio && field.required ? 'true' : null }, [legend, help, list, errorNode(ctl)]);
    return [ctl.target];
  }

  function renderCheckbox(ctl) {
    var field = ctl.field;
    var box = el('input', { type: 'checkbox', id: ctl.id, name: controlName(field), value: 'true', 'data-hf': ctl.ref,
      required: field.required === true });
    ctl.controls.push(box);
    ctl.target = box;
    var label = el('label', { 'for': ctl.id }, [field.label, requiredMark(field.required, false)]);
    return [el('div', { 'class': 'hf-option' }, [box, label]), helpNode(ctl, field.help), errorNode(ctl)];
  }

  /**
   * Hidden field that people never see or reach; bots that fill every input give themselves away. Its name and label
   * mean nothing to autofill (password managers fill a field named "website" with the person's own site), and the
   * data attributes ask the common password managers to skip it. The "-" in the name keeps it apart from field keys.
   */
  function renderHoneypot() {
    ui.honeypot = el('input', { type: 'text', id: 'hf-hp', name: 'hf-' + Core.randomId(8), tabindex: '-1',
      autocomplete: 'off', 'aria-hidden': 'true', 'data-lpignore': 'true', 'data-1p-ignore': 'true',
      'data-bwignore': 'true', 'data-form-type': 'other' });
    return el('div', { 'class': 'hf-hp', 'aria-hidden': 'true' },
      [el('label', { 'for': 'hf-hp', text: tx('leaveEmpty') }), ui.honeypot]);
  }

  function renderFiles() {
    var att = def.attachments;
    files = newCtl('files', '#files', att.label || tx('files'), 'file', 'hf-files');
    var label = el('label', { 'class': 'hf-label', 'for': files.id, text: files.label });
    var help = helpNode(files, tx(att.maxFiles === 1 ? 'fileHint' : 'filesHint', { n: att.maxFiles }));
    var input = el('input', { type: 'file', id: files.id, name: 'files', multiple: att.maxFiles > 1, 'class': 'hf-file',
      'data-hf': files.ref });
    files.controls.push(input);
    files.target = input;
    files.wrap = el('div', { 'class': 'hf-field' }, [label, help, input, errorNode(files)]);
    describe(files);
    return files.wrap;
  }

  /**
   * reCAPTCHA does not work inside a shadow root, so its container is a light DOM child of the mount, shown at this
   * place through a <slot>. The preview never loads it.
   */
  function renderCaptcha() {
    var box = el('div', { 'class': 'hf-captcha' });
    if (preview) {
      box.appendChild(el('div', { 'class': 'hf-captcha-placeholder', text: 'reCAPTCHA' }));
      return box;
    }
    captcha.host = el('div', { slot: 'hf-captcha', 'data-hf-captcha': true });
    mount.appendChild(captcha.host);
    captcha.errorEl = el('p', { 'class': 'hf-error', id: 'hf-captcha-error', hidden: true });
    box.appendChild(el('slot', { name: 'hf-captcha' }));
    box.appendChild(captcha.errorEl);
    return box;
  }

  function removeStaleCaptchaHosts() {
    Array.prototype.slice.call(mount.children || []).forEach(function (child) {
      if (child.hasAttribute('data-hf-captcha')) mount.removeChild(child);
    });
  }

  function renderSuccess() {
    ui.successMessage = el('p', { 'class': 'hf-success-message' });
    ui.successId = el('p', { 'class': 'hf-success-id', hidden: true });
    ui.again = el('button', { type: 'button', 'class': 'hf-button hf-secondary', text: tx('sendAnother') });
    ui.success = el('div', { 'class': 'hf-success', tabindex: '-1', hidden: true },
      [ui.successMessage, ui.successId, ui.again]);
    return ui.success;
  }

  // ------------------------------------------------------------------ values

  function rawValue(ctl) {
    var controls = ctl.controls;
    if (ctl.input === 'checkbox') return controls[0].checked;
    if (ctl.input === 'multiselect') {
      return controls.filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
    }
    if (ctl.input === 'radio') {
      for (var i = 0; i < controls.length; i++) if (controls[i].checked) return controls[i].value;
      return '';
    }
    return controls[0].value;
  }

  /** What goes to validation: date and time as ISO with the browser's offset; a date the browser cannot read is '?'. */
  function submittedValue(ctl) {
    var control = ctl.controls[0];
    if ((ctl.input === 'date' || ctl.input === 'datetime') && control.validity && control.validity.badInput) return '?';
    return ctl.input === 'datetime' ? toIsoDatetime(control.value) : rawValue(ctl);
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  /** '2026-12-31T14:30' (local time) -> '2026-12-31T14:30+03:00'. Anything else is returned for validation to reject. */
  function toIsoDatetime(value) {
    var m = LOCAL_DATETIME_RE.exec(value || '');
    if (!m) return value || '';
    var local = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    if (isNaN(local.getTime())) return value;
    var offset = -Math.round(local.getTimezoneOffset());
    var abs = Math.abs(offset);
    return m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + (m[6] ? ':' + m[6] : '') +
      (offset < 0 ? '-' : '+') + pad2(Math.floor(abs / 60)) + ':' + pad2(abs % 60);
  }

  function collect() {
    var data = {};
    ctls.forEach(function (ctl) { data[ctl.key] = submittedValue(ctl); });
    return data;
  }

  function selectedFiles() {
    var list = files ? files.controls[0].files || [] : [];
    return Array.prototype.slice.call(list);
  }

  // ------------------------------------------------------------------ validation and messages

  function validate() {
    return Core.validateSubmission(def, collect());
  }

  function codeFor(result, key) {
    for (var i = 0; i < result.errors.length; i++) if (result.errors[i].key === key) return result.errors[i].code;
    return '';
  }

  function messageFor(ctl, code) {
    return code ? Core.fieldErrorMessage(def, ctl.field, code) : '';
  }

  function fileProblem() {
    var list = selectedFiles();
    var max = def.attachments.maxFiles;
    if (list.length > max) return tx('tooManyFiles', { n: max });
    return list.filter(function (file) { return file.size > MAX_FILE_BYTES; })
      .map(function (file) { return tx('fileTooLarge', { name: file.name }); })
      .join(' ');
  }

  /** Points aria-describedby at the help text and, while one is shown, the error. */
  function describe(ctl) {
    var ids = [];
    if (ctl.helpId) ids.push(ctl.helpId);
    if (!ctl.errorEl.hidden) ids.push(ctl.errorId);
    if (ids.length) ctl.target.setAttribute('aria-describedby', ids.join(' '));
    else ctl.target.removeAttribute('aria-describedby');
  }

  function setError(ctl, message) {
    ctl.errorEl.textContent = message;
    ctl.errorEl.hidden = !message;
    if (message) ctl.target.setAttribute('aria-invalid', 'true');
    else ctl.target.removeAttribute('aria-invalid');
    describe(ctl);
    if (!message) dropSummaryItem(ctl.key);
  }

  function checkField(ctl) {
    setError(ctl, messageFor(ctl, codeFor(validate(), ctl.key)));
  }

  function setCaptchaError(message) {
    if (!captcha.errorEl) return;
    captcha.errorEl.textContent = message;
    captcha.errorEl.hidden = !message;
  }

  /** The local error code that matches a server error code for this kind of input, or ''. */
  function derivedCode(input, code) {
    if (code === 'required') {
      return input === 'checkbox' ? 'requiredCheckbox' : input === 'multiselect' ? 'requiredChoice' : 'required';
    }
    if (code === 'invalid' || code === 'email') return has(INVALID_CODES, input) ? INVALID_CODES[input] : '';
    return '';
  }

  // ------------------------------------------------------------------ error summary

  /** Shows `message` and one link per item ({ ctl, message }) at the top of the form and moves focus there. */
  function showSummary(message, items) {
    clear(ui.summaryList);
    summaryItems = Object.create(null);
    items.forEach(function (item) {
      var link = el('a', { href: '#' + item.ctl.controls[0].id, 'data-hf-link': item.ctl.ref,
        text: item.ctl.label + ': ' + item.message });
      summaryItems[item.ctl.key] = el('li', null, [link]);
      ui.summaryList.appendChild(summaryItems[item.ctl.key]);
    });
    ui.summaryTitle.hidden = !items.length;
    ui.summaryList.hidden = !items.length;
    ui.summaryMessage.textContent = message || '';
    ui.summaryMessage.hidden = !message;
    ui.summary.hidden = false;
    reveal(ui.summary);
    focusNode(ui.summary);
  }

  function hideSummary() {
    ui.summary.hidden = true;
    clear(ui.summaryList);
    summaryItems = Object.create(null);
    ui.summaryMessage.textContent = '';
  }

  /** Removes a fixed field from the summary; hides the summary when nothing is left in it. */
  function dropSummaryItem(key) {
    var item = summaryItems[key];
    if (!item) return;
    if (item.parentNode) item.parentNode.removeChild(item);
    delete summaryItems[key];
    if (ui.summaryList.firstChild) return;
    ui.summaryTitle.hidden = true;
    ui.summaryList.hidden = true;
    if (!ui.summaryMessage.textContent) ui.summary.hidden = true;
  }

  function focusTarget(ctl) {
    if (ctl.input === 'radio') {
      for (var i = 0; i < ctl.controls.length; i++) if (ctl.controls[i].checked) return ctl.controls[i];
    }
    return ctl.controls[0];
  }

  // ------------------------------------------------------------------ events

  function ctlOf(node) {
    var ref = node && node.getAttribute ? node.getAttribute('data-hf') : null;
    return ref !== null && byRef[ref] ? byRef[ref] : null;
  }

  function onInput(event) {
    var ctl = ctlOf(event.target);
    if (ctl && ctl === files) {
      setError(files, fileProblem());
    } else if (ctl) {
      dirty[ctl.key] = true;
      if (!ctl.errorEl.hidden || (ctl.field.maxLength > 0 && String(rawValue(ctl)).length > ctl.field.maxLength)) checkField(ctl);
    }
    scheduleDraft();
  }

  /** Blur: check a field the user has changed, once focus leaves it (or its group). */
  function onFocusOut(event) {
    var ctl = ctlOf(event.target);
    if (!ctl || ctl === files || !dirty[ctl.key]) return;
    var next = event.relatedTarget;
    if (next && ctl.wrap.contains(next)) return;
    checkField(ctl);
  }

  function onSummaryClick(event) {
    var link = event.target;
    var ref = link && link.getAttribute ? link.getAttribute('data-hf-link') : null;
    var ctl = ref !== null ? byRef[ref] : null;
    if (!ctl) return;
    // The fragment would be looked up in the page, not in the shadow root, so the link is handled here.
    event.preventDefault();
    reveal(ctl.wrap);
    focusNode(focusTarget(ctl));
  }

  function onSubmit(event) {
    event.preventDefault();
    // after success the form is hidden until "send another"; a script or an extension must not send it again
    if (busy || destroyed || ui.form.hidden) return;
    var result = validate();
    var items = [];
    ctls.forEach(function (ctl) {
      var message = messageFor(ctl, codeFor(result, ctl.key));
      dirty[ctl.key] = true;
      setError(ctl, message);
      if (message) items.push({ ctl: ctl, message: message });
    });
    if (files) {
      var problem = fileProblem();
      setError(files, problem);
      if (problem) items.push({ ctl: files, message: problem });
    }
    if (items.length) {
      showSummary('', items);
      return;
    }
    var token = captchaToken();
    if (captcha.host && !token) {
      setCaptchaError(tx('captcha'));
      showSummary(tx('captcha'), []);
      return;
    }
    setCaptchaError('');
    hideSummary();
    // The files checked above, read now: files picked while the form waits below are not sent, like field changes.
    var picked = selectedFiles();
    if (preview) {
      showPreview(buildRequest(result.values, token, picked));
      return;
    }
    // The intake rule refuses a request sent sooner than LIMITS.minFillMs after the form appeared (for example right
    // after a reload filled it from the draft). Wait for the rest of that time, then build the request, so that its
    // fill time is long enough. The form stays busy meanwhile, so more clicks are ignored.
    var wait = Core.LIMITS.minFillMs + 250 - Math.max(0, Date.now() - startedAt);
    if (wait <= 0) {
      send(buildRequest(result.values, token, picked));
      return;
    }
    setBusy(true);
    sendTimer = setTimeout(function () {
      sendTimer = 0;
      if (!destroyed) send(buildRequest(result.values, token, picked));
    }, wait);
  }

  // ------------------------------------------------------------------ sending

  /** Keys of the field whose value is the reporter's address (one, in a saved form). */
  function emailKeys() {
    return ctls.filter(function (ctl) { return ctl.field.target && ctl.field.target.kind === 'email'; })
      .map(function (ctl) { return ctl.key; });
  }

  function reporterEmail(values) {
    var key = emailKeys()[0];
    return key !== undefined && typeof values[key] === 'string' ? values[key] : '';
  }

  /**
   * The request YouTrack's online form expects, with the envelope that the intake rule reads. `values` are the
   * checked values, in canonical form (numbers as "2.75" in every locale); the rule reads them that way. `picked` are
   * the checked files, read when Send was clicked.
   */
  function buildRequest(values, token, picked) {
    var envelope = { v: Core.VERSION, f: config.form, r: config.rev, d: values,
      t: Math.max(0, Date.now() - startedAt), h: String(ui.honeypot.value || '').slice(0, 200) };
    if (config.def.locale === Core.AUTO) envelope.l = loc;
    var visible = Core.composeDescription(def, values, null);
    var body = {
      email: reporterEmail(values),
      summary: Core.composeSummary(def, values),
      description: visible + '\n\n' + Core.encodeEnvelope(envelope),
      fields: [],
      articleViews: []
    };
    if (token) body.captchaToken = token;
    return { body: body, envelope: envelope, visible: visible, files: picked };
  }

  function submitUrl() {
    return String(config.base || '').replace(/\/+$/, '') + '/api/feedbackForms/' +
      encodeURIComponent(String(config.carrier || '')) + '/submit?fields=idReadable';
  }

  function send(request) {
    var cors = config.cors === true;
    if (!/^https?:\/\//i.test(String(config.base || ''))) {
      finish({ ok: false, message: 'unavailable' });
      return;
    }
    var body = new FormData();
    body.append('feedbackForm', JSON.stringify(request.body));
    request.files.forEach(function (file) { body.append('files', file, file.name); });
    setBusy(true);
    var pending;
    try {
      pending = fetch(submitUrl(), { method: 'POST', body: body, mode: cors ? 'cors' : 'no-cors', credentials: 'omit' });
    } catch (e) {
      pending = Promise.reject(e);
    }
    pending.then(function (response) {
      // no-cors: an answer came, but it cannot be read. It may also be a refusal (a paused form, an old version), so
      // the customer is told that the request was sent, not that it was received.
      return response.type === 'opaque' ? { ok: true, id: '', unconfirmed: true } : readResponse(response);
    }, function () {
      // In cors mode YouTrack creates the ticket even when the browser hides the answer: never send again by itself.
      var offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      return { ok: false, message: cors && !offline ? 'unconfirmed' : 'network' };
    }).then(finish, function () {
      finish({ ok: false, message: 'server' });
    });
  }

  function readResponse(response) {
    return response.text().then(function (text) {
      return outcome(response.status, text);
    }, function () {
      return outcome(response.status, '');
    });
  }

  function parseJson(text) {
    try {
      return JSON.parse(text);
    } catch (e) {
      return null;
    }
  }

  function outcome(status, text) {
    if (status >= 200 && status < 300) {
      var data = parseJson(text);
      var id = data && typeof data.idReadable === 'string' ? data.idReadable : '';
      return { ok: true, id: ISSUE_ID_RE.test(id) ? id : '' };
    }
    if (status === 400) {
      var answer = parseJson(text);
      var reason = answer && typeof answer.error_description === 'string' ? answer.error_description : '';
      var parsed = Core.parseError(reason);
      // YouTrack's own answer when it takes no reporter from the address; other texts may come from any workflow
      if (!parsed && /^\s*No reporter provided/i.test(reason)) parsed = { code: 'email', keys: emailKeys(), message: tx('srvEmail') };
      return parsed ? { ok: false, parsed: parsed } : { ok: false, message: 'server' };
    }
    if (status === 404) return { ok: false, message: 'unavailable' };
    // The online form no longer takes attachments, but this page (older code) still offers them.
    if (status === 403 && /attachment/i.test(text)) return { ok: false, message: 'filesRefused' };
    if (status === 500 && /recaptcha/i.test(text)) return { ok: false, message: 'captchaSetup' };
    return { ok: false, message: 'server' };
  }

  function finish(result) {
    if (destroyed) return;
    setBusy(false);
    if (result.ok) {
      showSuccess(result.id, result.unconfirmed === true);
      return;
    }
    resetCaptcha();
    if (result.parsed) {
      showServerError(result.parsed);
      return;
    }
    if (result.message === 'filesRefused' && files) dropFiles();
    showSummary(tx(result.message), []);
  }

  /** Empties the file input after YouTrack refused the files, and says why next to it. */
  function dropFiles() {
    try {
      files.controls[0].value = '';
    } catch (e) {
      // The browser keeps the files; the message asks the customer to send without them.
    }
    setError(files, tx('filesRefused'));
  }

  /** A rejection from the intake rule: its message on top, and each named field marked, in local words if possible. */
  function showServerError(parsed) {
    var current = validate();
    var items = [];
    var seen = Object.create(null);
    parsed.keys.forEach(function (key) {
      var ctl = byKey(key);
      if (!ctl || seen[key]) return;
      seen[key] = true;
      var message = messageFor(ctl, codeFor(current, key) || derivedCode(ctl.input, parsed.code)) || parsed.message;
      dirty[key] = true;
      setError(ctl, message);
      items.push({ ctl: ctl, message: message });
    });
    showSummary(parsed.message, items);
  }

  function setBusy(on) {
    busy = on;
    ui.button.textContent = on ? tx('sending') : submitLabel();
    if (on) ui.button.setAttribute('aria-busy', 'true');
    else ui.button.removeAttribute('aria-busy');
    ui.status.textContent = on ? tx('sending') : '';
  }

  /** `unconfirmed`: YouTrack's answer could not be read, so neither the form's own message nor a green box is shown. */
  function showSuccess(id, unconfirmed) {
    clearTimeout(draftTimer);
    draftTimer = 0;
    removeDraft();
    hideSummary();
    ui.form.hidden = true;
    ui.success.className = unconfirmed ? 'hf-success hf-unconfirmed' : 'hf-success';
    ui.successMessage.textContent = unconfirmed
      ? tx('sentUnconfirmed')
      : def.successMessage || tx('success');
    ui.successId.textContent = id ? tx('successId', { id: id }) : '';
    ui.successId.hidden = !id;
    ui.success.hidden = false;
    reveal(ui.success);
    focusNode(ui.success);
  }

  function sendAnother() {
    ui.form.reset();
    ctls.forEach(function (ctl) { setError(ctl, ''); });
    if (files) setError(files, '');
    setCaptchaError('');
    resetCaptcha();
    hideSummary();
    dirty = Object.create(null);
    startedAt = Date.now();
    ui.success.hidden = true;
    ui.form.hidden = false;
    if (ctls.length) focusNode(focusTarget(ctls[0]));
  }

  // ------------------------------------------------------------------ preview (builder only, never sends)

  function showPreview(request) {
    clear(ui.preview);
    ui.preview.appendChild(el('h3', { text: 'Preview: nothing was sent' }));
    previewBlock('Summary', request.body.summary);
    previewBlock('Description', request.visible);
    previewBlock('Envelope', JSON.stringify(request.envelope, null, 2));
    if (request.files.length) {
      previewBlock('Attachments', request.files.map(function (file) { return file.name + ' (' + file.size + ' bytes)'; }).join('\n'));
    }
    ui.preview.hidden = false;
    reveal(ui.preview);
    focusNode(ui.preview);
  }

  function previewBlock(title, text) {
    ui.preview.appendChild(el('h4', { text: title }));
    ui.preview.appendChild(el('pre', { text: text || '(empty)' }));
  }

  // ------------------------------------------------------------------ draft (sessionStorage, per form and revision)

  function storage() {
    try {
      return window.sessionStorage || null;
    } catch (e) {
      return null;
    }
  }

  function scheduleDraft() {
    if (preview || destroyed) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, DRAFT_DELAY_MS);
  }

  function saveDraft() {
    draftTimer = 0;
    var data = {};
    var empty = true;
    ctls.forEach(function (ctl) {
      var value = rawValue(ctl);
      if (value === '' || value === false || (Array.isArray(value) && !value.length)) return;
      data[ctl.key] = value;
      empty = false;
    });
    var store = storage();
    try {
      if (store && empty) store.removeItem(draftKey);
      else if (store) store.setItem(draftKey, JSON.stringify(data));
    } catch (e) {
      // Full or blocked storage: the draft is a convenience only.
    }
  }

  function flushDraft() {
    if (!draftTimer) return;
    clearTimeout(draftTimer);
    saveDraft();
  }

  function removeDraft() {
    var store = storage();
    try {
      if (store) store.removeItem(draftKey);
    } catch (e) {
      // Nothing to clean up.
    }
  }

  function restoreDraft() {
    var store = storage();
    var data = null;
    try {
      data = store ? JSON.parse(store.getItem(draftKey) || 'null') : null;
    } catch (e) {
      data = null;
    }
    if (!data || typeof data !== 'object') return;
    ctls.forEach(function (ctl) {
      if (has(data, ctl.key)) applyValue(ctl, data[ctl.key]);
    });
  }

  function applyValue(ctl, value) {
    var controls = ctl.controls;
    if (ctl.input === 'checkbox') {
      controls[0].checked = value === true;
    } else if (ctl.input === 'radio' || ctl.input === 'multiselect') {
      var picked = ctl.input === 'radio' ? [value] : Array.isArray(value) ? value : [];
      controls.forEach(function (c) { c.checked = picked.indexOf(c.value) >= 0; });
    } else if (typeof value === 'string' && (ctl.input !== 'select' || ctl.field.options.indexOf(value) >= 0)) {
      controls[0].value = value;
    }
  }

  // ------------------------------------------------------------------ reCAPTCHA v2 (checkbox)

  /** Loads Google's script once per page, also with several forms on it, and calls `callback` when it is ready. */
  function loadRecaptcha(callback) {
    var api = window.grecaptcha;
    if (api && typeof api.render === 'function') {
      callback();
      return;
    }
    if (api && typeof api.ready === 'function') {
      api.ready(callback);
      return;
    }
    var ready = window.hfRecaptchaOnload;
    if (typeof ready !== 'function' || !Array.isArray(ready.queue)) {
      ready = function () {
        ready.queue.splice(0).forEach(function (fn) {
          try {
            fn();
          } catch (e) {
            // One broken form must not keep the others on the page from getting their widget.
          }
        });
      };
      ready.queue = [];
      window.hfRecaptchaOnload = ready;
      var script = document.createElement('script');
      script.src = RECAPTCHA_SRC + encodeURIComponent(loc);
      script.async = true;
      script.defer = true;
      (document.head || document.documentElement).appendChild(script);
    }
    ready.queue.push(callback);
  }

  function showCaptchaWidget() {
    if (destroyed || !captcha.host || captcha.widgetId !== null) return;
    try {
      captcha.widgetId = window.grecaptcha.render(captcha.host, {
        sitekey: String(config.captchaSiteKey),
        theme: !preview && matches('(prefers-color-scheme: dark)') ? 'dark' : 'light',
        callback: function () { setCaptchaError(''); }
      });
    } catch (e) {
      captcha.widgetId = null;
    }
  }

  function captchaToken() {
    if (!captcha.host || captcha.widgetId === null) return '';
    try {
      return String(window.grecaptcha.getResponse(captcha.widgetId) || '');
    } catch (e) {
      return '';
    }
  }

  function resetCaptcha() {
    if (captcha.widgetId === null) return;
    try {
      window.grecaptcha.reset(captcha.widgetId);
    } catch (e) {
      // The widget is gone; the next submit asks for a new check.
    }
  }

  // ------------------------------------------------------------------ styles

  /** The palette as private custom properties; each can be overridden by the page with --hf-<name>. */
  function palette(colors) {
    return Object.keys(colors).map(function (name) {
      return '--_' + name + ':var(--hf-' + name + ',' + colors[name] + ');';
    }).join('');
  }

  function styles() {
    var rules = [
      ':host{display:block}',
      ':host([hidden]){display:none}',
      '[hidden]{display:none!important}',
      '.hf{' + palette(LIGHT) + 'color-scheme:light;box-sizing:border-box;position:relative;padding:24px;' +
        'padding:clamp(16px,4vw,32px);background:var(--_bg);color:var(--_text);border:1px solid var(--_line);' +
        'border-radius:var(--hf-radius,8px);font-family:var(--hf-font,system-ui,-apple-system,"Segoe UI",Roboto,' +
        '"Helvetica Neue",Arial,"Noto Sans",sans-serif);font-size:var(--hf-font-size,16px);line-height:1.5;' +
        'text-align:left;overflow-wrap:break-word;word-wrap:break-word}',
      '.hf *,.hf *::before,.hf *::after{box-sizing:inherit}',
      '.hf-title{margin:0 0 8px;font-size:1.5em;line-height:1.25;font-weight:700}',
      '.hf-intro p{margin:0 0 12px;white-space:pre-line}',
      '.hf-legend{margin:0 0 20px;font-size:.875em;color:var(--_muted)}',
      '.hf-form{margin:0}',
      '.hf-field{margin:0 0 20px}',
      '.hf-label{display:block;margin:0 0 4px;padding:0;font-weight:600}',
      '.hf-req{margin-left:4px;color:var(--_error);font-weight:700}',
      '.hf-help{margin:0 0 6px;font-size:.875em;color:var(--_muted);white-space:pre-line}',
      '.hf-error{margin:6px 0 0;font-size:.875em;font-weight:600;color:var(--_error)}',
      '.hf-input{display:block;width:100%;min-height:44px;margin:0;padding:8px 12px;font:inherit;color:var(--_text);' +
        'background:var(--_input-bg);border:1px solid var(--_border);border-radius:6px;box-shadow:none}',
      'textarea.hf-input{min-height:120px;resize:vertical}',
      '.hf-input::placeholder{color:var(--_muted);opacity:1}',
      '.hf-input[aria-invalid="true"]{border-color:var(--_error);box-shadow:inset 0 0 0 1px var(--_error)}',
      '.hf-group{margin:0;padding:0;border:0;min-width:0}',
      '.hf-group legend{max-width:100%;padding:0}',
      '.hf-option{display:flex;align-items:center;min-height:44px}',
      '.hf-option input{flex:none;width:22px;height:22px;margin:0 12px 0 0;accent-color:var(--_accent);cursor:pointer}',
      '.hf-option label{flex:1 1 auto;padding:10px 0;cursor:pointer}',
      '.hf-file{display:block;width:100%;min-height:44px;padding:8px 0;font:inherit;color:var(--_text)}',
      '.hf-file::file-selector-button{min-height:36px;margin-right:12px;padding:6px 14px;font:inherit;' +
        'color:var(--_text);background:var(--_input-bg);border:1px solid var(--_border);border-radius:6px;cursor:pointer}',
      // Clipped in place, not moved off-screen: on a right-to-left page a far-left box would widen the page.
      '.hf-hp{position:absolute;top:0;left:0;width:1px;height:1px;margin:0;padding:0;border:0;overflow:hidden;' +
        'opacity:0;pointer-events:none;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap}',
      '.hf-captcha{margin:0 0 20px}',
      '.hf-captcha-placeholder{display:flex;align-items:center;justify-content:center;width:304px;max-width:100%;' +
        'height:78px;border:1px dashed var(--_border);border-radius:4px;color:var(--_muted)}',
      '.hf-actions{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin:24px 0 0}',
      '.hf-button{display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:44px;' +
        'margin:0;padding:10px 24px;font:inherit;font-weight:600;line-height:1.25;color:var(--_accent-text);' +
        'background:var(--_accent);border:2px solid var(--_accent);border-radius:6px;cursor:pointer}',
      '.hf-button:hover{background:var(--_accent-hover);border-color:var(--_accent-hover)}',
      '.hf-button[aria-busy="true"]{cursor:progress}',
      '.hf-secondary{color:var(--_accent);background:transparent}',
      '.hf-secondary:hover{color:var(--_accent-text);background:var(--_accent-hover)}',
      '.hf-input:focus,.hf-file:focus,.hf-option input:focus,.hf-button:focus,.hf-summary a:focus,.hf-summary:focus,' +
        '.hf-success:focus,.hf-preview:focus{outline:3px solid var(--_focus);outline-offset:2px}',
      '.hf-button:focus:not(:focus-visible),.hf-option input:focus:not(:focus-visible),' +
        '.hf-summary a:focus:not(:focus-visible){outline:none}',
      '.hf-summary{margin:0 0 24px;padding:16px;color:var(--_text);background:var(--_error-bg);' +
        'border:2px solid var(--_error);border-radius:6px}',
      '.hf-summary-title{margin:0 0 8px;font-size:1.125em;line-height:1.3}',
      '.hf-summary-message{margin:0 0 8px}',
      '.hf-summary-list{margin:0;padding:0 0 0 20px}',
      '.hf-summary-list li{margin:4px 0}',
      '.hf-summary a{color:var(--_error);font-weight:600;text-decoration:underline}',
      '.hf-status{margin:12px 0 0;color:var(--_muted)}',
      '.hf-success{padding:16px;color:var(--_text);background:var(--_success-bg);border:2px solid var(--_success);' +
        'border-radius:6px}',
      '.hf-unconfirmed{background:var(--_input-bg);border-color:var(--_border)}',
      '.hf-success-message{margin:0 0 8px;font-weight:600;white-space:pre-line}',
      '.hf-success-id{margin:0 0 16px}',
      '.hf-preview{margin:24px 0 0;padding:16px;border:1px dashed var(--_border);border-radius:6px}',
      '.hf-preview h3{margin:0 0 8px;font-size:1em}',
      '.hf-preview h4{margin:12px 0 4px;font-size:.875em;color:var(--_muted)}',
      '.hf-preview pre{margin:0;padding:8px;max-height:320px;overflow:auto;white-space:pre-wrap;word-break:break-word;' +
        'font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;font-size:13px;' +
        'color:var(--_text);background:var(--_input-bg);border:1px solid var(--_line);border-radius:4px}',
      '@media (max-width:480px){.hf-actions .hf-button,.hf-success .hf-button{width:100%}}',
      // The reCAPTCHA checkbox is 304px wide; scale it down on the narrowest phones.
      '@media (max-width:360px){.hf-captcha{overflow:hidden}.hf-captcha ::slotted(*){transform:scale(.88);' +
        'transform-origin:0 0}}',
      '@media (prefers-reduced-motion:no-preference){.hf-button{transition:background-color .15s ease,' +
        'border-color .15s ease,color .15s ease}}'
    ];
    var dark = palette(DARK) + 'color-scheme:dark}';
    rules.push(':host([data-hf-theme="dark"]) .hf{' + dark);
    // The builder's preview follows YouTrack's theme (data-hf-theme) instead of the system setting.
    if (!preview) rules.push('@media (prefers-color-scheme:dark){:host(:not([data-hf-theme="light"])) .hf{' + dark + '}');
    return rules.join('\n');
  }

  // ------------------------------------------------------------------ life cycle

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearTimeout(draftTimer);
    draftTimer = 0;
    clearTimeout(sendTimer);
    sendTimer = 0;
    listeners.forEach(function (entry) { entry[0].removeEventListener(entry[1], entry[2]); });
    listeners = [];
    var ready = window.hfRecaptchaOnload;
    if (ready && Array.isArray(ready.queue) && ready.queue.indexOf(showCaptchaWidget) >= 0) {
      ready.queue.splice(ready.queue.indexOf(showCaptchaWidget), 1);
    }
    if (captcha.host && captcha.host.parentNode) captcha.host.parentNode.removeChild(captcha.host);
    // Only this run's nodes: a newer run on the same mount keeps its form.
    [ui.style, ui.box].forEach(function (node) {
      if (node && node.parentNode === root) root.removeChild(node);
    });
  }

  render();
  if (!preview) restoreDraft();
  // In a sandboxed frame without allow-forms (some website builders use one) browsers never fire "submit". The click
  // always comes, also for Enter in an input, and stops the browser's own submission.
  on(ui.button, 'click', onSubmit);
  on(ui.form, 'submit', onSubmit);
  on(ui.form, 'input', onInput);
  on(ui.form, 'change', onInput);
  on(ui.form, 'focusout', onFocusOut);
  on(ui.summary, 'click', onSummaryClick);
  on(ui.again, 'click', sendAnother);
  if (!preview) on(window, 'pagehide', flushDraft);
  if (captcha.host) loadRecaptcha(showCaptchaWidget);
  return { destroy: destroy };
}

if (typeof window !== 'undefined') window.hfRunForm = hfRunForm;
