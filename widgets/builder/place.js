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
 * Where the admin is in the builder, so that a reload of the page opens the same form again. YouTrack tells a widget of the
 * project settings neither the address of its page nor that the page was reloaded (host API 2026.2: host.navigation is only
 * for full-page widgets), and the frame has no sessionStorage. So an open page notes its view with the time in host.storage
 * every BEAT_MS while it is visible, and at once when it becomes visible again. A new page opens the noted form when
 * the note is from a moment ago (BACK_MS) and nobody renews it any more: the page that wrote it is gone, as after a reload,
 * or after a short visit to another page of YouTrack. While another page of the builder is still open, a new one starts at
 * the list. Writing on pagehide would not help: a reload ends the page of YouTrack before it could store anything.
 *
 * Key: place:<project id>:<user id>. Value: { name, key, at, page }. Every call resolves, also without the storage.
 * The time is the one of the computer (performance), the same in every page; the development preview speeds up Date and
 * setTimeout in each window, but not setInterval, which the beats and the wait use.
 */
const PREFIX = 'place:';
const BACK_MS = 30 * 1000;
const BEAT_MS = 2 * 1000;
const VIEWS = ['editor', 'publish'];

const clock = () => (typeof performance !== 'undefined' && performance.timeOrigin ? performance.timeOrigin + performance.now() : Date.now());

export function createPlace(host, project, user, { now = clock, win = window, beat = BEAT_MS } = {}) {
  const storage = host && host.storage && typeof host.storage.setItem === 'function' ? host.storage : null;
  const key = PREFIX + project.id + ':' + (user || '');
  const page = Math.random().toString(36).slice(2);
  let current = null;
  let timer = 0;

  const get = async () => {
    try {
      const value = JSON.parse((await storage.getItem(key)) || 'null');
      return value && typeof value.at === 'number' ? value : null;
    } catch (e) {
      return null;
    }
  };
  const write = () => {
    if (!storage || !current) return Promise.resolve();
    try {
      return Promise.resolve(storage.setItem(key, JSON.stringify(Object.assign({}, current, { at: now(), page })))).catch(() => {});
    } catch (e) {
      return Promise.resolve();
    }
  };
  const visible = () => win.document.visibilityState !== 'hidden';
  const start = () => {
    if (timer) return;
    timer = win.setInterval(() => { if (visible()) write(); }, beat);
    win.document.addEventListener('visibilitychange', () => { if (visible()) write(); });
  };

  return {
    /** The view to open again: { name, key }, or null. Waits a little longer than one beat when there is one to check. */
    async read() {
      if (!storage) return null;
      const first = await get();
      const age = first ? now() - first.at : -1;
      if (!first || age < 0 || age > BACK_MS || VIEWS.indexOf(first.name) < 0) return null;
      await new Promise((done) => { const id = win.setInterval(() => { win.clearInterval(id); done(); }, beat + 600); });
      const later = await get();
      if (later && later.at > first.at) return null; // another page of the builder is open
      return { name: first.name, key: typeof first.key === 'string' ? first.key : '' };
    },
    /** The view that is open now. */
    set(name, params = {}) {
      current = { name, key: typeof params.key === 'string' ? params.key : '' };
      start();
      return write();
    }
  };
}
