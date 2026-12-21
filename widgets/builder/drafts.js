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
 * Unsaved changes of the editor, kept in this browser. YouTrack removes the frame of the builder without asking when the admin
 * opens another page, goes back or closes the tab, and the frame's sandbox allows no "Leave site?" question. So the editor
 * keeps its draft in host.storage (YouTrack 2026.2: per app, in the browser, asynchronous, strings, 1 MB for all keys) and
 * offers it again.
 *
 * A key per project, user and form: draft:<project id>:<user id>:<form key>; a new form that was never saved has the form key
 * ''. Value: { v, at, rev, title, base, draft }: `rev` and `base` say which stored version the changes were made to.
 * Every call resolves, also when the storage is missing or full: the drafts are a safety net, not a place to keep forms.
 */
const PREFIX = 'draft:';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export function createDrafts(host, project, user) {
  const storage = host && host.storage && typeof host.storage.setItem === 'function' ? host.storage : null;
  const mine = PREFIX + project.id + ':' + (user || '') + ':';
  const keyOf = (formKey) => mine + (formKey || '');
  const quietly = async (work, fallback) => {
    try {
      return storage ? await work() : fallback;
    } catch (e) {
      return fallback;
    }
  };
  const parse = (text) => {
    try {
      const data = JSON.parse(text);
      return data && data.v === 1 && data.draft && typeof data.draft === 'object' && Array.isArray(data.draft.fields) ? data : null;
    } catch (e) {
      return null;
    }
  };

  const drafts = {
    available: !!storage,

    /** The draft of a form ('' for a new one), or null. */
    read: (formKey) => quietly(async () => parse(await storage.getItem(keyOf(formKey))), null),

    /** Keeps `data` ({ rev, title, base, draft }). When the storage is full, the oldest drafts of this user make room. */
    write: (formKey, data) => quietly(async () => {
      const text = JSON.stringify(Object.assign({ v: 1, at: Date.now() }, data));
      try {
        await storage.setItem(keyOf(formKey), text);
      } catch (e) {
        const others = (await drafts.list()).filter((d) => d.formKey !== (formKey || '')).sort((a, b) => a.at - b.at);
        for (const old of others) {
          await storage.removeItem(keyOf(old.formKey));
          try {
            await storage.setItem(keyOf(formKey), text);
            return;
          } catch (again) {
            // still too much: the next one
          }
        }
      }
    }),

    remove: (formKey) => quietly(() => storage.removeItem(keyOf(formKey))),

    /** The drafts of this project and user, newest first: [{ formKey, title, at, rev }]. Old ones are removed. */
    list: () => quietly(async () => {
      const found = [];
      for (const key of (await storage.getKeys()).filter((k) => k.indexOf(mine) === 0)) {
        const data = parse(await storage.getItem(key));
        if (!data || !(Date.now() - data.at < MAX_AGE_MS)) await storage.removeItem(key);
        else found.push({ formKey: key.slice(mine.length), title: String(data.title || ''), at: data.at, rev: data.rev });
      }
      return found.sort((a, b) => b.at - a.at);
    }, [])
  };
  return drafts;
}
