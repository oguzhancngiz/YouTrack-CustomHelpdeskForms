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
 * DEVELOPMENT ONLY – not part of the app package.
 *
 * A YouTrack for several windows of the builder at once, with visitors who send requests: the REST API of fake-host.js, and
 * the real backend.js and intake.js on stand-ins of the scripting API. scenarios.js has what happens in it.
 */
(function () {
  'use strict';

  const Core = window.FormCore;
  const yt = window.FakeYouTrack;
  const nap = (ms) => new Promise((done) => setTimeout(done, ms));
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const W = window.World = { yt, nap, problems: [], tabs: [], download: '', pending: 0, kept: new Map(),
    // beforePost(path, body): a promise that a request to YouTrack waits for, like the question to the admin
    // beforeBackend(path): the same for the app's own backend
    // loseAnswers: the backend does its work, but its answers do not arrive
    beforePost: null, beforeBackend: null, loseAnswers: false };

  // ---------------------------------------------------------------- scripting API

  const tagData = {};
  const tagOf = (tag) => ({
    name: tag.name, owner: { login: tag.owner.login }, permittedTagUsers: { forEach() {} }, permittedTagUserGroups: { forEach(f) { f({ name: 'All Users' }); } },
    extensionProperties: tagData[tag.id] = tagData[tag.id] || { hfTag: null }
  });
  const modules = {
    '@jetbrains/youtrack-scripting-api/entities': {
      Issue: { onChange: (rule) => rule },
      Tag: {
        findByExtensionProperties: (query) => ({ first: () => yt.tags.filter((tag) => (tagData[tag.id] || {}).hfTag === query.hfTag).map(tagOf)[0] || null }),
        findByName: (name) => ({ forEach: (f) => yt.tags.filter((tag) => tag.name === name).forEach((tag) => f(tagOf(tag))) })
      }
    },
    '@jetbrains/youtrack-scripting-api/workflow': { check(ok, message) { if (!ok) throw new Error('REFUSED ' + message); } },
    './form-core': Core
  };
  const fieldData = {};
  function projectField(raw) {
    const pf = { name: raw.field.name, typeName: raw.field.fieldType.id, localizedName: raw.field.localizedName || null, defaultValues: [], valuesCondition: null,
      extensionProperties: fieldData[raw.id] = fieldData[raw.id] || { hfLabel: null } };
    pf.isVisibleInIssue = (issue) => {
      if (!raw.condition) return true;
      const names = [].concat(issue.raw[raw.condition.field.field.name] || []).map((v) => v.name);
      return names.length ? raw.condition.values.some((v) => names.indexOf(v.name) >= 0) : !!raw.condition.showForNullValue;
    };
    if (raw.bundle) {
      pf.findValueByName = (name) => {
        const value = raw.bundle.values.find((v) => v.name === name);
        return value ? { name: value.name, isArchived: !!value.archived } : null;
      };
    }
    return pf;
  }
  const project = {
    key: 'HELP', name: 'Helpdesk', extensionProperties: { hfStore: null },
    findFieldByName: (name) => yt.customFields.filter((x) => x.field.name.toLowerCase() === String(name).toLowerCase()).map(projectField)[0] || null,
    get fields() { return yt.customFields.map(projectField); }
  };
  let endpoints = null;
  let rule = null;
  W.ready = Promise.all(['backend.js', 'intake.js'].map(async (file) => {
    const source = await (await fetch('../../' + file)).text();
    const module = { exports: {} };
    new Function('module', 'exports', 'require', 'console', source)(module, module.exports, (name) => modules[name], { log() {} });
    return module.exports;
  })).then(([backend, intake]) => {
    endpoints = backend.httpHandler.endpoints;
    rule = intake.rule;
  });

  /** How many drafts the builder keeps in host.storage. */
  yt.kept = async () => { await nap(400); return Array.from(W.kept.keys()).filter((key) => key.startsWith('draft:')).length; };
  /** Time passes: the note of the view that a reload opens again (place.js) is too old now. */
  W.later = () => { Array.from(W.kept.keys()).filter((key) => key.startsWith('place:')).forEach((key) => W.kept.delete(key)); };
  W.store = () => Core.normalizeStore(JSON.parse(project.extensionProperties.hfStore || 'null'));
  W.form = (key) => W.store().forms[key];

  function callBackend(method, path, body, query) {
    const answer = { code: 200, body: null };
    endpoints.find((e) => e.method === method && e.path === path).handle({
      currentUser: { login: 'admin', hasPermission: () => true, isInGroup: () => true }, project,
      request: { json: () => copy(body || {}), getParameter: (name) => (query || {})[name] },
      response: { set code(v) { answer.code = v; }, json(v) { answer.body = copy(v); } }
    });
    if (answer.code >= 400) throw yt.fail(answer.code, answer.body);
    return answer.body;
  }
  /** What another admin does meanwhile, without a window. */
  W.other = (path, body) => callBackend('POST', path, Object.assign({ rev: W.store().rev }, body));

  // ---------------------------------------------------------------- the host of the windows

  const counted = (work) => async (path, opts = {}) => {
    W.pending += 1;
    try {
      await nap(0);
      return await work(String(path), opts, opts.method || 'GET');
    } finally {
      W.pending -= 1;
    }
  };
  W.host = {
    fetchApp: counted(async (path, opts, method) => {
      const name = path.replace(/^backend\//, '');
      if (W.beforeBackend) await W.beforeBackend(name);
      const answer = callBackend(method, name, opts.body, opts.query);
      if (W.loseAnswers && method === 'POST') throw new TypeError('Failed to fetch');
      return answer;
    }),
    // host.storage: in the browser, so it outlives a window of the builder
    storage: {
      getItem: async (key) => (W.kept.has(key) ? W.kept.get(key) : null),
      setItem: async (key, value) => { W.kept.set(key, String(value)); },
      removeItem: async (key) => { W.kept.delete(key); },
      clear: async () => { W.kept.clear(); },
      getKeys: async () => Array.from(W.kept.keys())
    },
    fetchYouTrack: counted(async (path, opts, method) => {
      if (method !== 'GET' && W.beforePost) await W.beforePost(path, opts.body);
      const answer = yt.clone(yt.youtrack(path, method, copy(opts.body === undefined ? {} : opts.body)));
      return opts.query && opts.query.fields ? yt.only(answer, opts.query.fields) : answer;
    })
  };

  // ---------------------------------------------------------------- visitors

  let number = 200;
  const channels = {};
  /** A request through an online form: { email, summary, description, fields: [{ id, value }] } → { status, message | issue }. */
  W.request = (uuid, payload) => {
    const online = yt.feedbackForms.find((f) => f.uuid === uuid);
    if (!online || online.disabled) return { status: 404 };
    if (online.useCaptcha && !payload.captchaToken) return { status: 403, message: 'invalid_captcha' };
    const raw = {};
    const fields = {};
    const issue = { raw, fields, project, tags: [], tag(tag) { this.tags.push(tag.name); }, becomesReported: true, id: 'HELP-' + (++number),
      summary: payload.summary || '', description: payload.description || '', reporter: { email: payload.email } };
    yt.customFields.forEach((x) => {
      const { name } = x.field;
      Object.defineProperty(fields, name, { get: () => raw[name], set: (v) => { raw[name] = v; } });
    });
    (payload.fields || []).forEach((f) => { raw[yt.customFields.find((x) => x.id === f.id).field.name] = f.value; });
    issue.channel = { name: online.title, extensionProperties: channels[online.id] = channels[online.id] || { hfCarrier: null } };
    try {
      if (rule.guard({ issue })) rule.action({ issue });
    } catch (e) {
      return { status: 400, message: e.message };
    }
    return { status: 200, issue };
  };
  W.submitFetch = counted(async (url, init) => {
    W.request(/\/feedbackForms\/([0-9a-f-]{36})\/submit/.exec(url)[1], JSON.parse(init.body.get('feedbackForm')));
    return { type: 'opaque', ok: false, status: 0 };
  });

  /** The boxes of the page behind a direct link: [{ id, title }], or null when it does not open. */
  W.openPage = (uuid) => {
    const online = yt.feedbackForms.find((f) => f.uuid === uuid);
    if (!online || online.disabled) return null;
    return online.blocks.slice().sort((a, b) => a.ordinal - b.ordinal).map((block) => {
      if (block.$type === 'TextFeedbackBlock') return { title: block.text };
      const x = block.projectField && yt.customFields.find((y) => y.id === block.projectField.id);
      return x ? { id: x.id, title: x.field.localizedName || x.field.name } : { title: block.$type.replace('FeedbackBlock', '') };
    });
  };
  /** Sends a page that was opened before (openPage): every label field gets `answers[its title]`. */
  W.sendPage = (uuid, page, answers) => {
    const r = W.request(uuid, { email: 'visitor@example.org', fields: page.filter((box) => box.id && answers[box.title] !== undefined).map((box) => ({ id: box.id, value: answers[box.title] })) });
    return r.issue ? r.issue.summary + ' | ' + r.issue.description.split('\n\n_Sent')[0] : r.message;
  };

  // ---------------------------------------------------------------- windows

  const fire = (el, type) => el.dispatchEvent(new (el.ownerDocument.defaultView.Event)(type, { bubbles: true }));
  const isShown = (el) => !!el && el.isConnected && !el.closest('[hidden]');

  /** Waits until nothing is on its way any more. */
  W.settle = async () => {
    for (let quiet = 0, tries = 0; quiet < 3; tries++) {
      await nap(5);
      quiet = W.pending || W.tabs.some((tab) => tab.win.timers.size) ? 0 : quiet + 1;
      if (tries > 1500) throw new Error('does not settle');
    }
    await nap(20); // dialogs open after an IntersectionObserver callback
    if (W.pending || W.tabs.some((tab) => tab.win.timers.size)) await W.settle();
  };
  W.until = async (what) => {
    for (let i = 0; i < 500; i++) {
      const got = what();
      if (got) return got;
      await nap(10);
    }
    throw new Error('waited for nothing: ' + what);
  };

  /** Opens a window with the builder. `el(id)`, `$`, `$$` look things up in it; `click`, `type`, `pick` act like an admin. */
  W.open = async () => {
    const frame = document.createElement('iframe');
    frame.src = 'tab.html?' + Math.random();
    document.body.append(frame);
    const tab = { get win() { return frame.contentWindow; }, get doc() { return frame.contentDocument; } };
    tab.$ = (css) => tab.doc.querySelector(css);
    tab.$$ = (css) => Array.from(tab.doc.querySelectorAll(css));
    tab.el = (id) => tab.doc.getElementById(id);
    tab.text = (what) => { const el = typeof what === 'string' ? tab.$(what) : what; return el ? el.textContent : ''; };
    tab.dialog = () => tab.$('dialog[open]');
    tab.close = () => { frame.remove(); W.tabs.splice(W.tabs.indexOf(tab), 1); };
    /** Clicks a button by its id or its text, without waiting. */
    tab.press = (name) => {
      const button = tab.el(name) || Array.from((tab.dialog() || tab.doc).querySelectorAll('button, summary')).find((b) => b.textContent.trim().startsWith(name) && isShown(b));
      if (!button) throw new Error('no button ' + name + ' in ' + tab.text('main').slice(0, 400));
      button.click();
    };
    tab.click = async (name) => { tab.press(name); await W.settle(); };
    /** Opens what hides a control, as a person has to. */
    const reveal = (el) => {
      const row = el.closest('.hf-field');
      const edit = row && row.querySelector('.hf-field-edit');
      if (edit && edit.getAttribute('aria-expanded') !== 'true') edit.click();
      for (let d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
      el.focus();
    };
    tab.type = (id, value) => { reveal(tab.el(id)); tab.el(id).value = value; fire(tab.el(id), 'input'); };
    /** Picks the entry of a list whose text starts with `text`. */
    tab.pick = async (id, text) => {
      const list = tab.el(id);
      const option = Array.from(list.options).find((o) => o.textContent.startsWith(text));
      if (!option) throw new Error('no entry ' + text + ' in ' + id);
      reveal(list);
      fire(list, 'pointerdown');
      list.value = option.value;
      fire(list, 'change');
      await W.settle();
      tab.doc.activeElement.blur();
      await W.settle();
    };
    /** The id of a control in the nth field of the editor. */
    tab.of = (n, what) => tab.$$('.hf-fields > li.hf-field').filter((row) => row.querySelector('.hf-field-grip'))[n].id + '-' + what;
    tab.newForm = async (title) => { await tab.click(isShown(tab.el('hf-new')) ? 'hf-new' : 'hf-empty-create'); tab.type('hf-set-title', title); };
    tab.addText = async (label) => { await tab.click('hf-pal-basic-text'); tab.type(tab.of(tab.$$('.hf-field-grip').length - 1, 'label'), label); };
    tab.publish = async () => { await tab.click('hf-publish-top'); await tab.click('hf-carrier-create'); };
    tab.save = async () => { await tab.click('hf-save-top'); return tab.text('.hf-messages'); };
    W.tabs.push(tab);
    await W.until(() => tab.doc && tab.$('.hf-view h1'));
    await W.settle();
    return tab;
  };
})();
