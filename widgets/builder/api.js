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
 * Calls to the app backend (host.fetchApp) and to YouTrack REST (host.fetchYouTrack).
 * Every failure becomes an ApiError with a readable message, the HTTP status and the parsed answer.
 */

import { showQuestion } from './ui.js';

const FormCore = window.FormCore;

const BLOCK_FIELDS = 'blocks(id,$type,ordinal,required,text,description,projectField(id,field(name)))';
const CARRIER_FIELDS = 'id,uuid,title,confirmationText,disabled,useCaptcha,allowedOrigins,' + BLOCK_FIELDS;
const CARRIER_UPDATE_FIELDS = 'id,title,confirmationText,disabled,useCaptcha,allowedOrigins,' + BLOCK_FIELDS;
const CUSTOM_FIELD_FIELDS = 'id,$type,canBeEmpty,isPublic,emptyFieldText,visibleToGroups(id),field(id,name,localizedName,fieldType(id),instances(id)),' +
  'bundle(id,values(id,name,archived,ordinal)),defaultValues(id),condition(showForNullValue,field(id,field(name)),values(id,name))';
const TAG_FIELDS = 'id,name,owner(login,name),visibleFor(name),' +
  'readSharingSettings(permittedGroups(name),permittedUsers(login))';

const CONFLICT_MESSAGE = 'Someone else changed the forms of this project in the meantime. ' +
  'The latest version is now loaded; check it and try again.';

class ApiError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = details.status || 0;
    this.data = details.data === undefined ? null : details.data;
    this.conflict = !!details.conflict;
    // the admin answered YouTrack's question with "Decline"
    this.declined = !!details.declined;
  }
}

// ------------------------------------------------------------------ reading thrown errors

function parseJson(text) {
  if (typeof text !== 'string') return null;
  const start = text.search(/[[{]/);
  if (start < 0) return null;
  try {
    return JSON.parse(text.slice(start));
  } catch (e) {
    return null;
  }
}

function readStatus(error) {
  if (!error || typeof error !== 'object') return 0;
  const candidates = [error.status, error.statusCode, error.response && error.response.status,
    error.data && error.data.status];
  for (const value of candidates) {
    const n = Number(value);
    if (Number.isInteger(n) && n >= 100 && n <= 599) return n;
  }
  const match = /\b(?:status|HTTP)\D{0,3}([1-5]\d\d)\b/i.exec(typeof error.message === 'string' ? error.message : '');
  return match ? Number(match[1]) : 0;
}

function readData(error) {
  if (!error || typeof error !== 'object') return parseJson(error);
  const candidates = [error.data, error.body, error.response && error.response.data, error.json, error.payload];
  for (const value of candidates) {
    if (value === undefined || value === null || value === '') continue;
    if (typeof value === 'object') return value;
    if (typeof value === 'string') return parseJson(value) || { text: value };
  }
  return parseJson(error.message);
}

function shorten(text) {
  const clean = String(text).replace(/\s+/g, ' ').trim();
  return clean.length > 400 ? clean.slice(0, 399) + '…' : clean;
}

/** Text from an answer body: our backend's validation list, YouTrack's error_description, or a message. */
function textFromData(data) {
  if (!data || typeof data !== 'object') return '';
  if (Array.isArray(data.errors) && data.errors.length) {
    const messages = data.errors.map((e) => (e && typeof e.message === 'string' ? e.message : '')).filter(Boolean);
    if (messages.length) return shorten(messages.slice(0, 3).join(' ') + (messages.length > 3 ? ' …' : ''));
  }
  for (const key of ['error_description', 'message', 'error_message', 'description']) {
    if (typeof data[key] === 'string' && data[key].trim()) return shorten(data[key]);
  }
  // Bare codes such as "conflict" or "invalid" are not readable; the status text below explains them better.
  if (typeof data.error === 'string' && /\s/.test(data.error.trim())) return shorten(data.error);
  if (typeof data.text === 'string' && data.text.trim() && data.text.length < 300 && !/</.test(data.text)) {
    return shorten(data.text);
  }
  return '';
}

function messageFor(status, data, error) {
  if (status === 409) return CONFLICT_MESSAGE;
  const fromData = textFromData(data);
  if (fromData) return fromData;
  if (status === 401 || status === 403) {
    return 'You do not have permission to do this. Managing forms needs the Update project permission.';
  }
  if (status === 404) return 'YouTrack could not find what was asked for. It may have been deleted.';
  if (status === 400) return 'YouTrack did not accept the request.';
  if (status >= 500) return 'YouTrack could not complete the request (error ' + status + '). Try again in a moment.';
  if (status) return 'The request failed (error ' + status + ').';
  if (error && typeof error.message === 'string' && error.message && !/^\[object /.test(error.message) &&
      error.message.length < 300) {
    return error.message;
  }
  return 'The request failed. Check your connection and try again.';
}

function toApiError(error) {
  if (error instanceof ApiError) return error;
  // YouTrack: 'The POST request to "https://…/api/…" was declined by user'
  if (error && typeof error.message === 'string' && /\bdeclined\b/i.test(error.message)) return new ApiError('You declined a request.', { declined: true });
  const status = readStatus(error);
  const data = readData(error);
  return new ApiError(messageFor(status, data, error), { status, data });
}

// ------------------------------------------------------------------ normalizing REST answers

function blockKind(type) {
  const kinds = {
    EmailFeedbackBlock: 'email',
    SummaryFeedbackBlock: 'summary',
    DescriptionFeedbackBlock: 'description',
    AttachmentsFeedbackBlock: 'attachments'
  };
  return kinds[type] || 'other';
}

function normalizeCarrier(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const blocks = Array.isArray(src.blocks) ? src.blocks : [];
  return {
    id: String(src.id || ''),
    uuid: String(src.uuid || '').toLowerCase(),
    title: String(src.title || ''),
    confirmationText: String(src.confirmationText || ''),
    disabled: src.disabled === true,
    useCaptcha: src.useCaptcha === true,
    // YouTrack keeps one text; it takes commas, semicolons and line breaks between the websites (measured 2026-12-22)
    allowedOrigins: String(src.allowedOrigins || '').split(/[,;\n]/).map((o) => o.trim()).filter(Boolean),
    blocks: blocks.map((b) => ({
      id: String((b && b.id) || ''),
      type: String((b && b.$type) || ''),
      kind: blockKind(b && b.$type),
      ordinal: Number(b && b.ordinal) || 0,
      text: String((b && b.text) || ''),
      description: String((b && b.description) || ''),
      required: !!(b && b.required),
      fieldId: b && b.projectField ? String(b.projectField.id || '') : '',
      fieldName: b && b.projectField && b.projectField.field ? String(b.projectField.field.name || '') : ''
    }))
  };
}

/** A field that the project shows only for some values of another field: { field, values: [names] }, or null. */
function normalizeCondition(raw) {
  const name = raw && raw.field && raw.field.field ? String(raw.field.field.name || '') : '';
  if (!name) return null;
  const values = (Array.isArray(raw.values) ? raw.values : []).filter((v) => v && v.name).map((v) => String(v.name));
  return { field: name, fieldId: String(raw.field.id || ''), values, orEmpty: raw.showForNullValue === true };
}

function normalizeProjectField(raw) {
  const field = raw && raw.field ? raw.field : {};
  const type = field.fieldType && field.fieldType.id ? String(field.fieldType.id) : '';
  const values = (raw && raw.bundle && Array.isArray(raw.bundle.values) ? raw.bundle.values : [])
    .filter((v) => v && v.name).sort((a, b) => (Number(a.ordinal) || 0) - (Number(b.ordinal) || 0));
  return {
    id: String((raw && raw.id) || ''),
    name: String(field.name || ''),
    type,
    // what YouTrack's own page of an online form needs: the type of the entity, the name it shows, its "*"
    entity: String((raw && raw.$type) || ''),
    title: String(field.localizedName || field.name || ''),
    isPublic: !!raw && raw.isPublic !== false,
    marked: !!raw && raw.canBeEmpty === false,
    empty: String((raw && raw.emptyFieldText) || ''),
    // the group that sees the field in tickets, when YouTrack hides it from all others
    hidden: raw && Array.isArray(raw.visibleToGroups) && raw.visibleToGroups.length ? String(raw.visibleToGroups[0].id) : '',
    shared: Array.isArray(field.instances) && field.instances.length > 1,
    protoId: String(field.id || ''),
    bundleId: raw && raw.bundle ? String(raw.bundle.id || '') : '',
    valueList: values.map((v) => ({ id: String(v.id || ''), name: String(v.name), archived: v.archived === true })),
    // the project wants a value and has no default for it
    required: !!raw && raw.canBeEmpty === false && !(Array.isArray(raw.defaultValues) && raw.defaultValues.length),
    condition: normalizeCondition(raw && raw.condition),
    bundle: FormCore.BUNDLE_TYPES.indexOf(type) >= 0,
    values: values.filter((v) => !v.archived).map((v) => String(v.name)),
    archived: values.filter((v) => v.archived).map((v) => String(v.name))
  };
}

function normalizeTag(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const sharing = src.readSharingSettings || {};
  const groups = Array.isArray(sharing.permittedGroups) ? sharing.permittedGroups : [];
  const users = Array.isArray(sharing.permittedUsers) ? sharing.permittedUsers : [];
  return {
    id: String(src.id || ''),
    name: String(src.name || ''),
    ownerLogin: src.owner ? String(src.owner.login || '') : '',
    ownerName: src.owner ? String(src.owner.name || src.owner.login || '') : '',
    ownerOnly: !(src.visibleFor && src.visibleFor.name) && groups.length === 0 && users.length === 0
  };
}

function createdId(res) {
  const id = res && typeof res === 'object' ? String(res.id || '') : '';
  if (!FormCore.ENTITY_ID_RE.test(id)) throw new ApiError('YouTrack did not say what it made. Reload the page and try again.');
  return id;
}

// ------------------------------------------------------------------ the API object

/**
 * createApi({ host, project, getStore, setStore }) → API used by the views.
 * Writes add the current store revision; see send() for what happens when another admin saved something in the meantime.
 */
export function createApi({ host, project, getStore, setStore }) {
  // the names of all custom fields of the project, from the last projectFields()
  let fieldNames = [];
  // those that the backend sees: YouTrack may hide private ones from this admin
  let allNames = [];
  // whose tags the forms name: { [tag code]: login }
  const owners = Object.create(null);
  const feedbackPath = () => 'admin/projects/' + encodeURIComponent(project.id) + '/plugins/helpDeskSettings/feedbackForms';

  async function backend(path, opts = {}) {
    const init = { scope: true, method: opts.method || 'GET' };
    if (opts.body !== undefined) init.body = opts.body;
    if (opts.query !== undefined) init.query = opts.query;
    try {
      return await host.fetchApp('backend/' + path, init);
    } catch (e) {
      throw toApiError(e);
    }
  }

  async function youtrack(path, opts = {}) {
    const init = { method: opts.method || 'GET' };
    if (opts.body !== undefined) init.body = opts.body;
    if (opts.query !== undefined) init.query = opts.query;
    // YouTrack may ask the admin to approve a change; see youTrackApiAllowedEndpoints in manifest.json
    const answered = init.method === 'GET' ? null : showQuestion();
    try {
      return await host.fetchYouTrack(path, init);
    } catch (e) {
      throw toApiError(e);
    } finally {
      if (answered) answered();
    }
  }

  async function loadStore() {
    const res = await backend('store');
    if (!res || typeof res !== 'object' || !res.store) throw new ApiError('The app answered without the list of forms.');
    // an answer that was on its way while a change was stored is older than what is here
    if (!(Number(res.store.rev) < getStore().rev)) setStore(res.store);
    if (Array.isArray(res.fields)) allNames = res.fields.map(String);
    Object.assign(owners, res.tagOwners);
    return res;
  }

  async function recoverFromConflict(error) {
    if (error.data && error.data.store) {
      setStore(error.data.store);
      return;
    }
    try {
      await loadStore();
    } catch (e) {
      // The caller still reports the conflict; the next write fails again with a clear message.
    }
  }

  let last = Promise.resolve();
  /** Changes of the store go one after the other: each needs the revision that the one before it made. */
  function write(path, body) {
    const run = last.then(() => send(path, body));
    last = run.catch(() => {});
    return run;
  }

  /**
   * POST to the backend with the store revision; updates the store from the answer. When another admin saved something since
   * the store was read, the newest one is loaded. A function as `body` is then called again: it returns what is right for
   * the store as it is now, or throws. A plain `body` ends with an ApiError that has conflict: true.
   */
  async function send(path, body) {
    const make = typeof body === 'function' ? body : null;
    for (let tries = 1; ; tries++) {
      const data = Object.assign({ rev: getStore().rev }, make ? make() : body);
      try {
        const res = await backend(path, { method: 'POST', body: data });
        if (res && res.store) setStore(res.store);
        return res || {};
      } catch (e) {
        if (e.status !== 409) throw e;
        await recoverFromConflict(e);
        if (!make || tries > 3) throw new ApiError(CONFLICT_MESSAGE, { status: 409, data: e.data, conflict: true });
      }
    }
  }

  return {
    backend,
    youtrack,
    loadStore,
    write,

    /** The form as it is stored now. Another admin may have deleted it. */
    stored(key) {
      const form = getStore().forms[key];
      if (!form) throw new ApiError('This form was deleted in the meantime.');
      return form;
    },

    async carrierStatus(key) {
      return backend('carrier/status', { query: { key } });
    },

    async stampTag(tag) {
      const res = await backend('tag/stamp', { method: 'POST', body: { name: tag.name, ownerLogin: tag.ownerLogin } });
      if (!res || !FormCore.STAMP_RE.test(String(res.key || ''))) {
        throw new ApiError('The tag "' + tag.name + '" could not be prepared for the form.');
      }
      owners[res.key] = tag.ownerLogin;
      return { key: String(res.key), name: String(res.name || tag.name) };
    },

    /** Whose tag a stored one ({ key, name }) is, or '' when nobody knows. */
    tagOwner: (ref) => owners[ref.key] || '',

    /** The custom fields a form can fill. Fields that the SLA policies set are left out: they overwrite any value. */
    async projectFields() {
      const list = await youtrack('admin/projects/' + encodeURIComponent(project.id) + '/customFields', {
        query: { fields: CUSTOM_FIELD_FIELDS, $top: -1 }
      });
      fieldNames = (Array.isArray(list) ? list : []).map((raw) => String((raw && raw.field && raw.field.name) || ''));
      const seen = (Array.isArray(list) ? list : []).map(normalizeProjectField)
        .filter((f) => f.id && f.name && Object.prototype.hasOwnProperty.call(FormCore.FIELD_TYPE_INPUTS, f.type) &&
          !FormCore.isSlaField(f));
      // names of fields that are there, although YouTrack does not show them to this admin
      const unseen = () => allNames.filter((name) => fieldNames.indexOf(name) < 0);
      if (unseen().length) {
        // or they were removed or renamed since the store was read
        const now = await backend('store').catch(() => null);
        if (now && Array.isArray(now.fields)) allNames = now.fields.map(String);
      }
      seen.unseen = unseen();
      return seen;
    },

    projectFieldNames: () => fieldNames,
    project,

    // ---- the custom fields behind the labels of a direct link (label-fields.js)

    /**
     * Makes a user group without members. Needs "Update Project", like everything else here. The manifest does not name
     * this request: approving it for good would also cover changes to other groups, so YouTrack asks each time.
     */
    async createGroup(name) {
      return createdId(await youtrack('groups', { method: 'POST', query: { fields: 'id' }, body: { name } }));
    },

    /** All custom fields of this YouTrack that the admin may see; `projects`: the ids of the projects that use them. */
    async allFields() {
      let list = [];
      try {
        list = await youtrack('admin/customFieldSettings/customFields', { query: { fields: 'id,name,localizedName,fieldType(id),instances(id,project(id))', $top: -1 } });
      } catch (e) {
        return []; // YouTrack says itself when a name is taken
      }
      return (Array.isArray(list) ? list : []).filter((f) => f && f.id && f.name).map((f) => ({
        id: String(f.id), name: String(f.name), title: String(f.localizedName || f.name), type: String((f.fieldType && f.fieldType.id) || ''),
        projects: (Array.isArray(f.instances) ? f.instances : []).map((x) => String((x && x.project && x.project.id) || ''))
      }));
    },

    /** The user groups: { id, name, users }. Empty when the admin may not see them. */
    async groups() {
      let list = [];
      try {
        list = await youtrack('groups', { query: { fields: 'id,name,usersCount', $top: -1 } });
      } catch (e) {
        return [];
      }
      return (Array.isArray(list) ? list : []).filter((g) => g && g.id && g.name).map((g) => ({
        id: String(g.id), name: String(g.name), users: Number(g.usersCount) || 0
      }));
    },

    /** Makes a custom field; YouTrack shows `title`, searches use `name`. Returns its id. */
    async createField(name, title, type) {
      const res = await youtrack('admin/customFieldSettings/customFields', {
        method: 'POST', query: { fields: 'id' },
        body: { name, localizedName: title, fieldType: { id: type }, isAutoAttached: false, isDisplayedInIssueList: false, isPublic: false }
      });
      return createdId(res);
    },

    /** Makes the values of a list. Returns the id of the bundle. */
    async createValues(name, values) {
      const res = await youtrack('admin/customFieldSettings/bundles/enum', {
        method: 'POST', query: { fields: 'id' }, body: { name, values: values.map((v, ordinal) => ({ name: v, ordinal })) }
      });
      return createdId(res);
    },

    /**
     * Adds a custom field to the project: private, and optional, because a required one would stop other tickets. `group`:
     * the only group that sees it in tickets. Returns the id.
     */
    async attachField({ protoId, entity, bundleId, empty, group }) {
      // without `group`: a field that everybody sees (form-field.js)
      const body = Object.assign({ $type: entity, field: { id: protoId, $type: 'CustomField' }, canBeEmpty: true, isPublic: !group, emptyFieldText: empty },
        group && { visibleToGroups: [{ id: group.id }] });
      if (bundleId) body.bundle = { id: bundleId, $type: 'EnumBundle' };
      const res = await youtrack('admin/projects/' + encodeURIComponent(project.id) + '/customFields', { method: 'POST', query: { fields: 'id' }, body });
      return createdId(res);
    },

    async renameField(protoId, name, title) {
      return youtrack('admin/customFieldSettings/customFields/' + encodeURIComponent(protoId), {
        method: 'POST', query: { fields: 'id' }, body: { name, localizedName: title }
      });
    },

    /** Makes a label field optional and private again, with this text for the empty box. `group`: also the group that sees it. */
    async changeProjectField(id, entity, { empty, group }) {
      return youtrack('admin/projects/' + encodeURIComponent(project.id) + '/customFields/' + encodeURIComponent(id), {
        method: 'POST', query: { fields: 'id' },
        body: Object.assign({ $type: entity, emptyFieldText: empty, canBeEmpty: true, isPublic: false }, group && { visibleToGroups: [{ id: group.id }] })
      });
    },

    /** Gives a list exactly these values in this order. YouTrack removes the others. */
    async setValues(bundleId, current, values) {
      return youtrack('admin/customFieldSettings/bundles/enum/' + encodeURIComponent(bundleId), {
        method: 'POST', query: { fields: 'id' },
        body: { values: values.map((name, ordinal) => Object.assign({ name, ordinal, archived: false }, current.filter((v) => v.name === name).map((v) => ({ id: v.id }))[0])) }
      });
    },

    /**
     * The values of a list, in order: [{ id?, name, archived }]. YouTrack takes the set and the order from one request, but a
     * value that is there already keeps its name and its archived state in it (measured 2026-12-21): those change one by one.
     */
    async keepValues(bundleId, values) {
      const path = 'admin/customFieldSettings/bundles/enum/' + encodeURIComponent(bundleId);
      const now = await youtrack(path, {
        method: 'POST', query: { fields: 'id,values(id,name,archived)' },
        body: { values: values.map((v, ordinal) => Object.assign({ name: v.name, ordinal, archived: !!v.archived }, v.id && { id: v.id })) }
      });
      const have = now && Array.isArray(now.values) ? now.values : [];
      for (const v of values) {
        const it = v.id ? have.find((x) => x.id === v.id) : null;
        if (!it || (it.name === v.name && !!it.archived === !!v.archived)) continue;
        await youtrack(path + '/values/' + encodeURIComponent(v.id), { method: 'POST', query: { fields: 'id' }, body: { name: v.name, archived: !!v.archived } });
      }
    },

    /**
     * Shows the project field `pf` only when the list field `by` has one of the values `valueIds`, or is empty; null removes
     * the condition. As YouTrack's own settings send it (FieldBasedCondition, measured 2026-12-21 in its code).
     */
    async setCondition(pf, by, valueIds) {
      const condition = by && valueIds ? {
        $type: 'FieldBasedCondition', field: { $type: by.entity, id: by.id },
        values: valueIds.map((id) => ({ $type: 'EnumBundleElement', id })), showForNullValue: true
      } : null;
      return youtrack('admin/projects/' + encodeURIComponent(project.id) + '/customFields/' + encodeURIComponent(pf.id), {
        method: 'POST', query: { fields: 'id' }, body: { $type: pf.entity, id: pf.id, condition }
      });
    },

    async tags() {
      // All tags the admin can see ($top: -1), like projectFields() and carriers(); a cut-off list would hide tags.
      const list = await youtrack('tags', { query: { fields: TAG_FIELDS, $top: -1 } });
      return (Array.isArray(list) ? list : []).map(normalizeTag).filter((t) => t.id && t.name)
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    async carriers() {
      const list = await youtrack(feedbackPath(), { query: { fields: CARRIER_FIELDS, $top: -1 } });
      return (Array.isArray(list) ? list : []).map(normalizeCarrier).filter((c) => c.id && c.uuid);
    },

    /**
     * Creates an online form together with its blocks in one request, so YouTrack asks the admin to approve one
     * request instead of one per block. Block types that YouTrack did not create are added one by one.
     * CAPTCHA is off until the admin turns it on: a YouTrack with reCAPTCHA keys turns it on for every new online form
     * (measured 2026-12-22), and then it refuses the setup ticket.
     */
    async createCarrier(title, types) {
      const blocks = (types || []).map((type, ordinal) => ({ $type: type, ordinal }));
      const res = await youtrack(feedbackPath(), {
        method: 'POST', body: { title, useCaptcha: false, blocks }, query: { fields: 'id,uuid,title,blocks(id,$type,ordinal)' }
      });
      const carrier = normalizeCarrier(res);
      if (!carrier.id || !carrier.uuid) throw new ApiError('YouTrack created the online form but did not return its id.');
      const have = new Set(carrier.blocks.map((b) => b.type));
      for (let i = 0; i < blocks.length; i++) {
        if (!have.has(blocks[i].$type)) await this.addBlock(carrier.id, blocks[i].$type, i);
      }
      return carrier;
    },

    async addBlock(formId, type, ordinal) {
      return youtrack(feedbackPath() + '/' + encodeURIComponent(formId) + '/blocks', {
        method: 'POST', body: { $type: type, ordinal }, query: { fields: 'id,$type' }
      });
    },

    /** Changes the carrier; returns the patched properties that YouTrack answered with (normalized). */
    async updateCarrier(formId, patch) {
      const body = patch.allowedOrigins ? Object.assign({}, patch, { allowedOrigins: patch.allowedOrigins.join(',') || null }) : patch;
      const res = await youtrack(feedbackPath() + '/' + encodeURIComponent(formId), {
        method: 'POST', body, query: { fields: CARRIER_UPDATE_FIELDS }
      });
      const carrier = normalizeCarrier(res);
      const answered = {};
      Object.keys(patch).forEach((name) => {
        if (res && typeof res === 'object' && res[name] !== undefined) answered[name] = carrier[name];
      });
      return answered;
    },

    /** { useCaptcha, publicKey } from the public form endpoint. */
    async captcha(uuid) {
      const res = await youtrack('feedbackForms/' + encodeURIComponent(uuid), {
        query: { fields: 'form(useCaptcha,captchaPublicKey)' }
      });
      const form = res && res.form ? res.form : res || {};
      return { useCaptcha: form.useCaptcha === true, publicKey: typeof form.captchaPublicKey === 'string' ? form.captchaPublicKey : '' };
    },

    /** The language of this YouTrack, such as "de", or '' when YouTrack does not say. */
    async language() {
      const ask = (path, fields) => youtrack(path, { query: { fields } }).catch(() => null);
      const settings = await ask('admin/globalSettings/localeSettings', 'locale(language)');
      if (settings && settings.locale && settings.locale.language) return String(settings.locale.language);
      // only some admins may read the settings
      const config = await ask('config', 'l10n(language)');
      return config && config.l10n && config.l10n.language ? String(config.l10n.language) : '';
    },

    async myEmail() {
      const me = await youtrack('users/me', { query: { fields: 'email' } });
      return me && typeof me.email === 'string' ? me.email.trim() : '';
    },

    async deleteIssue(id) {
      return youtrack('issues/' + encodeURIComponent(id), { method: 'DELETE' });
    }
  };
}

// ------------------------------------------------------------------ setup ticket (no-cors submit)

/**
 * Sends the setup ticket through the carrier, like a customer would (no login, no cookies).
 * Returns { sent: true, confirmed: boolean } or { sent: false, message }.
 * The answer is opaque when YouTrack runs on another origin; then only a network failure can be detected.
 */
export async function sendSetupTicket({ base, uuid, email, formKey, nonce }) {
  const payload = {
    email,
    summary: 'Custom Helpdesk Forms setup',
    description: FormCore.encodeEnvelope({ v: 1, f: formKey, r: 0, d: {}, t: 0, h: '', bind: nonce }),
    fields: [],
    articleViews: []
  };
  const body = new FormData();
  body.append('feedbackForm', JSON.stringify(payload));
  let res;
  try {
    res = await fetch(base + '/api/feedbackForms/' + encodeURIComponent(uuid) + '/submit', {
      method: 'POST', mode: 'no-cors', credentials: 'omit', body
    });
  } catch (e) {
    return { sent: false, message: 'The setup ticket could not be sent to ' + base + '. Check your connection and try again.' };
  }
  if (res.type === 'opaque') return { sent: true, confirmed: false };
  if (res.ok) return { sent: true, confirmed: true };
  return { sent: false, message: await setupFailure(res) };
}

async function setupFailure(res) {
  let text = '';
  try {
    text = await res.text();
  } catch (e) {
    text = '';
  }
  if (res.status === 404) return 'YouTrack says the online form does not exist or is turned off. Turn it on in Online Forms and try again.';
  if (/captcha/i.test(text)) return 'The online form has CAPTCHA turned on, so the setup ticket was refused. Turn CAPTCHA off for this online form until the setup is finished.';
  const reason = textFromData(parseJson(text));
  return 'YouTrack refused the setup ticket (error ' + res.status + ')' + (reason ? ': ' + reason : '.');
}
