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
 * Custom Helpdesk Forms – what the customer puts on their own website.
 *
 * buildConfig() makes the configuration of the helpdesk form, buildSnippet() the HTML to paste into a page and
 * buildPage() a complete standalone page. Both contain one inline script with the source of FormCore.factory and
 * hfRunForm (both are self-contained by design), the configuration, and a call that mounts the form.
 * The builder page loads form-core.js and form-runtime.js as classic scripts before it uses this module.
 */

const UUID_RE = /^[0-9a-f-]{36}$/i;
// Scheme, host name (no user info) and optional port, then an optional plain path (no query, no fragment).
const BASE_RE = /^(https?:\/\/[a-z0-9.-]+(?::\d{1,5})?)(\/[A-Za-z0-9._~%\/-]*)?$/i;
const SITE_KEY_RE = /^[A-Za-z0-9_-]{1,100}$/;
const PAGE_STYLE = [
  '*,*::before,*::after{box-sizing:border-box}',
  'html{-webkit-text-size-adjust:100%;text-size-adjust:100%}',
  'body{margin:0;padding:32px 16px;background:#f6f8fa;color:#1f2328;' +
    'font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,"Noto Sans",sans-serif}',
  'main{max-width:720px;margin:0 auto}',
  '@media (prefers-color-scheme:dark){body{background:#010409;color:#e6edf3}}',
  '@media (max-width:480px){body{padding:16px 0}}'
].join('\n');

function api() {
  const Core = window.FormCore;
  if (!Core || typeof Core.factory !== 'function' || typeof window.hfRunForm !== 'function') {
    throw new Error('Load form-core.js and form-runtime.js before embed.js.');
  }
  return Core;
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Text for HTML element content and quoted attribute values. */
function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, function (c) { return ENTITIES[c]; });
}

/** Text for a double-quoted attribute value; keeps ' readable (the CSP is full of them). */
function escapeAttribute(text) {
  return String(text).replace(/[&<>"]/g, function (c) { return ENTITIES[c]; });
}

/** Text for inside an HTML comment: one line, without "--", "<" or ">". */
function commentText(text) {
  return String(text)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/-{2,}/g, '-')
    .trim();
}

/**
 * Writes every non-ASCII character as a \uXXXX escape, so the script works on pages that are not UTF-8 (and
 * U+2028/U+2029 cannot end a line). Such characters only occur in string literals, regular expressions, comments and
 * JSON strings, where the escape means the same character.
 */
function asciiOnly(text) {
  return text.replace(/[^\u0000-\u007f]/g, function (c) {
    return '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4);
  });
}

/** The source of a self-contained function, checked so that it can sit inside a <script> element. */
function functionSource(fn) {
  const source = String(fn);
  // After an odd number of backslashes, a \uXXXX escape would change the meaning of the character.
  if (/\\[^\u0000-\u007f]/.test(source)) throw new Error('A function source has an escaped non-ASCII character.');
  const ascii = asciiOnly(source);
  if (/<\/script|<!--/i.test(ascii)) throw new Error('A function source contains text that would end the <script> element.');
  return ascii;
}

function mountId(config) {
  if (!api().FORM_KEY_RE.test(String(config.form))) throw new Error('The form key is not valid.');
  return 'hf-form-' + config.form;
}

/**
 * The inline script. It finds its own mount (the element right before it, else the first element with the id that
 * has no form yet), so the same snippet can be pasted more than once, and it defines no globals.
 */
function scriptText(config) {
  const Core = api();
  const id = mountId(config);
  // A published form always sends, whatever config it was built from.
  const shipped = {};
  Object.keys(config).forEach(function (key) { shipped[key] = config[key]; });
  shipped.preview = false;
  return [
    '(function () {',
    '  "use strict";',
    '  var mountId = ' + Core.jsonForScript(id) + ';',
    '  var config = ' + asciiOnly(Core.jsonForScript(shipped)) + ';',
    '  var script = document.currentScript;',
    '  ' + functionSource(window.hfRunForm),
    '  function findMount() {',
    '    var prev = script && script.previousElementSibling;',
    // the shadow root, not data-hf-started: a site that puts back a copy of the page (Turbo) copies the attribute only
    '    if (prev && prev.id === mountId && !prev.shadowRoot) return prev;',
    '    var all = document.querySelectorAll("[id=\\"" + mountId + "\\"]");',
    '    for (var i = 0; i < all.length; i++) if (!all[i].shadowRoot) return all[i];',
    '    return null;',
    '  }',
    '  function start() {',
    '    var mount = findMount();',
    '    if (!mount) return;',
    '    mount.setAttribute("data-hf-started", "");',
    '    hfRunForm((' + functionSource(Core.factory) + ')(), config, mount);',
    '  }',
    '  if (document.readyState === "loading" && !findMount()) document.addEventListener("DOMContentLoaded", start);',
    '  else start();',
    '})();'
  ].join('\n');
}

/**
 * The configuration of the helpdesk form. Throws an Error with a message for the admin when a value is not usable.
 * `def` is the stored definition; only its public part goes to the website.
 */
export function buildConfig(options) {
  const Core = api();
  const o = options || {};
  const base = String(o.base || '').trim().replace(/\/+$/, '');
  if (!BASE_RE.test(base)) throw new Error('Enter the YouTrack address, starting with https://.');
  const carrier = String(o.carrierUuid || '').toLowerCase();
  if (!UUID_RE.test(carrier)) throw new Error('Connect the form to a YouTrack online form first.');
  const form = String(o.formKey || '');
  if (!Core.FORM_KEY_RE.test(form)) throw new Error('The form key is not valid.');
  const rev = Number(o.rev);
  if (!(rev >= 1 && rev <= 1e9 && Math.floor(rev) === rev)) throw new Error('The form version is not valid.');
  const captchaSiteKey = String(o.captchaSiteKey || '').trim();
  if (captchaSiteKey && !SITE_KEY_RE.test(captchaSiteKey)) throw new Error('The reCAPTCHA site key is not valid.');
  return {
    v: 1,
    base: base,
    carrier: carrier,
    form: form,
    rev: rev,
    def: Core.publicDefinition(Core.normalizeDefinition(o.def).def),
    captchaSiteKey: captchaSiteKey,
    cors: o.cors === true,
    preview: false
  };
}

/** HTML to paste into a website: a comment, the mount element and one inline script. */
export function buildSnippet(config) {
  const title = config.def && config.def.title ? config.def.title : config.form;
  return [
    '<!-- ' + commentText('Custom Helpdesk Forms: ' + title + ' (version ' + config.rev + ')') + ' -->',
    '<div id="' + escapeHtml(mountId(config)) + '"></div>',
    '<script>',
    scriptText(config),
    '</script>',
    ''
  ].join('\n');
}

/**
 * Content-Security-Policy of the standalone page: inline script and styles (the form needs them), requests only to
 * YouTrack, and Google's reCAPTCHA when the form uses it.
 */
function contentSecurityPolicy(config) {
  const origin = BASE_RE.exec(config.base)[1].toLowerCase();
  const captcha = Boolean(config.captchaSiteKey);
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'" + (captcha ? ' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/' : ''),
    "style-src 'unsafe-inline'",
    'connect-src ' + origin + (captcha ? ' https://www.google.com/recaptcha/' : ''),
    captcha ? 'frame-src https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/' : '',
    "base-uri 'none'",
    "form-action 'none'"
  ].filter(Boolean).join('; ');
}

/** A complete HTML page that shows only the form, centered, at most 720px wide. */
export function buildPage(config) {
  const Core = api();
  if (!BASE_RE.test(String(config.base))) throw new Error('Enter the YouTrack address, starting with https://.');
  const def = config.def || {};
  return [
    '<!DOCTYPE html>',
    def.locale === Core.AUTO ? '<html>' : '<html lang="' + escapeHtml(Core.locale(def.locale)) + '">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    '<meta http-equiv="Content-Security-Policy" content="' + escapeAttribute(contentSecurityPolicy(config)) + '">',
    '<title>' + escapeHtml(def.title || config.form) + '</title>',
    '<style>',
    PAGE_STYLE,
    '</style>',
    '</head>',
    '<body>',
    '<main>',
    buildSnippet(config) + '</main>',
    '</body>',
    '</html>',
    ''
  ].join('\n');
}
