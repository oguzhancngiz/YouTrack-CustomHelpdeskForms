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
 * Follows the YouTrack theme inside the widget frame. YouTrack marks dark mode with the class ring-ui-theme-dark on
 * <body>; the builder also reads the body background, and mirrors the result to :root (data-theme, color-scheme and
 * Ring UI's `dark` class) so the whole document, scrollbars included, uses the same theme.
 * builder.css never paints the body itself, so this check cannot feed on its own result.
 */

function parseRgb(color) {
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/i.exec(String(color || ''));
  if (!m) return null;
  let alpha = m[4] === undefined ? 1 : parseFloat(m[4]);
  if (m[4] && m[4].endsWith('%')) alpha /= 100;
  return { r: +m[1], g: +m[2], b: +m[3], a: alpha };
}

function luminance(rgb) {
  return (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
}

function isDark() {
  const body = document.body;
  if (!body) return false;
  if (body.classList.contains('ring-ui-theme-dark')) return true;
  const rgb = parseRgb(getComputedStyle(body).backgroundColor);
  // A transparent body tells nothing about the theme.
  if (!rgb || rgb.a === 0) return false;
  return luminance(rgb) < 0.5;
}

function apply() {
  const dark = isDark();
  const root = document.documentElement;
  root.style.colorScheme = dark ? 'dark' : 'light';
  root.dataset.theme = dark ? 'dark' : 'light';
  root.classList.toggle('dark', dark);
  // The helpdesk form in the preview has its own light and dark looks; data-hf-theme picks the one that matches.
  document.querySelectorAll('.hf-preview-mount').forEach((mount) => { mount.dataset.hfTheme = root.dataset.theme; });
}

/** 'dark' or 'light', as last applied to the document. */
export function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

export function initTheme() {
  apply();
  new MutationObserver(apply).observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
}
