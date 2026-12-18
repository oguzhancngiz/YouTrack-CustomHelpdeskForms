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
 * Custom Helpdesk Forms – builder widget (Project settings > Channels, HELPDESK_CHANNEL).
 * Registers with YouTrack, loads the project's store and switches between the views:
 * form list → editor → publish and share.
 */
import { initTheme } from './theme.js';
import { createApi } from './api.js';
import { h, errorNotice, loader, put, showTop } from './ui.js';
import { setSiteLanguage } from './model.js';
import { mountList } from './view-list.js';
import { mountEditor } from './view-editor.js';
import { mountPublish } from './view-publish.js';

const FormCore = window.FormCore;
const VIEWS = { list: mountList, editor: mountEditor, publish: mountPublish };

initTheme();
const root = document.getElementById('app');

/** YouTrack's address with its context path: the part of the frame address before /api/appResources/. */
function defaultBase() {
  const uri = String(document.baseURI || '');
  const at = uri.indexOf('/api/appResources/');
  return at > 0 ? uri.slice(0, at) : new URL(uri).origin;
}

function createApp(host, entity) {
  const app = {
    host,
    project: { id: String(entity.id || ''), key: String(entity.key || entity.shortName || ''), name: String(entity.name || '') },
    store: FormCore.normalizeStore(null),
    base: defaultBase(),
    cache: { fields: null, tags: null, stamps: new Map() },
    current: null
  };
  app.setStore = (raw) => {
    app.store = FormCore.normalizeStore(raw);
  };
  app.api = createApi({ host, project: app.project, getStore: () => app.store, setStore: app.setStore });

  /** Opens a view after the current one agreed to close (the editor asks about unsaved changes). */
  app.go = async (name, params = {}) => {
    if (app.current && !(await app.current.canLeave())) return false;
    const switching = !!app.current;
    // another admin, or another tab, may have changed the forms since the last answer
    if (switching) await app.api.loadStore().catch(() => {});
    if (app.current) app.current.destroy();
    const view = VIEWS[name](app, params);
    app.current = view;
    put(root, view.el);
    // Views that look up their own nodes by id render after they are in the document.
    if (view.mounted) view.mounted();
    const heading = view.el.querySelector('h1');
    if (heading) heading.focus({ preventScroll: true });
    // the new view starts at its top, wherever the admin had scrolled to in the one before
    if (switching && !params.open) showTop();
    return true;
  };
  return app;
}

async function boot(app) {
  put(root, loader('Loading forms…'));
  try {
    const [res, language] = await Promise.all([app.api.loadStore(), app.api.language()]);
    setSiteLanguage(language);
    if (res.project && typeof res.project === 'object') {
      app.project.key = String(res.project.key || app.project.key);
      app.project.name = String(res.project.name || app.project.name || app.project.key);
    }
    await app.go('list');
  } catch (e) {
    put(root, h('div', { class: 'hf-view' },
      h('h1', { class: 'hf-title', text: 'Custom helpdesk forms' }),
      errorNotice(e, () => boot(app))));
  }
}

function fatal(message) {
  put(root, h('div', { class: 'hf-view' },
    h('h1', { class: 'hf-title', text: 'Custom helpdesk forms' }),
    errorNotice(message)));
}

if (!FormCore) {
  fatal('The builder could not load its files. Reload the page; if this keeps happening, reinstall the app.');
} else if (!window.YTApp || typeof window.YTApp.register !== 'function') {
  fatal('Open this page from YouTrack: Project settings > Channels.');
} else {
  try {
    const host = await window.YTApp.register();
    const entity = window.YTApp.entity || {};
    if (!entity.id) throw new Error('YouTrack did not tell the builder which project it belongs to. Reload the page.');
    await boot(createApp(host, entity));
  } catch (e) {
    fatal(e);
  }
}
