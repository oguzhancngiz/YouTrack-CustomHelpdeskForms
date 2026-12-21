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
 * DOM helpers for the builder. Every node is built with createElement and every text goes through textContent:
 * the builder never parses HTML strings, so stored or typed text cannot become markup.
 */

// Properties that parse markup (names ending in HTML, srcdoc) and attributes that run code or inject styles.
const UNSAFE_PROP = /HTML$|^srcdoc$/;
const UNSAFE_ATTR = /^(on|style$|srcdoc$)/i;

let sequence = 0;

/** A document-unique id with a readable prefix. */
export function uid(prefix = 'hf') {
  sequence += 1;
  return prefix + '-' + sequence;
}

function cls(...names) {
  return names.filter(Boolean).join(' ');
}

/**
 * Creates an element. `props`: class, text, attrs, dataset, on (event listeners), or any DOM property.
 * Children: nodes, strings, numbers, arrays; null/undefined/false are skipped.
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) applyProps(el, props);
  append(el, children);
  return el;
}

function applyProps(el, props) {
  for (const name of Object.keys(props)) {
    const value = props[name];
    if (value === undefined || value === null) continue;
    if (UNSAFE_PROP.test(name)) throw new Error('Unsafe property: ' + name);
    if (name === 'class') el.className = value;
    else if (name === 'text') el.textContent = String(value);
    else if (name === 'attrs') setAttrs(el, value);
    else if (name === 'dataset') Object.assign(el.dataset, value);
    else if (name === 'on') Object.keys(value).forEach((type) => el.addEventListener(type, value[type]));
    else el[name] = value;
  }
}

function setAttrs(el, attrs) {
  for (const name of Object.keys(attrs)) {
    const value = attrs[name];
    if (UNSAFE_ATTR.test(name)) throw new Error('Unsafe attribute: ' + name);
    if (value === undefined || value === null || value === false) el.removeAttribute(name);
    else el.setAttribute(name, value === true ? '' : String(value));
  }
}

export function append(parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(parent, child);
    else if (child instanceof Node) parent.append(child);
    else parent.append(document.createTextNode(String(child)));
  }
  return parent;
}

/**
 * Replaces the children of `parent`. Unlike the DOM's replaceChildren, it skips null, undefined and false, which
 * the DOM would show as the text "null".
 */
export function put(parent, ...children) {
  parent.replaceChildren();
  return append(parent, children);
}

// ------------------------------------------------------------------ buttons

// Line icons on a 16 px grid, drawn in the colour of the text next to them.
const ICONS = {
  grip: 'M6 4v0M10 4v0M6 8v0M10 8v0M6 12v0M10 12v0',
  plus: 'M8 3.5v9M3.5 8h9',
  edit: 'M10.4 3.6l2 2M3 13l.7-2.8 7-7a1.4 1.4 0 0 1 2 0l.1.1a1.4 1.4 0 0 1 0 2l-7 7z',
  close: 'M4 10l4-4 4 4',
  up: 'M8 13V3.5M4 7.5l4-4 4 4',
  down: 'M8 3v9.5M4 8.5l4 4 4-4',
  remove: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v3.5M9 7v3.5',
  undo: 'M5.5 3.5L2.5 6.5l3 3M2.5 6.5h7a3.5 3.5 0 0 1 0 7H7'
};
const SVG_NS = 'http://www.w3.org/2000/svg';

/** A decorative icon: the button that has it needs a text or an aria-label. */
export function icon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  setAttrs(svg, { class: 'hf-icon', viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' });
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

/** A small button that shows only an icon. `label` is its name for screen readers and its tooltip. */
export function iconButton(name, label, opts = {}) {
  const b = button('', Object.assign({ small: true, variant: 'text', ariaLabel: label, title: label }, opts,
    { className: cls('hf-btn-icon', opts.className) }));
  b.append(icon(name));
  return b;
}

/** Ring-style button. variant: default | primary | danger | text. */
export function button(label, opts = {}) {
  const b = h('button', {
    type: opts.type || 'button',
    id: opts.id,
    class: cls('hf-btn', 'hf-btn-' + (opts.variant || 'default'), opts.small && 'hf-btn-small', opts.className),
    text: label
  });
  if (opts.ariaLabel) b.setAttribute('aria-label', opts.ariaLabel);
  if (opts.describedBy) b.setAttribute('aria-describedby', opts.describedBy);
  if (opts.title) b.title = opts.title;
  if (opts.onClick) {
    b.addEventListener('click', (event) => {
      if (b.getAttribute('aria-disabled') === 'true') return;
      opts.onClick(event, b);
    });
  }
  return b;
}

/**
 * Keeps a button focusable while it cannot be used (a disabled button drops focus and hides its reason).
 * Clicks are ignored by button() while aria-disabled is set.
 */
export function setUnavailable(btn, unavailable) {
  if (unavailable) btn.setAttribute('aria-disabled', 'true');
  else btn.removeAttribute('aria-disabled');
}

/** Runs an async action for a button; repeated clicks while it runs are ignored. */
export async function withBusy(btn, action) {
  if (btn && btn.getAttribute('aria-busy') === 'true') return undefined;
  if (btn) {
    btn.setAttribute('aria-busy', 'true');
    btn.classList.add('hf-btn-busy');
  }
  try {
    return await action();
  } finally {
    if (btn) {
      btn.removeAttribute('aria-busy');
      btn.classList.remove('hf-btn-busy');
    }
  }
}

// ------------------------------------------------------------------ form controls

/** Error slot that the editor fills from FormCore.normalizeDefinition paths. */
export function errorSlot(id, path) {
  const slot = h('div', { id, class: 'hf-error', hidden: true });
  if (path) slot.dataset.errorFor = path;
  return slot;
}

/** Replaces the messages of an error slot; hides it when there are none. */
export function setMessages(slot, messages) {
  put(slot, ...messages.map((m) => h('p', { text: m })));
  slot.hidden = messages.length === 0;
}

function describe(control, ids) {
  const list = ids.filter(Boolean);
  if (list.length) control.setAttribute('aria-describedby', list.join(' '));
}

/**
 * Wraps a control with its visible label, an optional hint and an error slot.
 * Returns { wrap, input, hint, error }.
 */
export function labeled(labelText, input, opts = {}) {
  const id = input.id || (input.id = uid('in'));
  const hint = opts.hint ? h('p', { class: 'hf-hint', id: id + '-hint' }, opts.hint) : null;
  const error = errorSlot(id + '-error', opts.path);
  if (opts.path) input.dataset.path = opts.path;
  describe(input, [error.id, hint && hint.id]);
  const label = h('label', { class: 'hf-label', id: id + '-label', htmlFor: id }, labelText);
  const wrap = h('div', { class: cls('hf-control', opts.className) }, label, input, hint, error);
  return { wrap, input, hint, error };
}

/** Text input or textarea with label. onInput(value, input). */
export function textField(opts) {
  const input = opts.multiline
    ? h('textarea', { id: opts.id, rows: opts.rows || 3, class: 'hf-input hf-textarea' })
    : h('input', { id: opts.id, type: opts.type || 'text', class: 'hf-input' });
  input.value = opts.value === undefined || opts.value === null ? '' : String(opts.value);
  if (opts.maxLength) input.maxLength = opts.maxLength;
  if (opts.placeholder) input.placeholder = opts.placeholder;
  if (opts.inputMode) input.inputMode = opts.inputMode;
  if (opts.autocomplete) input.autocomplete = opts.autocomplete;
  if (opts.spellcheck === false) input.spellcheck = false;
  if (opts.min !== undefined) input.min = String(opts.min);
  if (opts.max !== undefined) input.max = String(opts.max);
  if (opts.readOnly) input.readOnly = true;
  // the wheel would change the number under the pointer instead of scrolling the page
  if (opts.type === 'number') input.addEventListener('wheel', () => input.blur(), { passive: true });
  if (opts.onInput) input.addEventListener('input', () => opts.onInput(input.value, input));
  if (opts.onChange) input.addEventListener('change', () => opts.onChange(input.value, input));
  return labeled(opts.label, input, opts);
}

/**
 * Select with label. options: [{ value, label, disabled }] or [{ group, options: [...] }].
 * onChange(value, select).
 */
export function selectField(opts) {
  const select = h('select', { id: opts.id, class: 'hf-select' });
  fillSelect(select, opts.options, opts.value);
  if (opts.onChange) select.addEventListener('change', () => opts.onChange(select.value, select));
  return labeled(opts.label, select, opts);
}

function fillSelect(select, options, value) {
  put(select, ...options.map((o) => (o.group
    ? h('optgroup', { label: o.group }, o.options.map(optionElement))
    : optionElement(o))));
  select.value = value === undefined || value === null ? '' : String(value);
}

function optionElement(o) {
  return h('option', { value: o.value, text: o.label, disabled: !!o.disabled });
}

/** Ring-style switch: a native checkbox with role="switch". onChange(checked, input). */
export function toggle(opts) {
  const id = opts.id || uid('tg');
  const input = h('input', {
    id,
    type: 'checkbox',
    class: 'hf-toggle-input',
    checked: !!opts.checked,
    disabled: !!opts.disabled,
    attrs: { role: 'switch' }
  });
  if (opts.path) input.dataset.path = opts.path;
  if (opts.describedBy) input.setAttribute('aria-describedby', opts.describedBy);
  if (opts.onChange) input.addEventListener('change', () => opts.onChange(input.checked, input));
  const label = h('label', { class: cls('hf-toggle', opts.className), htmlFor: id },
    input,
    h('span', { class: 'hf-toggle-track', attrs: { 'aria-hidden': 'true' } }),
    h('span', { class: 'hf-toggle-label' }, opts.label));
  return { wrap: label, input };
}

// ------------------------------------------------------------------ feedback

/** Notice box. kind: info | warning | error | success. */
export function notice(kind, ...content) {
  return h('div', { class: 'hf-notice hf-notice-' + kind }, ...content);
}

/** A coloured word, for example the state of a form. */
export function badge(kind, text) {
  return h('span', { class: 'hf-badge hf-badge-' + kind, text });
}

/** Readable text for anything thrown, never "[object Object]". */
export function errorText(error) {
  if (typeof error === 'string' && error) return error;
  if (error && typeof error.message === 'string' && error.message && !/^\[object /.test(error.message)) {
    return error.message;
  }
  return 'Something went wrong. Try again.';
}

/** Error box with an optional Retry button. */
export function errorNotice(error, onRetry, retryLabel = 'Try again') {
  const box = h('div', { class: 'hf-notice hf-notice-error', attrs: { role: 'alert' } },
    h('p', { text: errorText(error) }));
  if (onRetry) box.append(h('p', null, button(retryLabel, { small: true, onClick: onRetry })));
  return box;
}

/** Small inline loader. It fades in after a short delay (CSS) so quick answers do not flicker. */
export function loader(text = 'Loading…') {
  return h('div', { class: 'hf-loader', attrs: { role: 'status' } },
    h('span', { class: 'hf-spinner', attrs: { 'aria-hidden': 'true' } }),
    h('span', { text }));
}

/** Announces a short message to screen readers through the page's live region. */
export function announce(text) {
  const live = document.getElementById('hf-live');
  if (!live) return;
  live.textContent = '';
  window.setTimeout(() => { live.textContent = text; }, 60);
}

// ------------------------------------------------------------------ dialogs

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]';

/** Elements that Tab stops at, in order. A radio group is one stop: its checked radio, or its first one. */
function focusables(root) {
  const groups = new Set();
  return Array.from(root.querySelectorAll(FOCUSABLE)).filter((el) => {
    if (el.disabled || el.tabIndex < 0 || el.getClientRects().length === 0) return false;
    if (el.type !== 'radio' || !el.name) return true;
    const group = Array.from(root.querySelectorAll('input[type="radio"]')).filter((r) => r.name === el.name && !r.disabled);
    const stop = group.find((r) => r.checked) || group[0];
    if (el !== stop || groups.has(el.name)) return false;
    groups.add(el.name);
    return true;
  });
}

function trapTab(event, root) {
  if (event.key !== 'Tab') return;
  const items = focusables(root);
  if (!items.length) {
    event.preventDefault();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

// The frame is as tall as its content. While a dialog is open it is at least this tall, so that a short list has room for it.
const DIALOG_ROOM = 560;

/**
 * What the admin sees of the frame, below YouTrack's bar: { top, bottom } in the coordinates of the frame. While the window
 * is busy or hidden the browser does not say so; then the answer is the whole frame, and `late` gets the real one.
 */
function visiblePart(late) {
  return new Promise((resolve) => {
    const part = (seen) => ({ top: seen.top > 0 ? seen.top + BAR : 0, bottom: seen.bottom });
    const whole = { top: 0, bottom: window.innerHeight };
    let waiting = true;
    const timer = window.setTimeout(() => {
      waiting = false;
      resolve(whole);
    }, 200);
    const watch = new IntersectionObserver((entries) => {
      watch.disconnect();
      window.clearTimeout(timer);
      const seen = entries[entries.length - 1].intersectionRect;
      if (waiting) resolve(seen.height ? part(seen) : whole);
      else if (late && seen.height) late(part(seen));
    });
    watch.observe(document.documentElement);
  });
}

/**
 * Puts an open dialog in the middle of what the admin sees. The browser would put it in the middle of the frame: on a long
 * form that is far outside the window, YouTrack's page would jump there and stay there.
 */
function placeDialog(dialog, seen) {
  const room = seen.bottom - seen.top;
  dialog.style.maxHeight = Math.min(640, room - 32) + 'px';
  dialog.style.margin = seen.top + Math.max(16, (room - dialog.offsetHeight) / 2) + 'px auto auto';
  // a text that does not fit can be scrolled with the keyboard, too: trapTab then stops at its box
  const body = dialog.querySelector('.hf-dialog-body');
  const scrolls = body.scrollHeight > body.clientHeight;
  setAttrs(body, { tabindex: scrolls && '0', role: scrolls && 'region', 'aria-labelledby': scrolls && dialog.getAttribute('aria-labelledby') });
}

/**
 * Modal dialog. Traps focus, closes on Esc, and gives focus back to the element that opened it
 * (or to `returnFocus()` when that element is gone).
 * Returns { dialog, body, close(value), done: Promise<value> }.
 */
export function openDialog(opts) {
  const opener = document.activeElement;
  const titleId = uid('dlg');
  const body = h('div', { class: 'hf-dialog-body' }, opts.content || []);
  const dialog = h('dialog', {
    class: cls('hf-dialog', opts.wide && 'hf-dialog-wide'),
    attrs: { 'aria-labelledby': titleId }
  },
  h('h2', { id: titleId, class: 'hf-dialog-title', text: opts.title }),
  body,
  h('div', { class: 'hf-dialog-actions' }, opts.actions || []));

  let result;
  let resolveDone;
  const done = new Promise((resolve) => { resolveDone = resolve; });
  const close = (value) => {
    result = value;
    if (dialog.open) dialog.close();
  };
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close(undefined);
  });
  dialog.addEventListener('keydown', (event) => trapTab(event, dialog));
  const page = document.getElementById('app');
  const place = (seen) => { if (dialog.open) placeDialog(dialog, seen); };
  const follow = () => visiblePart(place).then(place);
  dialog.addEventListener('close', () => {
    window.removeEventListener('resize', follow);
    if (page) page.style.minHeight = '';
    dialog.remove();
    const target = opener && opener.isConnected ? opener : opts.returnFocus && opts.returnFocus();
    if (target && typeof target.focus === 'function') target.focus();
    resolveDone(result);
  });
  document.body.append(dialog);
  if (page) page.style.minHeight = DIALOG_ROOM + 'px';
  window.addEventListener('resize', follow);
  visiblePart(place).then((seen) => {
    // in sight before the browser moves the focus into it, or the page scrolls to it
    dialog.style.margin = seen.top + 16 + 'px auto auto';
    dialog.showModal();
    placeDialog(dialog, seen);
    const first = (opts.initialFocus && opts.initialFocus()) || focusables(body)[0] || focusables(dialog)[0];
    if (first) first.focus({ preventScroll: true });
  });
  return { dialog, body, close, done };
}

/** Yes/no dialog. Resolves to true only when the confirm button was used. */
export function confirmDialog(opts) {
  let dlg = null;
  const confirm = button(opts.confirmLabel, {
    variant: opts.danger ? 'danger' : 'primary',
    onClick: () => dlg.close(true)
  });
  const cancel = button(opts.cancelLabel || 'Cancel', { onClick: () => dlg.close(false) });
  dlg = openDialog({
    title: opts.title,
    content: opts.body,
    actions: [confirm, cancel],
    returnFocus: opts.returnFocus,
    initialFocus: () => (opts.danger ? cancel : confirm)
  });
  return dlg.done.then((value) => value === true);
}

// ------------------------------------------------------------------ clipboard, files, time

/** Copies text; falls back to selecting the textarea so Ctrl+C works. Resolves to true when copied. */
export async function copyText(text, textarea) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {
    // Clipboard API refused (for example a frame without clipboard-write): select the text instead.
  }
  const active = document.activeElement;
  const source = textarea || h('textarea', { class: 'hf-sr-only', readOnly: true, value: text, tabIndex: -1 });
  if (!textarea) document.body.append(source);
  source.focus({ preventScroll: !textarea });
  source.select();
  try {
    return document.execCommand('copy');
  } catch (e) {
    return false;
  } finally {
    if (!textarea) {
      source.remove();
      if (active && typeof active.focus === 'function') active.focus({ preventScroll: true });
    }
  }
}

/** Saves text as a file through a temporary object URL. */
export function downloadText(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = h('a', { href: url, download: filename, class: 'hf-sr-only', text: filename });
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const DATE_FORMAT = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });

export function formatDate(ms) {
  return ms ? DATE_FORMAT.format(new Date(ms)) : '';
}

export function debounce(fn, ms) {
  let timer = 0;
  const run = (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), ms);
  };
  run.cancel = () => window.clearTimeout(timer);
  return run;
}

/** Waits `ms`; rejects early when `signal` is aborted. */
export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener('abort', () => {
        window.clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      }, { once: true });
    }
  });
}

/**
 * Runs `update` (which may replace DOM nodes) and gives focus back to the element with the same id,
 * with the same text selection, so re-rendering never throws a keyboard user out of a control.
 */
export function keepFocus(update) {
  const active = document.activeElement;
  const id = active && active !== document.body ? active.id : '';
  let start = null;
  let end = null;
  try {
    if (active && typeof active.selectionStart === 'number') {
      start = active.selectionStart;
      end = active.selectionEnd;
    }
  } catch (e) {
    start = null;
  }
  update();
  if (!id || (active.isConnected && document.activeElement === active)) return;
  const next = document.getElementById(id);
  if (!next || typeof next.focus !== 'function') return;
  next.focus({ preventScroll: true });
  if (start === null) return;
  try {
    next.setSelectionRange(start, end);
  } catch (e) {
    // Inputs such as type=number have no text selection.
  }
}

// ------------------------------------------------------------------ scrolling the YouTrack page

const USER_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
// YouTrack's own bar covers this much at the top of its page (48 px), plus some air.
const BAR = 64;
// This far below the top of the frame is a spot that can stand in the middle of the window with the heading in view.
const TOP_SPOT = 200;
// An answer that takes longer than this probably waits for the admin's approval.
const QUESTION_MS = 700;
let stopFollowing = () => {};
// Runs of holdQuestions: while there is one, single requests do not move the page.
let held = 0;
// What keepInView showed last, until the admin does something in this frame.
let shownLast = null;

['pointerdown', 'keydown'].forEach((type) => window.addEventListener(type, () => { shownLast = null; }, { capture: true, passive: true }));

/**
 * Scrolls the YouTrack page to a part of this frame. The frame is as tall as its content and never scrolls itself, and
 * scrollIntoView ignores scroll margins outside the frame, so the part is marked with an element of its own.
 */
function scrollTo(top, height, block) {
  const spot = h('div', { class: 'hf-spot' });
  spot.style.top = top + 'px';
  spot.style.height = height + 'px';
  document.body.append(spot);
  spot.scrollIntoView({ block });
  spot.remove();
}

/**
 * Runs `show` now, and again whenever the frame changes its size: YouTrack fits the frame to its content a moment after
 * a change, which moves the page. Ends as soon as the admin does something, or after `ms`.
 */
function follow(show, ms) {
  stopFollowing();
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener('resize', show);
    USER_EVENTS.forEach((type) => window.removeEventListener(type, stop));
  };
  const timer = setTimeout(stop, ms);
  stopFollowing = stop;
  window.addEventListener('resize', show);
  USER_EVENTS.forEach((type) => window.addEventListener(type, stop, { passive: true }));
  show();
}

/** Brings `node` into view, below YouTrack's bar, and keeps it there while the frame settles. */
export function keepInView(node, block = 'nearest', ms = 2000) {
  if (!node || typeof node.getBoundingClientRect !== 'function') return;
  shownLast = node;
  follow(() => {
    if (!node.isConnected) return;
    const rect = node.getBoundingClientRect();
    if (!rect.height) return;
    const top = Math.max(0, rect.top + window.scrollY - BAR);
    scrollTo(top, rect.bottom + window.scrollY - top, block);
  }, ms);
}

/** Brings the top of the app into view, with the heading below YouTrack's bar. */
export function showTop(ms = 2000) {
  follow(() => scrollTo(TOP_SPOT, 1, 'center'), ms);
}

/**
 * For a change that YouTrack may ask the admin to approve. YouTrack asks at the top of the frame, in place of the app,
 * which may be far above the button that was used. When the answer takes a moment, the top comes into view. Call the
 * returned function after the answer: it goes back to where the admin was. Nothing moves when the admin does something
 * in the app meanwhile: then YouTrack is not asking.
 */
export function showQuestion(now = false) {
  if (held) return () => {};
  const before = shownLast;
  const from = before || document.activeElement;
  const ids = [];
  for (let n = from; n && n !== document.body; n = n.parentElement) if (n.id && n.id !== 'app') ids.push(n.id);
  let moved = false;
  let working = false;
  const timer = setTimeout(() => {
    moved = true;
    showTop(now ? 600000 : 2000);
  }, now ? 0 : QUESTION_MS);
  const onWork = () => {
    working = true;
    clearTimeout(timer);
  };
  USER_EVENTS.forEach((type) => window.addEventListener(type, onWork, { capture: true, passive: true }));
  return () => {
    clearTimeout(timer);
    USER_EVENTS.forEach((type) => window.removeEventListener(type, onWork, { capture: true }));
    if (!moved || working) return;
    // First the view draws the result. It may replace what was there, so look for the same place by its ids.
    setTimeout(() => {
      if (shownLast !== before) return; // something else came into view, for example why the request failed
      const node = [from].concat(ids.map((id) => document.getElementById(id)))
        .find((n) => n && n !== document.body && n.isConnected && n.offsetHeight > 0);
      if (node) keepInView(node, node.offsetHeight > 300 ? 'nearest' : 'center');
    }, 100);
  };
}

/**
 * For several requests in a row: shows the top of the app once, where YouTrack asks, and stays there. Call the returned
 * function at the end. Without it the page would move up and down again for every question.
 */
export function holdQuestions() {
  const done = showQuestion(true);
  held += 1;
  return () => {
    held -= 1;
    stopFollowing();
    done();
  };
}

/** Heading that receives focus when a view opens, so screen readers announce the new view. */
export function viewHeading(text) {
  return h('h1', { class: 'hf-title', tabIndex: -1, text });
}
