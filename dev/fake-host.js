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
 * A fake YouTrack host for the builder: window.YTApp.register() returns a host whose fetchApp / fetchYouTrack answer
 * from memory, following the backend contract in CONTRACT.md (rev checks → 409 with the store, invalid definitions →
 * 400 { error: 'invalid', errors }). It also intercepts fetch() to the carrier's /submit endpoint and plays the
 * intake rule for setup tickets, so the whole publish flow can be clicked through.
 *
 * Load after form-core.js and before builder.js. Serve the helpdesk-forms folder over HTTP (ES modules do not load
 * from file://), for example `python -m http.server 8000`, then open /dev/builder-dev.html.
 */
(function () {
  'use strict';

  const Core = window.FormCore;
  const PROJECT = { id: '0-4', key: 'HELP', name: 'Helpdesk' };
  const FEEDBACK_PATH = 'admin/projects/' + PROJECT.id + '/plugins/helpDeskSettings/feedbackForms';
  const SITE_KEY = '6LcFakeSiteKeyForDevelopmentOnly000000000';
  // declineIn: the YouTrack write (counted from 1) that the admin "declines" in the approval prompt; 0 = none.
  const flags = { adminEmail: 'admin@example.com', bindFails: false, captchaKeys: true, latency: true, declineIn: 0, approval: false, noFieldRights: false };
  let issueSeq = 120;
  const issues = new Set(['HELP-101']);

  // ---------------------------------------------------------------- data

  const ENTITIES = { enum: 'Enum', ownedField: 'Owned', version: 'Version', build: 'Build', text: 'Text', user: 'User' };
  const entityOf = (type) => (ENTITIES[type.replace(/\[.*$/, '')] || 'Simple') + 'ProjectCustomField';

  function bundleField(id, name, type, values, archived) {
    return {
      id, $type: entityOf(type), isPublic: true, canBeEmpty: true, field: { id: '58-' + id.split('-')[1], name, fieldType: { id: type } },
      bundle: { values: values.map((n) => ({ name: n, archived: false })).concat((archived || []).map((n) => ({ name: n, archived: true }))) }
    };
  }

  function simpleField(id, name, type) {
    return { id, $type: entityOf(type), isPublic: true, canBeEmpty: true, field: { id: '58-' + id.split('-')[1], name, fieldType: { id: type } }, bundle: null };
  }

  const customFields = [
    Object.assign(bundleField('92-1', 'Priority', 'enum[1]', ['Critical', 'Major', 'Normal', 'Minor'], ['Show-stopper']), { canBeEmpty: false }),
    bundleField('92-2', 'Product', 'enum[*]', ['Web app', 'Mobile app', 'API']),
    bundleField('92-3', 'Affected version', 'version[1]', ['1.0', '1.1', '2.0'], ['0.9']),
    Object.assign(simpleField('92-4', 'Customer ID', 'string'), { isPublic: false }),
    simpleField('92-5', 'Order number', 'integer'),
    simpleField('92-6', 'Due Date', 'date'),
    simpleField('92-7', 'Notes', 'text'),
    simpleField('92-8', 'Assignee', 'user[1]'),
    simpleField('92-9', 'First Reply', 'date and time'),
    Object.assign(simpleField('92-10', 'Serial number', 'string'), { canBeEmpty: false, condition: { showForNullValue: false, field: { field: { name: 'Product' } }, values: [{ name: 'Desktop app' }] } }),
    Object.assign(bundleField('92-11', 'Build', 'build[1]', Array.from({ length: 230 }, (x, i) => 'b' + (i + 1))), {})
  ];

  const tags = [
    { id: '6-1', name: 'needs-triage', owner: { login: 'admin', name: 'Ada Admin' }, visibleFor: null,
      readSharingSettings: { permittedGroups: [{ name: 'All Users' }], permittedUsers: [] } },
    { id: '6-2', name: 'vip', owner: { login: 'admin', name: 'Ada Admin' }, visibleFor: null,
      readSharingSettings: { permittedGroups: [], permittedUsers: [] } }
  ];
  const tagStamps = {};

  function block(type, ordinal, fieldName, required) {
    return { id: '130-' + Math.floor(Math.random() * 1e6), $type: type, ordinal, required: type === 'EmailFeedbackBlock' || !!required,
      projectField: fieldName ? { id: '92-1', field: { name: fieldName } } : null };
  }

  const carrierStamp = 'DevCarrierStamp000000001';
  const feedbackForms = [
    { id: '120-1', uuid: '3f6c1a52-8d0e-4b7f-9a21-5c4d3e2f1a01', title: 'Support', disabled: false, useCaptcha: false,
      allowedOrigins: null, stamp: '',
      blocks: [block('EmailFeedbackBlock', 0), block('SummaryFeedbackBlock', 1), block('DescriptionFeedbackBlock', 2),
        block('CustomFieldFeedbackBlock', 3, 'Priority')] },
    { id: '120-2', uuid: '9b2e4d71-0c3a-4f6e-8d15-7a6b5c4d3e02', title: 'Custom form: Support request', disabled: false,
      useCaptcha: true, allowedOrigins: 'www.example.com', stamp: carrierStamp,
      blocks: [block('EmailFeedbackBlock', 0), block('SummaryFeedbackBlock', 1), block('DescriptionFeedbackBlock', 2),
        block('AttachmentsFeedbackBlock', 3)] },
    // No Email and Summary (the builder adds them, two writes) and a required custom field (the setup is refused).
    { id: '120-3', uuid: '5d8a2c64-1e7b-4a90-b3f2-6c5d4e3f2a03', title: 'Sales', disabled: false, useCaptcha: false,
      allowedOrigins: null, stamp: '',
      blocks: [block('DescriptionFeedbackBlock', 0), block('CustomFieldFeedbackBlock', 1, 'Priority', true)] }
  ];

  function initialStore() {
    const v1 = Core.newDefinition('en');
    const v2 = JSON.parse(JSON.stringify(v1));
    v2.intro = 'Tell us what happened. We answer within one working day.';
    v2.fields.push(
      { key: 'priority', label: 'How urgent is it?', help: '', placeholder: '', required: true, input: 'radio',
        options: ['Critical', 'Major', 'Normal', 'Minor'], target: { kind: 'field', id: '92-1', name: 'Priority', type: 'enum[1]' } },
      { key: 'product', label: 'Products', help: 'Choose all that apply.', placeholder: '', required: false, input: 'multiselect',
        options: ['Web app', 'Mobile app', 'Desktop app'], target: { kind: 'field', id: '92-2', name: 'Product', type: 'enum[*]' } },
      { key: 'phone', label: 'Phone (optional)', help: '', placeholder: '', required: false, input: 'tel', options: [], target: { kind: 'line' } }
    );
    v2.attachments = { enabled: true, label: '', maxFiles: 3 };
    v2.presets = { fields: [{ target: { kind: 'field', id: '92-3', name: 'Affected version', type: 'version[1]' }, value: '2.0' }], tags: [] };
    const now = Date.now();
    return Core.normalizeStore({
      rev: 7,
      forms: {
        'support-request': {
          status: 'live', rev: 2, def: v2, history: [{ rev: 1, def: v1 }],
          carrier: { uuid: feedbackForms[1].uuid, formId: '120-2', title: feedbackForms[1].title, stamp: carrierStamp,
            bound: true, boundAt: now - 3 * 864e5, setupIssue: 'HELP-101' },
          origins: ['www.example.com'], updatedAt: now - 864e5, updatedBy: 'admin'
        }
      },
      pending: {}
    });
  }

  let store = initialStore();

  // ---------------------------------------------------------------- helpers

  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  function wait() {
    const ms = flags.latency ? 120 + Math.random() * 380 : 0;
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Plays YouTrack's approval prompt: it covers the app and has its buttons at the top of the frame. */
  function askApproval() {
    return new Promise((resolve, reject) => {
      const cover = document.createElement('div');
      cover.id = 'dev-approval';
      cover.style.cssText = 'position:absolute;inset:0;z-index:10;padding:14px;background:#f6f8fa;color:#1f2328;font:13px system-ui';
      cover.style.height = document.documentElement.scrollHeight + 'px';
      cover.append('The Custom Helpdesk Forms app wants to send a request (development). ');
      [['Approve once', resolve], ['Decline', () => reject(new Error('The request was declined.'))]].forEach(([text, act]) => {
        const b = document.createElement('button');
        b.textContent = text;
        b.addEventListener('click', () => { cover.remove(); act(); });
        cover.append(b, ' ');
      });
      document.body.append(cover);
    });
  }

  function fail(status, data) {
    const error = new Error('Request failed with status ' + status);
    error.status = status;
    error.data = data;
    return error;
  }

  function touch() {
    store.rev += 1;
  }

  function checkRev(body) {
    if (!body || body.rev !== store.rev) throw fail(409, { error: 'conflict', store: clone(store) });
  }

  function formOr404(key) {
    const form = store.forms[key];
    if (!form) throw fail(404, { error: 'not_found', message: 'There is no form with the key "' + key + '".' });
    return form;
  }

  function newFormKey(title) {
    let base = String(title || '').toLowerCase().replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (!/^[a-z]/.test(base)) base = 'form-' + base;
    base = base.slice(0, 28).replace(/-+$/, '');
    if (base.length < 2) base = 'form';
    let key = base;
    for (let n = 2; store.forms[key]; n++) key = base + '-' + n;
    return key;
  }

  function cleanOrigins(list) {
    return (Array.isArray(list) ? list : []).map((o) => (typeof o === 'string' ? Core.cleanDomain(o) : '')).filter(Boolean).slice(0, Core.LIMITS.origins);
  }

  function emptyCarrier() {
    return { uuid: '', formId: '', title: '', stamp: '', bound: false, boundAt: 0, setupIssue: '' };
  }

  /** Returns the revisions that did not fit into the history any more. */
  function saveDef(form, def) {
    let dropped = [];
    if (JSON.stringify(form.def) === JSON.stringify(def)) return dropped;
    // like backend.js: a new version only when the page of the form changes
    if (JSON.stringify(Core.publicDefinition(form.def)) !== JSON.stringify(Core.publicDefinition(def))) {
      form.history.unshift({ rev: form.rev, def: form.def });
      dropped = form.history.splice(Core.LIMITS.history).map((h) => h.rev);
      form.rev += 1;
    }
    form.def = def;
    return dropped;
  }

  function stampFeedbackForm(formId, stamp) {
    const ff = feedbackForms.find((f) => f.id === formId);
    if (ff) ff.stamp = stamp;
  }

  // ---------------------------------------------------------------- backend (fetchApp)

  const backend = {
    'GET store': () => ({
      store: clone(store), now: Date.now(), project: PROJECT, fields: customFields.map((pf) => pf.field.name),
      tagOwners: tags.reduce((all, tag) => Object.assign(all, tagStamps[tag.id] && { [tagStamps[tag.id]]: tag.owner.login }), {})
    }),

    'POST form/save': (body) => {
      checkRev(body);
      const norm = Core.normalizeDefinition(body.def);
      if (norm.errors.length) throw fail(400, { error: 'invalid', errors: norm.errors });
      const gone = norm.def.fields.map((f, i) => ({ f, i })).filter(({ f }) => f.target.kind === 'field' && !customFields.some((pf) => pf.field.name === f.target.name));
      if (gone.length) throw fail(400, { error: 'invalid', errors: gone.map(({ f, i }) => ({ path: 'fields.' + i + '.target', code: 'fieldMissing', message: f.label + ': this project has no field "' + f.target.name + '" any more.' })) });
      let key = body.key;
      let form;
      if (key) form = formOr404(key);
      else {
        if (Object.keys(store.forms).length >= Core.LIMITS.forms) throw fail(400, { error: 'limit', message: 'A project can have at most 20 forms.' });
        key = newFormKey(norm.def.title);
        form = { key, status: 'live', rev: (store.last[key] || 0) + 1, def: norm.def, history: [], carrier: emptyCarrier(), origins: [], updatedAt: 0, updatedBy: '' };
        store.forms[key] = form;
      }
      if (body.pageUrl && !Core.cleanPageUrl(body.pageUrl)) throw fail(400, { error: 'invalid', errors: [{ path: 'pageUrl', code: 'pageUrl', message: 'Enter a web address like https://www.example.com/support.html.' }] });
      saveDef(form, norm.def);
      if (body.pageUrl !== undefined) form.pageUrl = Core.cleanPageUrl(body.pageUrl);
      if (body.origins !== undefined) form.origins = cleanOrigins(body.origins);
      form.updatedAt = Date.now();
      form.updatedBy = 'admin';
      touch();
      const known = (ref) => tags.some((tag) => tagStamps[tag.id] === ref.key);
      const warnings = norm.def.presets.tags.map((ref, i) => ({ ref, i })).filter(({ ref }) => !known(ref))
        .map(({ ref, i }) => ({ path: 'presets.tags.' + i, code: 'tagMissing', message: 'The tag "' + ref.name + '" no longer exists, so new tickets do not get it. Remove it or add it again.' }));
      return { store: clone(store), key, warnings };
    },

    'POST form/status': (body) => {
      checkRev(body);
      formOr404(body.key).status = body.status === 'paused' ? 'paused' : 'live';
      touch();
      return { store: clone(store) };
    },

    'POST form/delete': (body) => {
      checkRev(body);
      store.last[body.key] = formOr404(body.key).rev; // the online form keeps its stamp
      delete store.forms[body.key];
      delete store.pending[body.key];
      touch();
      return { store: clone(store) };
    },

    'POST form/retire-history': (body) => {
      checkRev(body);
      const form = formOr404(body.key);
      if (form.carrier.page && form.carrier.page.rev !== form.rev) throw fail(400, { error: 'invalid', message: 'The direct link still shows version ' + form.carrier.page.rev + '. Update it first, or it would stop working.' });
      form.history = [];
      form.carrier.other = null;
      touch();
      return { store: clone(store) };
    },

    'POST carrier/prepare': (body) => {
      checkRev(body);
      const form = formOr404(body.key);
      const stamp = form.carrier.stamp || Core.randomId(24);
      form.carrier = { uuid: String(body.uuid).toLowerCase(), formId: body.formId, title: body.title, stamp, bound: false, boundAt: 0, setupIssue: form.carrier.setupIssue };
      const nonce = Core.randomId(24);
      store.pending[body.key] = { nonce, expires: Date.now() + 15 * 60000 };
      touch();
      return { store: clone(store), nonce };
    },

    'GET carrier/status': (body, query) => {
      const form = formOr404(query && query.key);
      return { bound: form.carrier.bound, boundAt: form.carrier.boundAt, setupIssue: form.carrier.setupIssue };
    },

    'POST carrier/page': (body) => {
      checkRev(body);
      const form = formOr404(body.key);
      const page = Core.normalizePage(body.page);
      const known = !!page && Object.keys(page.fields).every((k) => {
        const pf = Core.LABEL_NAME_RE.test(page.fields[k].name) && customFields.find((x) => x.field.name === page.fields[k].name);
        if (pf) page.fields[k].stamp = labelStamps[pf.id] = labelStamps[pf.id] || Core.randomId(24);
        return !!pf;
      });
      if (!known || !form.carrier.bound || body.uuid !== form.carrier.uuid || !Core.definitionForRevision(form, page.rev)) throw fail(400, { error: 'invalid', message: 'The form changed in the meantime.' });
      if (body.next === true) form.carrier.other = page;
      else if (JSON.stringify(form.carrier.page) !== JSON.stringify(page)) {
        form.carrier.other = form.carrier.page || null;
        form.carrier.page = page;
      }
      touch();
      return { store: clone(store) };
    },

    'POST form/claim': (body) => {
      checkRev(body);
      formOr404(body.key);
      store.claims = Object.assign({}, store.claims);
      body.ids.forEach((id) => { store.claims[id] = Date.now() + 60 * 60000; });
      touch();
      return { store: clone(store) };
    },

    'POST form-field': (body) => {
      checkRev(body);
      store.formField = Core.normalizeFormField(body);
      touch();
      return { store: clone(store) };
    },

    'POST form/labels': (body) => {
      checkRev(body);
      formOr404(body.key).labels = body.labels === true;
      touch();
      return { store: clone(store) };
    },

    'POST carrier/forget-setup': (body) => {
      checkRev(body);
      formOr404(body.key).carrier.setupIssue = '';
      touch();
      return { store: clone(store) };
    },

    'POST tag/stamp': (body) => {
      const tag = tags.find((t) => t.name === body.name && (!body.ownerLogin || t.owner.login === body.ownerLogin));
      if (!tag) throw fail(404, { error: 'not_found', message: 'The tag "' + body.name + '" was not found.' });
      tagStamps[tag.id] = tagStamps[tag.id] || Core.randomId(24);
      return { key: tagStamps[tag.id], name: tag.name };
    },

    'POST import': (body) => {
      checkRev(body);
      const forms = body.forms && typeof body.forms === 'object' ? body.forms : {};
      const errors = [];
      Object.keys(forms).forEach((key) => {
        const norm = Core.normalizeDefinition(forms[key].def);
        norm.errors.forEach((e) => errors.push({ path: key + '.' + e.path, code: e.code, message: key + ': ' + e.message }));
      });
      if (errors.length) throw fail(400, { error: 'invalid', errors });
      const dropped = [];
      Object.keys(forms).forEach((key) => {
        if (!Core.FORM_KEY_RE.test(key)) return;
        const def = Core.normalizeDefinition(forms[key].def).def;
        let form = store.forms[key];
        if (!form) {
          // like backend.js: older versions come along only for new keys and only when the import asks for them
          const rev = Number.isInteger(forms[key].rev) && forms[key].rev >= 1 ? forms[key].rev : 1;
          const seen = new Set();
          const history = body.keepHistory === true && Array.isArray(forms[key].history) ? forms[key].history.filter((x) => {
            if (!x || !Number.isInteger(x.rev) || x.rev < 1 || x.rev >= rev || seen.has(x.rev)) return false;
            if (Core.normalizeDefinition(x.def).errors.length) return false;
            seen.add(x.rev);
            return true;
          }).map((x) => ({ rev: x.rev, def: Core.normalizeDefinition(x.def).def })) : [];
          form = { key, status: 'live', rev, def, history, carrier: emptyCarrier(), origins: [], updatedAt: 0, updatedBy: '' };
          store.forms[key] = form;
          form.status = forms[key].status === 'paused' ? 'paused' : 'live';
          form.origins = cleanOrigins(forms[key].origins);
        } else {
          const revs = saveDef(form, def);
          if (revs.length) dropped.push({ title: def.title, revs });
          // a form that is there keeps its status and its websites, like in backend.js
        }
        form.updatedAt = Date.now();
        form.updatedBy = 'admin';
      });
      store = Core.normalizeStore(store);
      touch();
      return { store: clone(store), dropped };
    }
  };

  // ---------------------------------------------------------------- YouTrack REST (fetchYouTrack)

  function publicFeedbackForm(ff) {
    const copy = clone(ff);
    delete copy.stamp;
    return copy;
  }

  // ---------------------------------------------------------------- custom fields: prototypes, bundles, project fields

  const bundles = {};
  const prototypes = {};
  const labelStamps = {};
  const GROUPS = [
    { id: '4-1', $type: 'AllUsersGroup', name: 'All Users', usersCount: 44 },
    { id: '4-2', $type: 'ProjectTeam', name: 'Helpdesk Team', usersCount: 2 }
  ];
  let entitySeq = 500;

  function bad(text) {
    return fail(400, { error: 'invalid_properties', error_description: text });
  }

  /** The requests that make and change custom fields, answered like the real YouTrack (checked 2026-12-18). */
  function fieldSettings(path, method, body) {
    if (method === 'GET' && path === 'admin/customFieldSettings/customFields') {
      const all = customFields.map((x) => x.field).concat(Object.keys(prototypes).map((id) => prototypes[id]));
      return all.filter((x, i) => all.indexOf(x) === i).map((x) => Object.assign(clone(x), { instances: customFields.filter((y) => y.field === x).map((y) => ({ id: y.id, project: { id: PROJECT.id } })) }));
    }
    if (method !== 'POST') return undefined;
    if (flags.noFieldRights && /^admin\/customFieldSettings/.test(path)) throw fail(403, { error: 'Forbidden', error_description: 'You do not have permissions to create custom fields' });
    if (path === 'admin/customFieldSettings/customFields') {
      if (/:/.test(body.name || '')) throw bad('Character &quot;:&quot; is not allowed in a field name');
      const same = (x) => x.name.toLowerCase() === body.name.toLowerCase() && x.fieldType.id === body.fieldType.id;
      if (customFields.some((x) => same(x.field)) || Object.keys(prototypes).some((id) => same(prototypes[id]))) {
        throw fail(400, { error: 'must-be-unique', error_description: "A field with the name '" + body.name + "' and the '" + body.fieldType.id + "' type already exists. Enter a different name or select another data type." });
      }
      const id = '58-' + entitySeq++;
      prototypes[id] = { id, name: body.name, localizedName: body.localizedName || null, fieldType: { id: body.fieldType.id } };
      return clone(prototypes[id]);
    }
    let m = /^admin\/customFieldSettings\/customFields\/([^/]+)$/.exec(path);
    if (m) {
      const proto = prototypes[m[1]] || (customFields.find((x) => x.field.id === m[1]) || {}).field;
      if (!proto) throw fail(404, { error: 'Not Found' });
      if (body.name !== undefined) {
        if (/:/.test(body.name)) throw bad('Character &quot;:&quot; is not allowed in a field name');
        const all = customFields.map((x) => x.field).concat(Object.keys(prototypes).map((id) => prototypes[id]));
        if (all.some((x) => x !== proto && x.name.toLowerCase() === body.name.toLowerCase() && x.fieldType.id === proto.fieldType.id)) throw fail(400, { error: 'must-be-unique' });
        proto.name = body.name;
      }
      if (body.localizedName !== undefined) proto.localizedName = body.localizedName;
      return clone(proto);
    }
    if (path === 'admin/customFieldSettings/bundles/enum') {
      const id = '146-' + entitySeq++;
      bundles[id] = { id, name: body.name, values: (body.values || []).map((v, i) => ({ id: '147-' + entitySeq++, name: v.name, archived: false, ordinal: v.ordinal === undefined ? i : v.ordinal })) };
      return clone(bundles[id]);
    }
    m = /^admin\/customFieldSettings\/bundles\/enum\/([^/]+)$/.exec(path);
    if (m && bundles[m[1]]) {
      // As YouTrack 2026.3 does (measured 2026-12-21): the list replaces the set and gives the order, but a value that is there
      // already keeps its name and its archived state; only POST .../values/{id} changes those.
      const old = bundles[m[1]].values.slice();
      bundles[m[1]].values.splice(0, old.length, ...(body.values || []).map((v, i) => {
        const ordinal = v.ordinal === undefined ? i : v.ordinal;
        const known = old.find((o) => o.id === v.id);
        return known ? Object.assign({}, known, { ordinal }) : { id: '147-' + entitySeq++, name: v.name, archived: !!v.archived, ordinal };
      }));
      return clone(bundles[m[1]]);
    }
    m = /^admin\/customFieldSettings\/bundles\/enum\/([^/]+)\/values\/([^/]+)$/.exec(path);
    if (m && bundles[m[1]]) {
      const value = bundles[m[1]].values.find((v) => v.id === m[2]);
      if (body.archived !== undefined) value.archived = body.archived;
      if (body.name !== undefined) value.name = body.name;
      return clone(value);
    }
    if (path === 'admin/projects/' + PROJECT.id + '/customFields') {
      const proto = prototypes[body.field && body.field.id];
      if (!proto) throw fail(400, { error: 'Bad Request', error_description: 'YouTrack is unable to locate an CustomField-type entity with the specified ID' });
      if (customFields.some((x) => x.field.name.toLowerCase() === proto.name.toLowerCase())) throw bad('Field with name ' + proto.name + ' already exists in the project');
      if (!String(body.emptyFieldText || '').replace(/[\s\u00A0\u200B]/g, '')) throw bad("Can't use empty null value text");
      const made = { id: '92-' + entitySeq++, $type: body.$type, isPublic: body.isPublic !== false, canBeEmpty: body.canBeEmpty !== false, emptyFieldText: body.emptyFieldText,
        visibleToGroups: body.visibleToGroups || [],
        field: proto, bundle: body.bundle ? bundles[body.bundle.id] : null, defaultValues: [], condition: null };
      customFields.push(made);
      return clone(made);
    }
    m = /^admin\/projects\/0-4\/customFields\/([^/]+)$/.exec(path);
    if (m) {
      const made = customFields.find((x) => x.id === m[1]);
      if (!made) throw fail(404, { error: 'Not Found' });
      if (body.emptyFieldText !== undefined) made.emptyFieldText = body.emptyFieldText;
      ['canBeEmpty', 'isPublic', 'visibleToGroups'].forEach((name) => { if (body[name] !== undefined) made[name] = clone(body[name]); });
      if (body.condition !== undefined) {
        // FieldBasedCondition: shown when the list field has one of the values, or is empty (showForNullValue)
        const by = body.condition && customFields.find((x) => x.id === body.condition.field.id);
        if (body.condition && (!by || !by.bundle || by === made)) throw bad('A field can only depend on a list field of the project');
        made.condition = body.condition ? { field: { id: by.id, field: { name: by.field.name } }, showForNullValue: body.condition.showForNullValue === true,
          values: body.condition.values.map((v) => by.bundle.values.find((x) => x.id === v.id)).filter(Boolean).map((v) => ({ id: v.id, name: v.name })) } : null;
      }
      return clone(made);
    }
    return undefined;
  }

  /** Like YouTrack: an answer has only the properties that `fields` names, and $type. */
  function only(value, fields) {
    if (Array.isArray(value)) return value.map((v) => only(v, fields));
    if (!value || typeof value !== 'object') return value;
    const out = value.$type ? { $type: value.$type } : {};
    let name = '';
    for (let i = 0, depth = 0, from = 0; i <= fields.length; i++) {
      const c = fields[i] || ',';
      if (c === '(' && depth++ === 0) { name = fields.slice(from, i); from = i + 1; }
      else if (c === ')' && --depth === 0) { if (name in value) out[name] = only(value[name], fields.slice(from, i)); name = ''; from = i + 1; }
      else if (c === ',' && depth === 0) { const key = fields.slice(from, i); if (key && key in value) out[key] = value[key] && typeof value[key] === 'object' ? only(value[key], 'id') : value[key]; from = i + 1; }
    }
    return out;
  }

  function youtrack(path, method, body) {
    const settings = fieldSettings(path, method, body);
    if (settings !== undefined) return settings;
    if (method === 'GET' && path === 'admin/projects/' + PROJECT.id + '/customFields') return customFields.map((x) => Object.assign(clone(x), { field: Object.assign(clone(x.field), { instances: [{ id: x.id }] }) }));
    if (method === 'GET' && path === 'tags') return clone(tags);
    if (method === 'GET' && path === 'groups') return clone(GROUPS);
    if (method === 'POST' && path === 'groups') {
      const made = { id: '4-' + entitySeq++, $type: 'NestedGroup', name: String(body.name), usersCount: 0 };
      GROUPS.push(made);
      return clone(made);
    }
    if (method === 'GET' && path === 'admin/globalSettings/localeSettings') return { locale: { language: 'en' } };
    if (method === 'GET' && path === 'users/me') return { email: flags.adminEmail };
    if (path === FEEDBACK_PATH) {
      if (method === 'GET') return feedbackForms.map(publicFeedbackForm);
      if (method === 'POST') {
        const next = feedbackForms.reduce((max, f) => Math.max(max, Number(f.id.split('-')[1]) || 0), 0) + 1;
        // with reCAPTCHA keys, YouTrack turns on CAPTCHA for a new online form unless the request says no (measured 2026-12-22)
        const ff = { id: '120-' + next, uuid: uuid(), title: String(body.title || ''),
          disabled: false, useCaptcha: body.useCaptcha === undefined ? flags.captchaKeys : body.useCaptcha === true, allowedOrigins: null, stamp: '',
          blocks: (Array.isArray(body.blocks) ? body.blocks : []).map((b) => block(b.$type, b.ordinal)) };
        feedbackForms.push(ff);
        return { id: ff.id, uuid: ff.uuid, title: ff.title, blocks: ff.blocks.map((b) => ({ id: b.id, $type: b.$type, ordinal: b.ordinal })) };
      }
    }
    let m = /^admin\/projects\/0-4\/plugins\/helpDeskSettings\/feedbackForms\/([^/]+)(\/blocks)?$/.exec(path);
    if (m && method === 'POST') {
      const ff = feedbackForms.find((f) => f.id === decodeURIComponent(m[1]));
      if (!ff) throw fail(404, { error: 'Not Found', error_description: 'Entity with id ' + m[1] + ' not found' });
      if (m[2]) {
        if (ff.blocks.some((x) => x.$type === body.$type)) throw fail(400, { error: 'bad_request', error_description: 'duplicate block ' + body.$type });
        const b = block(body.$type, body.ordinal);
        ff.blocks.push(b);
        return { id: b.id, $type: b.$type };
      }
      // one text, separated by commas (YouTrack 2026.3.22418, measured 2026-12-22); a list is refused
      if (body.allowedOrigins !== undefined && body.allowedOrigins !== null && typeof body.allowedOrigins !== 'string') {
        throw fail(400, { error: 'Bad Request', error_description: 'Due to a type mismatch, the allowedOrigins property for entity ' + ff.id + ' could not be updated. This property only accepts kotlin.String?-type value.' });
      }
      ['disabled', 'useCaptcha', 'allowedOrigins'].forEach((name) => {
        if (body[name] !== undefined) ff[name] = clone(body[name]);
      });
      if (body.title !== undefined) ff.title = String(body.title);
      if (Array.isArray(body.blocks)) {
        // like YouTrack: the list replaces the blocks; entries with an id are kept, the others are new
        ff.blocks = body.blocks.map((b) => {
          const old = b.id && ff.blocks.find((x) => x.id === b.id);
          if (b.id && !old) return null; // dropped without an error (measured)
          const pf = b.projectField && customFields.find((x) => x.id === b.projectField.id);
          if (b.projectField && (!pf || !b.projectField.$type)) throw fail(400, { error: 'Bad Request', error_description: 'HTTP 400 Bad Request' });
          const made = old ? Object.assign({}, old, { ordinal: b.ordinal }) : Object.assign(block(b.$type, b.ordinal), { text: b.text });
          if (pf) made.projectField = { id: pf.id, field: { name: pf.field.name } };
          if (b.description !== undefined) made.description = b.description;
          return made;
        }).filter(Boolean);
      }
      if (body.confirmationText !== undefined) ff.confirmationText = String(body.confirmationText);
      return publicFeedbackForm(ff);
    }
    m = /^feedbackForms\/([0-9a-f-]{36})$/.exec(path);
    if (m && method === 'GET') {
      const ff = feedbackForms.find((f) => f.uuid === m[1]);
      if (!ff || ff.disabled) throw fail(404, { error: 'Not Found' });
      return { form: { useCaptcha: ff.useCaptcha, captchaPublicKey: ff.useCaptcha && flags.captchaKeys ? SITE_KEY : null } };
    }
    m = /^admin\/projects\/0-4\/plugins\/helpDeskSettings\/feedbackForms\/([^/]+)\/blocks\/([^/]+)$/.exec(path);
    if (m && method === 'DELETE') {
      const ff = feedbackForms.find((f) => f.id === decodeURIComponent(m[1]));
      const at = ff ? ff.blocks.findIndex((b) => b.id === decodeURIComponent(m[2])) : -1;
      if (at < 0) throw fail(404, { error: 'Not Found', error_description: 'Block ' + m[2] + ' not found' });
      ff.blocks.splice(at, 1);
      return {};
    }
    m = /^issues\/([A-Za-z0-9_-]+)$/.exec(path);
    if (m && method === 'DELETE') {
      const id = decodeURIComponent(m[1]);
      if (!issues.has(id)) throw fail(404, { error: 'Not Found', error_description: 'Issue ' + id + ' not found' });
      issues.delete(id);
      return {};
    }
    throw fail(404, { error: 'Not Found', error_description: 'The fake host does not know ' + method + ' ' + path });
  }

  // ---------------------------------------------------------------- the carrier's submit endpoint and the intake rule

  /** Random UUID; crypto.randomUUID needs a secure context, which a dev server on a LAN address is not. */
  function uuid() {
    const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), '4' + hex.slice(13, 16), '8' + hex.slice(17, 20), hex.slice(20)].join('-');
  }

  function json(status, data) {
    return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  }

  function runIntake(ff, payload) {
    const env = Core.parseEnvelope(payload.description);
    if (!env.found || env.error || !env.payload.bind) return;
    const f = env.payload.f;
    const pending = store.pending[f];
    if (!pending || pending.nonce !== env.payload.bind || pending.expires < Date.now() || flags.bindFails) return;
    window.setTimeout(() => {
      const form = store.forms[f];
      if (!form) return;
      ff.stamp = form.carrier.stamp;
      issueSeq += 1;
      const id = 'HELP-' + issueSeq;
      issues.add(id);
      form.carrier.bound = true;
      form.carrier.boundAt = Date.now();
      form.carrier.setupIssue = id;
      delete store.pending[f];
      touch();
    }, 2500);
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : input && input.url;
    const m = /\/api\/feedbackForms\/([0-9a-f-]{36})\/submit(\?|$)/.exec(String(url || ''));
    if (!m) return realFetch(input, init);
    await wait();
    const ff = feedbackForms.find((f) => f.uuid === m[1]);
    if (!ff || ff.disabled) return json(404, { error: 'Not Found' });
    let payload = {};
    try {
      payload = JSON.parse(init.body.get('feedbackForm'));
    } catch (e) {
      return json(400, { error: 'bad_request', error_description: 'feedbackForm is missing' });
    }
    if (ff.useCaptcha && !payload.captchaToken) {
      return flags.captchaKeys
        ? json(403, { error: 'invalid_captcha', error_description: 'reCAPTCHA challenge failed. Please try again.' })
        : new Response('reCAPTCHA is not configured', { status: 500 });
    }
    if (!payload.email) return json(400, { error: 'bad_request', error_description: 'No reporter provided' });
    // The builder assumes YouTrack refuses a request that leaves a required custom field of the online form empty.
    const required = ff.blocks.filter((b) => b.required && b.projectField);
    if (required.length && !(Array.isArray(payload.fields) && payload.fields.length)) {
      return json(400, { error: 'bad_request', error_description: required[0].projectField.field.name + ' is required' });
    }
    runIntake(ff, payload);
    issueSeq += 1;
    issues.add('HELP-' + issueSeq);
    return json(200, { idReadable: 'HELP-' + issueSeq });
  };

  // ---------------------------------------------------------------- host

  const host = {
    async fetchApp(path, opts = {}) {
      await wait();
      const route = (opts.method || 'GET') + ' ' + String(path).replace(/^backend\//, '');
      const handler = backend[route];
      if (!handler) throw fail(404, { error: 'not_found', message: 'No backend endpoint ' + route });
      return clone(handler(clone(opts.body), clone(opts.query)));
    },
    async fetchYouTrack(path, opts = {}) {
      await wait();
      const method = opts.method || 'GET';
      if (method !== 'GET' && flags.approval) await askApproval();
      // Plays the approval prompt that YouTrack shows for widget writes: a declined write fails like any request.
      if (method !== 'GET' && flags.declineIn > 0) {
        flags.declineIn -= 1;
        if (flags.declineIn === 0) throw new Error('The request was declined.');
      }
      const res = clone(youtrack(String(path), method, clone(opts.body) || {}));
      return opts.query && opts.query.fields ? only(res, opts.query.fields) : res;
    }
  };

  // for dev/world, which puts the real backend.js and intake.js behind this YouTrack
  window.FakeYouTrack = { customFields, feedbackForms, tags, youtrack, fail, clone, only };
  // host.storage of YouTrack 2026.2: per app, in the browser, asynchronous, strings
  const kept = window.localStorage;
  const STORE = 'fake-host-storage:';
  host.storage = {
    getItem: async (key) => kept.getItem(STORE + key),
    setItem: async (key, value) => { kept.setItem(STORE + key, String(value)); },
    removeItem: async (key) => { kept.removeItem(STORE + key); },
    clear: async () => { Object.keys(kept).filter((k) => k.indexOf(STORE) === 0).forEach((k) => kept.removeItem(k)); },
    getKeys: async () => Object.keys(kept).filter((k) => k.indexOf(STORE) === 0).map((k) => k.slice(STORE.length))
  };
  window.YTApp = { locale: 'en', entity: { id: PROJECT.id, key: PROJECT.key, name: PROJECT.name }, me: { id: '1-1', login: 'admin' }, register: async () => host };

  /** Like YouTrack's own editor of an online form, which saves as soon as it opens. */
  function openEditor() {
    feedbackForms.forEach((ff) => {
      const has = (type) => ff.blocks.some((b) => b.$type === type);
      const add = ['DescriptionFeedbackBlock', 'SummaryFeedbackBlock'].filter((type) => !has(type)).map((type) => ({ id: '999-' + entitySeq++, $type: type }));
      ff.blocks = add.concat(ff.blocks.slice().sort((a, b) => a.ordinal - b.ordinal)).map((b, ordinal) => Object.assign(b, { ordinal }));
    });
  }

  // ---------------------------------------------------------------- dev toolbar

  function devButton(label, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', () => onClick(b));
    return b;
  }

  function flagButton(label, read, write) {
    return devButton(label + ': ' + (read() ? 'on' : 'off'), (b) => {
      write(!read());
      b.textContent = label + ': ' + (read() ? 'on' : 'off');
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const bar = document.getElementById('dev-toolbar');
    if (!bar) return;
    const status = document.createElement('span');
    const say = (text) => { status.textContent = text; };
    bar.append(
      devButton('Toggle dark theme', () => document.body.classList.toggle('ring-ui-theme-dark')),
      devButton('Someone else saves (next write gets 409)', () => { touch(); say('Store revision is now ' + store.rev + '.'); }),
      flagButton('Admin has email', () => !!flags.adminEmail, (on) => { flags.adminEmail = on ? 'admin@example.com' : ''; }),
      flagButton('Setup ticket binds', () => !flags.bindFails, (on) => { flags.bindFails = !on; }),
      flagButton('reCAPTCHA keys configured', () => flags.captchaKeys, (on) => { flags.captchaKeys = on; }),
      flagButton('Ask to approve writes', () => flags.approval, (on) => { flags.approval = on; }),
      flagButton('No right to create fields', () => flags.noFieldRights, (on) => { flags.noFieldRights = on; }),
      flagButton('Slow answers', () => flags.latency, (on) => { flags.latency = on; }),
      devButton('Decline the next YouTrack write', () => { flags.declineIn = 1; say('The next YouTrack write will be declined.'); }),
      devButton('Decline the 2nd YouTrack write', () => { flags.declineIn = 2; say('The second YouTrack write from now will be declined.'); }),
      devButton('Require Priority on every online form', () => {
        feedbackForms.forEach((ff) => {
          const field = ff.blocks.find((b) => b.projectField);
          if (field) field.required = true;
          else ff.blocks.push(block('CustomFieldFeedbackBlock', ff.blocks.length, 'Priority', true));
        });
        say('Every online form now has a required Priority field. Open Share again to see it.');
      }),
      devButton('Change the custom fields (before opening a form)', () => {
        // Product and Affected version: removed and added again (new id). Priority: renamed.
        customFields.forEach((pf) => {
          if (pf.field.name === 'Product') pf.id = '92-22';
          if (pf.field.name === 'Affected version') pf.id = '92-33';
          if (pf.field.name === 'Priority') pf.field.name = 'Urgency';
        });
        say('Product and Affected version have new ids, Priority is now called Urgency.');
      }),
      devButton('Open "Edit form" in YouTrack', () => { openEditor(); say('YouTrack\'s editor added its boxes to every online form.'); }),
      devButton('Delete the online forms that carry a form', () => {
        const used = new Set(Object.keys(store.forms).map((k) => store.forms[k].carrier.formId).filter(Boolean));
        let deleted = 0;
        for (let i = feedbackForms.length - 1; i >= 0; i--) {
          if (used.has(feedbackForms[i].id)) {
            feedbackForms.splice(i, 1);
            deleted += 1;
          }
        }
        say('Deleted ' + deleted + ' online form(s). Open Share again to see the change.');
      }),
      status);
  });
})();
