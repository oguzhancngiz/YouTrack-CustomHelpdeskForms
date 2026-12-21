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
 * Custom Helpdesk Forms – project endpoints used by the builder widget.
 *
 * Every endpoint is project-scoped and declares UPDATE_PROJECT, which YouTrack enforces before the handler runs
 * (the guest account gets 403). The handlers check the permission again, because an endpoint without a working
 * check would be reachable by the guest account on sites where guest is not banned.
 *
 * The store (form definitions, carrier links, pending carrier setups) is JSON in the Project extension property
 * hfStore. Writes carry the store revision the widget last saw and fail with 409 when someone else changed it.
 * The intake rule (intake.js) also writes the store when it connects a carrier; it only touches `carrier` and
 * `pending`, which these handlers never take from the request.
 */
const entities = require('@jetbrains/youtrack-scripting-api/entities');
const core = require('./form-core');

const MAX_STORE_CHARS = 3000000;
const SETUP_MINUTES = 15;
// In imported forms: field ids belong to one YouTrack, and in another one the same id can be an unrelated field.
const NO_FIELD_ID = '0-0';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ------------------------------------------------------------------ helpers

function canUpdate(ctx) {
  try {
    const user = ctx.currentUser;
    return !!user && user.login !== 'guest' && user.hasPermission('UPDATE_PROJECT', ctx.project);
  } catch (e) {
    return false;
  }
}

function send(ctx, code, body) {
  ctx.response.code = code;
  ctx.response.json(body);
}

function readStore(project) {
  let raw = null;
  try {
    raw = JSON.parse(project.extensionProperties.hfStore || 'null');
  } catch (e) {
    raw = null;
  }
  return core.normalizeStore(raw);
}

/** Stores `store` with the next revision. Returns false when it is too large to keep. */
function writeStore(project, store) {
  store.rev += 1;
  const text = JSON.stringify(store);
  if (text.length > MAX_STORE_CHARS) {
    store.rev -= 1;
    return false;
  }
  project.extensionProperties.hfStore = text;
  return true;
}

function body(ctx) {
  try {
    const value = ctx.request.json();
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch (e) {
    return {};
  }
}

function param(ctx, name) {
  try {
    return String(ctx.request.getParameter(name) || '');
  } catch (e) {
    return '';
  }
}

function login(ctx) {
  try {
    return ctx.currentUser.login;
  } catch (e) {
    return '';
  }
}

// The widget shows at most 400 characters of it. Another tab, because leaving the editor would give up what is not saved.
const TOO_LARGE = { error: 'tooLarge', message: 'The forms of this project take too much room to store, most of it for earlier versions. Keep this page open. ' +
  'In another tab, open Share > Advanced of a form with many earlier versions and choose "Accept only the latest version". Then try again here.' };

/**
 * Runs a store change: checks the permission and the revision, calls `change(store, req)`, writes the store.
 * `change` returns nothing to finish normally, { extra } to add fields to the answer, or { code, body } to answer
 * without writing.
 */
function mutate(ctx, change) {
  if (!canUpdate(ctx)) return send(ctx, 403, { error: 'forbidden' });
  const req = body(ctx);
  const store = readStore(ctx.project);
  if (req.rev !== store.rev) return send(ctx, 409, { error: 'conflict', store: store });
  const result = change(store, req) || {};
  if (result.code) return send(ctx, result.code, result.body);
  if (!writeStore(ctx.project, store)) {
    return send(ctx, 400, TOO_LARGE);
  }
  const answer = { store: store };
  Object.keys(result.extra || {}).forEach((name) => { answer[name] = result.extra[name]; });
  return send(ctx, 200, answer);
}

function formOf(store, key) {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(store.forms, key) ? store.forms[key] : null;
}

function notFound() {
  return { code: 404, body: { error: 'notFound', message: 'This form no longer exists. Reload the list.' } };
}

const FOLD = { 'ç': 'c', 'ğ': 'g', 'ı': 'i', 'İ': 'i', 'ö': 'o', 'ş': 's', 'ü': 'u', 'â': 'a', 'î': 'i', 'û': 'u' };

/**
 * A form key from a title: lowercase a-z, 0-9 and -, unique in the store, always matching FORM_KEY_RE (the prefix
 * is added before the cut, and a suffix "-NN" keeps it within 31 characters).
 */
function keyFromTitle(store, title) {
  let slug = String(title || '').replace(/[çğıİöşüâîû]/gi, (c) => FOLD[c] || FOLD[c.toLowerCase()] || c)
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!/^[a-z]/.test(slug)) slug = 'form-' + slug;
  let base = slug.slice(0, 28).replace(/-+$/, '');
  if (base.length < 2) base = 'form';
  let key = base;
  for (let i = 2; formOf(store, key); i++) key = base + '-' + i;
  return key;
}

/** Keeps the previous definition for pages that still show it. Returns the revisions that no longer fit. */
function pushHistory(form, last) {
  form.history.unshift({ rev: form.rev, def: form.def });
  const dropped = [];
  // the version that YouTrack's page shows stays, however old it is
  const shown = form.carrier.page ? form.carrier.page.rev : 0;
  while (form.history.length > core.LIMITS.history) {
    const last = form.history.length - 1;
    dropped.push(form.history.splice(form.history[last].rev === shown ? last - 1 : last, 1)[0].rev);
  }
  // `last`: the last version before the form was deleted. A form from a backup must not use its numbers again.
  form.rev = Math.max(form.rev, last || 0) + 1;
  return dropped;
}

/**
 * Stores a new definition. A new revision is only made when what the helpdesk form shows changes; changes that
 * only the server uses (where a value is saved, fixed values, tags) apply at once to the current revision.
 */
function applyDefinition(form, def, last) {
  if (sameDefinition(form.def, def)) return [];
  const previous = form.def;
  const dropped = sameDefinition(core.publicDefinition(form.def), core.publicDefinition(def)) ? [] : pushHistory(form, last);
  form.def = def;
  retargetHistory(form, previous, def);
  return dropped;
}

/**
 * Pages with older code are checked against the older definition, which names the old custom field or tag. When the
 * admin repairs "Saved to" (the field was renamed, the tag was created again), the older versions must follow, or
 * their values would miss the field for good. A version follows only when it had the same target and either asks the
 * same question (label) or the target is the same thing under another name: a row can also be used for a new question.
 */
function retargetHistory(form, previous, def) {
  // all moves first: the newest version in the history shares its objects with `previous`, and two questions may trade places
  const moves = [];
  previous.fields.forEach((old) => {
    const next = def.fields.filter((f) => f.key === old.key)[0];
    const from = old.target;
    if (!next || !from || !next.target || from.kind !== next.target.kind) return;
    if ((from.kind !== 'field' && from.kind !== 'tag') || sameDefinition(from, next.target)) return;
    const sameThing = from.kind === 'tag' ? from.tag.name === next.target.tag.name
      : from.id !== NO_FIELD_ID && from.id === next.target.id;
    moves.push({ key: old.key, from: from, next: next, sameThing: sameThing });
  });
  form.history.forEach((h) => {
    let open = [];
    moves.forEach((m) => {
      const field = h.def.fields.filter((f) => f.key === m.key)[0];
      if (!field || !sameDefinition(field.target, m.from) || !core.inputFits(field.input, m.next.target)) return;
      if (!m.sameThing && field.label !== m.next.label) return;
      open.push({ field: field, target: m.next.target });
    });
    // not into a custom field that another question of this version keeps
    const targetOf = (f) => (open.filter((o) => o.field === f)[0] || f).target;
    for (let count = -1; count !== open.length;) {
      count = open.length;
      open = open.filter((o) => o.target.kind !== 'field' || !h.def.fields.some((f) => {
        const t = f === o.field ? null : targetOf(f);
        return !!t && t.kind === 'field' && t.name.toLowerCase() === o.target.name.toLowerCase();
      }));
    }
    open.forEach((o) => { o.field.target = o.target; });
  });
}

/**
 * Problems a definition has in this project that the shared checks cannot see: custom fields that are missing or
 * have a type that the input cannot fill, options and fixed values the field does not have, tags that are gone.
 * `blocks: true`: the value could never reach its target, so a changed definition is not saved (see saveForm). Tags
 * and anything that could not be looked up are only reported: the person who saves may not see every tag.
 */
function projectProblems(project, def) {
  const problems = [];
  const report = (path, code, blocks, message) => problems.push({ path: path, code: code, blocks: blocks, message: message });

  /** What is wrong with a target field and the values that will be written to it. `fits(type)`: whether it can be. */
  const checkField = (path, label, target, values, valuesPath, fits, result) => {
    let pf;
    let type;
    try {
      pf = project.findFieldByName(target.name);
      type = pf ? String(pf.typeName) : '';
    } catch (e) {
      report(path, 'fieldUnknown', false, label + ': the field "' + target.name + '" could not be checked.');
      return;
    }
    if (!pf) {
      report(path, 'fieldMissing', true, label + ': this project has no field "' + target.name + '" any more. ' + result);
      return;
    }
    if (type !== target.type && !fits(type)) {
      report(path, 'fieldType', Object.prototype.hasOwnProperty.call(core.FIELD_TYPE_INPUTS, type), label + ': the field "' +
        target.name + '" is now of type "' + type + '" and does not take this value. ' + result);
      return;
    }
    if (core.BUNDLE_TYPES.indexOf(type) < 0) return;
    const missing = [];
    const archived = [];
    try {
      values.forEach((name) => {
        const value = pf.findValueByName(name);
        if (!value) missing.push('"' + name + '"');
        else if (value.isArchived === true) archived.push('"' + name + '"');
      });
    } catch (e) {
      report(valuesPath, 'fieldUnknown', false, label + ': the values of the field "' + target.name + '" could not be checked.');
      return;
    }
    if (missing.length) {
      report(valuesPath, 'values', true, label + ': the field "' + target.name + '" has no value ' + listed(missing) + '. ' + result);
    }
    if (archived.length) {
      report(valuesPath, 'archived', false, label + ': ' + listed(archived) + (archived.length === 1 ? ' is' : ' are') +
        ' archived in the field "' + target.name + '". Tickets can still get ' + (archived.length === 1 ? 'it.' : 'them.'));
    }
  };
  const tagExists = (ref) => {
    try {
      return !!entities.Tag.findByExtensionProperties({ hfTag: ref.key }).first();
    } catch (e) {
      return false;
    }
  };

  def.fields.forEach((field, i) => {
    const target = field.target;
    const path = 'fields.' + i;
    if (!target) return;
    if (target.kind === 'field') {
      checkField(path + '.target', field.label, target, field.options, path + '.options',
        (type) => core.inputWrites(field.input, type), 'The value would go into the ticket description instead.');
    }
    if (target.kind === 'tag' && !tagExists(target.tag)) {
      report(path + '.target', 'tagMissing', false, field.label + ': the tag "' + target.tag.name + '" no longer exists. If there is a new tag with this name, choose another "Saved to" first and then the tag again.');
    }
  });
  def.presets.fields.forEach((preset, i) => {
    const path = 'presets.fields.' + i;
    checkField(path, 'Fixed value for ' + preset.target.name, preset.target, [].concat(preset.value), path + '.value',
      (type) => core.presetFits(type, preset.value), 'New tickets would not get it.');
  });
  def.presets.tags.forEach((ref, i) => {
    if (!tagExists(ref)) report('presets.tags.' + i, 'tagMissing', false, 'The tag "' + ref.name + '" no longer exists, so new tickets do not get it. Remove it or add it again.');
  });
  return problems;
}

function listed(names) {
  return names.slice(0, 5).join(', ') + (names.length > 5 ? ' and ' + (names.length - 5) + ' more' : '');
}

/** The problems as the builder gets them. */
function asWarnings(problems) {
  return problems.map((p) => ({ path: p.path, code: p.code, message: p.message }));
}

/**
 * Website domains from the request (`origins`, kept under that name): { origins } or { errors }. They are stored as
 * YouTrack's "Target domains" take them: host name and optional port, without protocol or path.
 */
function cleanOrigins(list) {
  if (!Array.isArray(list)) return { origins: null };
  const origins = [];
  const errors = [];
  list.slice(0, core.LIMITS.origins + 1).forEach((value, i) => {
    if (!String(value || '').trim()) return;
    const domain = core.cleanDomain(value);
    if (!domain) {
      errors.push({ path: 'origins.' + i, code: 'origin', message: 'Enter a website domain like www.example.com.' });
    } else if (origins.indexOf(domain) < 0) {
      origins.push(domain);
    }
  });
  if (origins.length > core.LIMITS.origins) errors.push({ path: 'origins', code: 'tooMany', message: 'At most ' + core.LIMITS.origins + ' website domains.' });
  return errors.length ? { errors: errors } : { origins: origins };
}

/** The form link from the request: { pageUrl } ('' removes it, null: not sent, so it stays) or { errors }. */
function readPageUrl(value) {
  if (value === undefined || value === null) return { pageUrl: null };
  const pageUrl = core.cleanPageUrl(value);
  if (!pageUrl && value !== '') {
    return { errors: [{ path: 'pageUrl', code: 'pageUrl', message: 'Enter a web address like https://www.example.com/support.html.' }] };
  }
  return { pageUrl: pageUrl };
}

// A carrier keeps its stamp when its form is deleted or moves to another online form. The stamp then matches no
// form, so the intake rule refuses everything that still arrives through it ("This form is no longer available")
// instead of letting unchecked tickets in. Connecting that online form again overwrites the stamp.

function sameDefinition(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ------------------------------------------------------------------ handlers

/** The names of the project's custom fields. YouTrack's REST API leaves out the private ones for admins who may not see them. */
function fieldNames(project) {
  const names = [];
  try {
    project.fields.forEach((field) => { names.push(String(field.name)); });
  } catch (e) {
    // the builder then trusts the list of YouTrack
  }
  return names;
}

const MAX_OWNERS = 200;

/** Whose tags the forms name, { [tag code]: login }: two people can have tags with the same name. */
function tagOwners(store) {
  const owners = {};
  Object.keys(store.forms).forEach((key) => tagRefs(store.forms[key].def).forEach((t) => {
    if (Object.prototype.hasOwnProperty.call(owners, t.ref.key) || Object.keys(owners).length >= MAX_OWNERS) return;
    owners[t.ref.key] = '';
    try {
      const tag = entities.Tag.findByExtensionProperties({ hfTag: t.ref.key }).first();
      if (tag && tag.owner) owners[t.ref.key] = String(tag.owner.login || '');
    } catch (e) {
      // unknown: the builder goes by the name
    }
  }));
  return owners;
}

function getStore(ctx) {
  if (!canUpdate(ctx)) return send(ctx, 403, { error: 'forbidden' });
  const store = readStore(ctx.project);
  return send(ctx, 200, {
    store: store,
    now: Date.now(),
    fields: fieldNames(ctx.project),
    tagOwners: tagOwners(store),
    project: { key: ctx.project.key, name: ctx.project.name }
  });
}

function saveForm(ctx) {
  return mutate(ctx, (store, req) => {
    const norm = core.normalizeDefinition(req.def);
    const origins = cleanOrigins(req.origins);
    const link = readPageUrl(req.pageUrl);
    let form = formOf(store, req.key);
    // The website domains and the form link are saved with the unchanged definition: that must also work for a form
    // whose project changed in the meantime, or that was made before one of the present rules.
    const unchanged = !!form && sameDefinition(form.def, norm.def);
    const errors = (unchanged ? [] : norm.errors).concat(origins.errors || [], link.errors || []);
    if (errors.length) return { code: 400, body: { error: 'invalid', errors: errors } };

    if (req.key && !form) return notFound();
    let dropped = [];
    const foreign = unchanged ? [] : foreignTags(ctx, norm.def, form);
    if (foreign.length) return { code: 400, body: { error: 'invalid', errors: foreign.map((t) => ({ path: t.path, code: 'tagRef', message: 'You are not allowed to add the tag "' + t.ref.name + '" to tickets. Choose another one.' })) } };
    const problems = norm.errors.concat(projectProblems(ctx.project, norm.def));
    const blocking = unchanged ? [] : problems.filter((p) => p.blocks);
    if (blocking.length) return { code: 400, body: { error: 'invalid', errors: asWarnings(blocking) } };
    if (!form) {
      if (Object.keys(store.forms).length >= core.LIMITS.forms) {
        return { code: 400, body: { error: 'invalid', errors: [{ path: 'forms', code: 'tooMany', message: 'A project can have at most ' + core.LIMITS.forms + ' forms.' }] } };
      }
      const key = keyFromTitle(store, norm.def.title);
      if (!core.FORM_KEY_RE.test(key)) {
        return { code: 400, body: { error: 'invalid', errors: [{ path: 'title', code: 'title', message: 'Give the form a title with some letters or digits.' }] } };
      }
      form = {
        key: key, status: 'live', rev: (store.last[key] || 0) + 1, def: norm.def, history: [],
        carrier: { uuid: '', formId: '', title: '', stamp: '', bound: false, boundAt: 0, setupIssue: '', page: null },
        origins: [], pageUrl: '', labels: false, updatedAt: 0, updatedBy: ''
      };
      store.forms[key] = form;
    } else {
      dropped = applyDefinition(form, norm.def, store.last[form.key]);
    }
    if (origins.origins) form.origins = origins.origins;
    if (link.pageUrl !== null) form.pageUrl = link.pageUrl;
    form.updatedAt = Date.now();
    form.updatedBy = login(ctx);
    return { extra: { key: form.key, rev: form.rev, dropped: dropped, warnings: asWarnings(problems) } };
  });
}

function setStatus(ctx) {
  return mutate(ctx, (store, req) => {
    const form = formOf(store, req.key);
    if (!form) return notFound();
    if (req.status !== 'live' && req.status !== 'paused') return { code: 400, body: { error: 'invalid', message: 'Unknown status.' } };
    form.status = req.status;
    form.updatedAt = Date.now();
    form.updatedBy = login(ctx);
    return null;
  });
}

function deleteForm(ctx) {
  return mutate(ctx, (store, req) => {
    const form = formOf(store, req.key);
    if (!form) return notFound();
    store.last[req.key] = Math.max(store.last[req.key] || 0, form.rev);
    delete store.forms[req.key];
    delete store.pending[req.key];
    return null;
  });
}

function retireHistory(ctx) {
  return mutate(ctx, (store, req) => {
    const form = formOf(store, req.key);
    if (!form) return notFound();
    if (form.carrier.page && form.carrier.page.rev !== form.rev) {
      return { code: 400, body: { error: 'invalid', message: 'The direct link still shows version ' + form.carrier.page.rev + '. Update it first, or it would stop working.' } };
    }
    form.history = [];
    letGo(form.carrier);
    form.carrier.other = null;
    return null;
  });
}

function prepareCarrier(ctx) {
  let nonce = '';
  if (!canUpdate(ctx)) return send(ctx, 403, { error: 'forbidden' });
  const req = body(ctx);
  const store = readStore(ctx.project);
  if (req.rev !== store.rev) return send(ctx, 409, { error: 'conflict', store: store });
  const form = formOf(store, req.key);
  if (!form) return send(ctx, 404, notFound().body);
  const uuid = String(req.uuid || '').toLowerCase();
  const formId = String(req.formId || '');
  const title = core.cleanText(req.title, core.LIMITS.title, false);
  if (!UUID_RE.test(uuid) || !core.ENTITY_ID_RE.test(formId) || !title) {
    return send(ctx, 400, { error: 'invalid', message: 'Choose an online form of this project.' });
  }
  const others = Object.keys(store.forms).filter((k) => k !== form.key && store.forms[k].carrier.uuid === uuid);
  if (others.length) {
    return send(ctx, 400, { error: 'invalid', message: 'This online form already carries the form "' + store.forms[others[0]].def.title + '". Each form needs its own online form.' });
  }
  if (form.carrier.uuid !== uuid) {
    form.carrier = { uuid: uuid, formId: formId, title: title, stamp: core.randomId(24), bound: false, boundAt: 0, setupIssue: '', page: null };
  } else {
    form.carrier.formId = formId;
    form.carrier.title = title;
    if (!form.carrier.stamp) form.carrier.stamp = core.randomId(24);
  }
  nonce = core.randomId(24);
  store.pending[form.key] = { nonce: nonce, expires: Date.now() + SETUP_MINUTES * 60000 };
  if (!writeStore(ctx.project, store)) return send(ctx, 400, TOO_LARGE);
  return send(ctx, 200, { store: store, nonce: nonce });
}

function carrierStatus(ctx) {
  if (!canUpdate(ctx)) return send(ctx, 403, { error: 'forbidden' });
  const store = readStore(ctx.project);
  const form = formOf(store, param(ctx, 'key'));
  if (!form) return send(ctx, 404, notFound().body);
  return send(ctx, 200, {
    bound: form.carrier.bound,
    boundAt: form.carrier.boundAt,
    setupIssue: form.carrier.setupIssue,
    pending: Object.prototype.hasOwnProperty.call(store.pending, form.key),
    rev: store.rev
  });
}

function forgetSetup(ctx) {
  return mutate(ctx, (store, req) => {
    const form = formOf(store, req.key);
    if (!form) return notFound();
    form.carrier.setupIssue = '';
    return null;
  });
}

/**
 * Records what YouTrack's own page of the connected online form shows now (Page in form-core.js). The builder calls it
 * after it filled that page; until then, requests from the page are checked against the version it showed before.
 */
// A page that a customer opened before an update is sent within a day. Later, its record would only confuse the rule.
const OPEN_PAGE_MS = 24 * 60 * 60 * 1000;

/**
 * `carrier.other` makes way for another page. Its label fields keep their question (`past`) while people may have that page
 * open: with another name, what they type would be saved under the new one.
 */
function letGo(carrier) {
  const now = Date.now();
  const past = carrier.past;
  Object.keys(past).forEach((id) => { if (past[id] <= now) delete past[id]; });
  if (!carrier.other) return;
  const until = carrier.other.until || now + OPEN_PAGE_MS;
  Object.keys(carrier.other.fields).forEach((key) => {
    const id = carrier.other.fields[key].id;
    past[id] = Math.max(past[id] || 0, until);
  });
}

function setPage(ctx) {
  const stampOf = (name) => {
    const field = ctx.project.findFieldByName(name);
    if (!field) return '';
    if (!core.STAMP_RE.test(String(field.extensionProperties.hfLabel || ''))) {
      // a field that has its stamp already may have got another name in the meantime
      if (!core.LABEL_NAME_RE.test(name)) return '';
      field.extensionProperties.hfLabel = core.randomId(24);
    }
    return field.extensionProperties.hfLabel;
  };
  return mutate(ctx, (store, req) => {
    const form = formOf(store, req.key);
    if (!form) return notFound();
    const page = core.normalizePage(req.page);
    const def = page ? core.definitionForRevision(form, page.rev) : null;
    const known = !!def && page.boxes.every((key) => !!core.fieldByKey(def, key));
    const changed = { code: 400, body: { error: 'invalid', message: 'The form changed in the meantime. Reload the page, then choose "Update direct link".' } };
    if (!known || !form.carrier.bound || String(req.uuid || '').toLowerCase() !== form.carrier.uuid) return changed;
    // The rule empties every stamped field, so only fields with the name of a label field get a stamp.
    const labels = Object.keys(page.fields).map((key) => page.fields[key]);
    labels.forEach((label) => { label.stamp = stampOf(label.name); });
    if (!labels.every((label) => label.stamp)) return changed;
    // `next`: the builder is about to show this page. The rule knows both until the change is through, and afterwards it
    // still knows the one before, for pages that customers opened earlier.
    delete page.next;
    delete page.until;
    if (req.next === true) {
      letGo(form.carrier);
      form.carrier.other = Object.assign({}, page, { next: true });
    } else if (!sameDefinition(page, form.carrier.page)) {
      letGo(form.carrier);
      form.carrier.other = form.carrier.page && Object.assign({}, form.carrier.page, { until: Date.now() + OPEN_PAGE_MS });
      form.carrier.page = page;
    }
    // From now on the page keeps its fields. Other claims stay: in another window, the question to the admin may still be open.
    if (req.next !== true) labels.forEach((label) => { delete store.claims[label.id]; });
    return null;
  });
}

const CLAIM_MS = 60 * 60 * 1000;

/**
 * Reserves label fields that the builder is about to give another name, until the page shows them: YouTrack may wait for the
 * admin's answer for minutes, and no other update may take the fields meanwhile. Not a part of the form: the answer counts even
 * when the form is deleted or gets another link.
 */
function claimFields(ctx) {
  return mutate(ctx, (store, req) => {
    const form = formOf(store, req.key);
    if (!form) return notFound();
    const now = Date.now();
    const { claims } = store;
    Object.keys(claims).forEach((id) => { if (claims[id] <= now) delete claims[id]; });
    (Array.isArray(req.ids) ? req.ids : []).slice(0, 100).forEach((id) => { if (typeof id === 'string' && core.ENTITY_ID_RE.test(id)) claims[id] = now + CLAIM_MS; });
    return null;
  });
}

/**
 * The project field that every ticket gets the name of its form in (store.formField). The builder makes the field, its values
 * and the conditions of the other fields; this only records what the rule writes.
 */
function setFormField(ctx) {
  return mutate(ctx, (store, req) => {
    const next = core.normalizeFormField(req);
    if (next.on) {
      let type = '';
      try {
        const field = ctx.project.findFieldByName(next.name);
        type = field ? String(field.typeName) : '';
      } catch (e) {
        type = '';
      }
      if (type !== 'enum[1]') return { code: 400, body: { error: 'invalid', message: 'This project has no list field "' + next.name + '" with one value.' } };
    }
    Object.keys(next.values).forEach((key) => { if (!formOf(store, key)) delete next.values[key]; });
    store.formField = next;
    return null;
  });
}

/** Whether the direct link of a form shows only its labels. The label fields themselves are made by the builder. */
function setLabels(ctx) {
  return mutate(ctx, (store, req) => {
    const form = formOf(store, req.key);
    if (!form) return notFound();
    form.labels = req.labels === true;
    return null;
  });
}

/** The tags of a definition with their places: [{ path, ref }]. */
function tagRefs(def) {
  return def.fields.map((f, i) => ({ path: 'fields.' + i + '.target', ref: f.target && f.target.kind === 'tag' ? f.target.tag : null }))
    .concat(def.presets.tags.map((ref, i) => ({ path: 'presets.tags.' + i, ref: ref }))).filter((t) => t.ref);
}

/**
 * The tags of a definition that the admin may not add to tickets and that the form did not have before: [{ path, ref }].
 * The builder stamps only tags that the admin may use (stampTag), so these codes come from a request or a file made by hand.
 * `byName`: also those whose code belongs to a tag with another name.
 */
function foreignTags(ctx, def, form, byName) {
  const known = form ? tagRefs(form.def).map((t) => t.ref.key + ' ' + t.ref.name) : [];
  return tagRefs(def).filter((t) => {
    if (known.indexOf(t.ref.key + ' ' + t.ref.name) >= 0) return false;
    try {
      const tag = entities.Tag.findByExtensionProperties({ hfTag: t.ref.key }).first();
      return !!tag && (!mayApplyTag(ctx.currentUser, tag) || (byName === true && tag.name !== t.ref.name));
    } catch (e) {
      return false;
    }
  });
}

/**
 * Whether `user` may add `tag` to tickets: the owner, or a user or group in the tag's "who can tag" setting.
 * The intake rule adds stamped tags without this check, so the builder may only stamp tags the admin could add.
 */
function mayApplyTag(user, tag) {
  try {
    if (tag.owner && tag.owner.login === user.login) return true;
  } catch (e) {
    // fall through to the lists
  }
  let allowed = false;
  try {
    tag.permittedTagUsers.forEach((u) => {
      if (u && u.login === user.login) allowed = true;
    });
  } catch (e) {
    allowed = false;
  }
  if (allowed) return true;
  try {
    tag.permittedTagUserGroups.forEach((g) => {
      if (!allowed && g && user.isInGroup(g.name)) allowed = true;
    });
  } catch (e) {
    return false;
  }
  return allowed;
}

function stampTag(ctx) {
  if (!canUpdate(ctx)) return send(ctx, 403, { error: 'forbidden' });
  const req = body(ctx);
  const name = core.cleanText(req.name, 200, false);
  const owner = core.cleanText(req.ownerLogin, 100, false);
  if (!name) return send(ctx, 400, { error: 'invalid', message: 'Choose a tag.' });
  let tag = null;
  try {
    entities.Tag.findByName(name).forEach((candidate) => {
      if (tag) return;
      let ownerLogin = '';
      try {
        ownerLogin = candidate.owner ? candidate.owner.login : '';
      } catch (e) {
        ownerLogin = '';
      }
      if (owner && ownerLogin !== owner) return;
      if (mayApplyTag(ctx.currentUser, candidate)) tag = candidate;
    });
  } catch (e) {
    tag = null;
  }
  // one answer for both: nobody should learn the names of tags that are not shared with them
  if (!tag) return send(ctx, 404, { error: 'notFound', message: 'The tag "' + name + '" was not found, or you are not allowed to add it to tickets. A form cannot add it then either.' });
  let key = '';
  try {
    key = String(tag.extensionProperties.hfTag || '');
  } catch (e) {
    key = '';
  }
  if (!core.STAMP_RE.test(key)) {
    key = core.randomId(24);
    tag.extensionProperties.hfTag = key;
  }
  return send(ctx, 200, { key: key, name: tag.name });
}

function withoutFieldIds(def) {
  def.fields.concat(def.presets.fields).forEach((item) => {
    if (item.target && item.target.kind === 'field') item.target.id = NO_FIELD_ID;
  });
  return def;
}

/**
 * Older versions of an imported form. Each one is checked like the current definition, and it is dropped when its
 * definition has errors, its revision is not a whole number below `rev`, or an earlier entry has the same revision.
 */
function importedHistory(list, rev) {
  const seen = [];
  const history = [];
  (Array.isArray(list) ? list : []).slice(0, core.LIMITS.history).forEach((h) => {
    if (!h || typeof h !== 'object' || typeof h.rev !== 'number' || Math.floor(h.rev) !== h.rev) return;
    if (h.rev < 1 || h.rev >= rev || seen.indexOf(h.rev) >= 0) return;
    const norm = core.normalizeDefinition(h.def);
    // older versions never use their fixed values, and soft errors do not stop the rule
    if (norm.errors.some((e) => !e.soft && e.path.indexOf('presets') !== 0)) return;
    seen.push(h.rev);
    history.push({ rev: h.rev, def: withoutFieldIds(norm.def) });
  });
  return history;
}

function importForms(ctx) {
  return mutate(ctx, (store, req) => {
    const incoming = req.forms && typeof req.forms === 'object' && !Array.isArray(req.forms) ? req.forms : null;
    if (!incoming) return { code: 400, body: { error: 'invalid', message: 'The file has no forms.' } };
    // The builder cannot show what older versions do, so they are kept only when the admin chose to keep them.
    const keepHistory = req.keepHistory === true;
    const keys = Object.keys(incoming);
    const errors = [];
    const ready = [];
    keys.forEach((key) => {
      const item = incoming[key] && typeof incoming[key] === 'object' ? incoming[key] : {};
      if (!core.FORM_KEY_RE.test(key)) {
        errors.push({ path: key, code: 'key', message: 'Form key "' + String(key).slice(0, 40) + '" is not valid.' });
        return;
      }
      const norm = core.normalizeDefinition(item.def);
      const soft = norm.errors.filter((e) => e.soft);
      norm.errors.filter((e) => !e.soft).forEach((e) => errors.push({ path: key + '.' + e.path, code: e.code, message: (norm.def.title || key) + ': ' + e.message }));
      const origins = cleanOrigins(item.origins);
      (origins.errors || []).forEach((e) => errors.push({ path: key + '.' + e.path, code: e.code, message: e.message }));
      // revision (and, when asked for, older revisions) from the backup, so that pages with the exported code keep working;
      // far from the end of the range (normalizeStore), where every later version would get the same number
      const rev = Math.max(1, Math.min(1e6, Math.floor(Number(item.rev) || 1)));
      const history = keepHistory ? importedHistory(item.history, rev) : [];
      ready.push({ key: key, def: withoutFieldIds(norm.def), soft: soft, rev: rev, history: history, status: item.status === 'paused' ? 'paused' : 'live', origins: origins.origins || [] });
    });
    const total = Object.keys(store.forms).concat(keys.filter((k) => !formOf(store, k))).length;
    if (total > core.LIMITS.forms) errors.push({ path: 'forms', code: 'tooMany', message: 'A project can have at most ' + core.LIMITS.forms + ' forms.' });
    if (errors.length) return { code: 400, body: { error: 'invalid', errors: errors.slice(0, 100) } };
    const warnings = [];
    const dropped = [];
    ready.forEach((item) => {
      const form = formOf(store, item.key);
      // A backup file only names a tag by its code. A code of another tag, or of one that this admin may not use, is dropped.
      [item.def].concat(item.history.map((h) => h.def)).forEach((def) => {
        foreignTags(ctx, def, form, true).forEach((t) => {
          t.ref.key = core.randomId(24);
          if (def === item.def) warnings.push({ path: item.key + '.' + t.path, code: 'tagRef', message: (item.def.title || item.key) + ': choose the tag "' + t.ref.name + '" again.' });
        });
      });
      if (form) {
        // whether it is paused and its websites are not part of what a file may change
        const revs = applyDefinition(form, item.def, store.last[form.key]);
        if (revs.length) dropped.push({ title: item.def.title, revs: revs });
        form.updatedAt = Date.now();
        form.updatedBy = login(ctx);
      } else {
        store.forms[item.key] = {
          key: item.key, status: item.status, rev: item.rev, def: item.def, history: item.history,
          carrier: { uuid: '', formId: '', title: '', stamp: '', bound: false, boundAt: 0, setupIssue: '', page: null },
          origins: item.origins, pageUrl: '', labels: false, updatedAt: Date.now(), updatedBy: login(ctx)
        };
      }
      item.soft.concat(projectProblems(ctx.project, item.def)).filter((w) => w.code !== 'archived').forEach((w) => {
        warnings.push({ path: item.key + '.' + w.path, code: w.code, message: (item.def.title || item.key) + ': ' + w.message });
      });
    });
    return { extra: { warnings: warnings.slice(0, 100), dropped: dropped } };
  });
}

function endpoint(method, path, handle) {
  return { scope: 'project', method: method, path: path, permissions: ['UPDATE_PROJECT'], handle: handle };
}

exports.httpHandler = {
  endpoints: [
    endpoint('GET', 'store', getStore),
    endpoint('POST', 'form/save', saveForm),
    endpoint('POST', 'form/status', setStatus),
    endpoint('POST', 'form/delete', deleteForm),
    endpoint('POST', 'form/retire-history', retireHistory),
    endpoint('POST', 'carrier/prepare', prepareCarrier),
    endpoint('GET', 'carrier/status', carrierStatus),
    endpoint('POST', 'carrier/forget-setup', forgetSetup),
    endpoint('POST', 'carrier/page', setPage),
    endpoint('POST', 'form/labels', setLabels),
    endpoint('POST', 'form/claim', claimFields),
    endpoint('POST', 'form-field', setFormField),
    endpoint('POST', 'tag/stamp', stampTag),
    endpoint('POST', 'import', importForms)
  ]
};
