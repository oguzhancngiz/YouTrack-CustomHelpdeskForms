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
 * The links of a form:
 *   - the direct link: YouTrack's own page of the online form, which the builder fills with the fields of the custom form
 *     (online-form.js). It never changes;
 *   - the address of a page on the admin's own website (Form.pageUrl), only kept for copying.
 * "Open form" opens a direct link as visitors see it (visitorLink).
 */
import { h, button, announce, copyText } from './ui.js';

const FormCore = window.FormCore;
const COPIED_MS = 2000;
const APP_FILES = '/api/appResources/';

/** The YouTrack that serves this builder, with its context path ('' in the development preview). */
function servedFrom() {
  const at = import.meta.url.indexOf(APP_FILES);
  return at > 0 ? import.meta.url.slice(0, at) : '';
}

/** YouTrack's own page of the online form. */
export function directLink(form, base) {
  return (base || servedFrom()).replace(/\/+$/, '') + '/form/' + form.carrier.uuid;
}

const DIRECT = /^(.*)\/form\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

/**
 * The address that shows a direct link as people who are not signed in see it. On /form/{uuid} YouTrack makes a signed-in
 * person the reporter and hides the box for the email address, so the admin would not see what customers see;
 * /form-without-authorization?id={uuid} shows the page without the sign-in (measured 2026-12-21). Other addresses stay.
 */
export function visitorLink(url) {
  const m = DIRECT.exec(String(url || ''));
  return m ? m[1] + '/form-without-authorization?id=' + m[2] : url;
}

/** { url } from what the admin typed, or { error }. A missing protocol becomes https://. */
export function readPageUrl(value) {
  const v = String(value || '').trim();
  if (!v) return { error: 'Enter the address of the page that shows this form.' };
  if (/^(file:|[a-z]:[\\/])/i.test(v)) {
    return { error: 'This is a file on your computer, so customers cannot open it. Upload it to your website, then enter its address there.' };
  }
  let url = null;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : 'https://' + v);
  } catch (e) {
    url = null;
  }
  const clean = url ? FormCore.cleanPageUrl(url.href) : '';
  if (!clean) return { error: 'Enter a web address like https://www.example.com/support.html.' };
  if (/\/form\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?$/i.test(url.pathname)) {
    return { error: 'This is the direct link of a YouTrack online form. It works without saving it here. Enter the address of ' +
      'a page on your own website.' };
  }
  return { url: clean };
}

/**
 * The buttons "Copy link" and "Open form". `field`: the box that shows the link, if there is one; it is selected when the
 * browser refuses to copy. `onBlocked(text)` shows that it refused.
 */
export function linkButtons({ url, idPrefix, describedBy, onBlocked, field = null, primary = false, small = true }) {
  const copy = button('Copy link', {
    id: idPrefix + 'copy',
    small,
    variant: primary ? 'primary' : 'default',
    describedBy,
    onClick: async (event, btn) => {
      if (!(await copyText(url, null))) {
        onBlocked(field
          ? 'Copying is blocked here. The link is selected: press Ctrl+C (Cmd+C on a Mac).'
          : 'Copying is blocked here. Open the link and copy its address from the browser.');
        if (field) document.getElementById(field.id)?.focus();
        return;
      }
      btn.textContent = 'Copied';
      announce('The link is copied.');
      window.setTimeout(() => { btn.textContent = 'Copy link'; }, COPIED_MS);
    }
  });
  const visitor = visitorLink(url);
  const open = h('a', {
    id: idPrefix + 'open', class: 'hf-btn hf-btn-default' + (small ? ' hf-btn-small' : ''), href: visitor, target: '_blank', rel: 'noopener noreferrer',
    text: 'Open form', title: visitor !== url ? 'Opens the form as your customers see it, also while you are signed in.' : undefined,
    attrs: { 'aria-describedby': describedBy }
  });
  return [copy, open];
}
