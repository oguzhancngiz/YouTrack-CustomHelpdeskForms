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
 * What can happen between two windows, slow answers and open pages. Every scenario starts in an empty world and returns
 * [what happened, what should happen]. dev/world-test.py runs them.
 */
(function () {
  'use strict';

  const { World: W, FormCore: Core } = window;
  const { yt } = W;
  yt.feedbackForms.splice(0);
  const online = () => yt.feedbackForms.map((f) => (f.disabled ? 'off' : 'on') + (Object.values(W.store().forms).some((x) => x.carrier.uuid === f.uuid) ? ' (the link)' : ''));
  const titles = (key) => W.openPage(W.form(key).carrier.uuid).map((box) => box.title);
  /** A question of YouTrack to the admin: the request for which `fits(path, body)` waits until `answer()`. */
  const question = (fits) => {
    const q = { asked: false };
    W.beforePost = (path, body) => (fits(path, body || {}) && !q.asked ? new Promise((done) => { q.asked = true; q.answer = () => { W.beforePost = null; done(); }; }) : null);
    return q;
  };
  const published = async (title, ...labels) => {
    const tab = await W.open();
    await tab.newForm(title);
    for (const label of labels) await tab.addText(label);
    await tab.publish();
    return tab;
  };
  /** The Share page of a form in a new window, with the code for a website. */
  const sharing = async (key) => {
    const tab = await W.open();
    await tab.click(`hf-form-${key}_share`);
    tab.$('#hf-part-website summary').click();
    await W.until(() => tab.el('hf-copy'));
    return tab;
  };
  /** Whether the copied code reads YouTrack's answer. */
  const cors = async (tab) => {
    let code = '';
    Object.defineProperty(tab.win.navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { code = text; } } });
    await tab.click('hf-copy');
    return code ? /"cors":true/.test(code) : 'nothing copied';
  };
  const chooseBackup = (tab, forms) => {
    const list = new tab.win.DataTransfer();
    list.items.add(new tab.win.File([JSON.stringify({ app: 'custom-helpdesk-forms', v: 1, forms })], 'backup.json', { type: 'application/json' }));
    const input = tab.$('input[type=file]');
    input.files = list.files;
    input.dispatchEvent(new tab.win.Event('change', { bubbles: true }));
    return W.until(tab.dialog);
  };
  /** Two windows with the editors of two published forms, and a label field "Room" that no form uses any more. */
  const withFreeRoom = async () => {
    const first = await published('First');
    await first.click('All forms');
    await first.newForm('Second');
    await first.publish();
    await first.click('All forms');
    await first.newForm('Third');
    await first.addText('Room');
    await first.publish();
    await first.click('All forms');
    await first.click('hf-form-third_delete');
    await first.click('Delete form');
    const second = await W.open();
    await first.click('hf-form-first_edit');
    await second.click('hf-form-second_edit');
    return { first, second };
  };
  /** The list of forms, after the admin left the setup of `title` while its online form was made. */
  const leftWhileMaking = async (title, choose = () => {}) => {
    const tab = await W.open();
    await tab.newForm(title);
    await tab.click('hf-publish-top');
    choose();
    await W.settle();
    const q = question((path) => /feedbackForms$/.test(path));
    tab.press('hf-carrier-create');
    await W.until(() => q.asked);
    tab.press('All forms');
    await W.until(tab.dialog);
    tab.press('Leave');
    await W.until(() => tab.el('hf-form-' + title.toLowerCase() + '_publish'));
    q.answer();
    await W.settle();
    return tab;
  };
  /** The admin declines everything but the new name `name`: no later step repairs what is wrong after that. */
  const onlyRename = (name) => {
    W.beforePost = (path, body) => (body && body.localizedName === name ? null : Promise.reject(new Error('The POST request to "x" was declined by user')));
  };
  const saveNow = async (tab) => { tab.press('hf-save-top'); await W.until(() => /new version|earlier version/.test(tab.text('.hf-messages'))); };
  /** Fills in the page behind the link of a form. Returns what is wrong: answers that are not under the words that the visitor saw. */
  const underItsWords = (key) => {
    const { uuid } = W.form(key).carrier;
    const page = W.openPage(uuid);
    const answers = {};
    page.forEach((box) => { answers[box.title] = 'answer to ' + box.title; });
    const ticket = W.sendPage(uuid, page, answers);
    if (/^REFUSED/.test(ticket)) return [ticket];
    return page.filter((box) => box.id && !/^(Subject|Message|What happened)/.test(box.title) && ticket.indexOf('**' + box.title + ':** answer to ' + box.title) < 0).map((box) => box.title + ' | ' + ticket);
  };
  /**
   * The forms "First" and "Second" are published, and no form uses the label fields `free` any more. The first window adds the
   * questions `labels` to "First" and saves; YouTrack's question about the new name `name` is open (`q`). The second window has
   * the editor of "First", too.
   */
  const renameWaits = async (free, labels, name) => {
    const first = await published('First');
    for (const [title, own] of [['Second', []], ['Third', free]]) {
      await first.click('All forms');
      await first.newForm(title);
      for (const label of own) await first.addText(label);
      await first.publish();
    }
    await first.click('All forms');
    await first.click('hf-form-third_delete');
    await first.click('Delete form');
    await first.click('hf-form-first_edit');
    for (const label of labels) await first.addText(label);
    const q = question((path, body) => body.localizedName === name);
    first.press('hf-save-top');
    await W.until(() => q.asked);
    const opening = W.open(); // does not settle before the answer
    const second = W.tabs[1];
    await W.until(() => second.doc && second.el('hf-form-first_edit'));
    second.press('hf-form-first_edit');
    await W.until(() => second.$$('.hf-field-grip').length === 3 + labels.length);
    return { first, second, q, done: async () => { await opening; await W.settle(); } };
  };
  const bobsTag = { id: '6-9', name: 'vip', owner: { login: 'bob', name: 'Bob Team' }, visibleFor: { name: 'All Users' }, readSharingSettings: { permittedGroups: [{ name: 'All Users' }], permittedUsers: [] } };

  window.Scenarios = {
    async 'a page that stayed open over three updates'() {
      const tab = await published('Contact', 'Room number');
      const { uuid } = W.form('contact').carrier;
      const page = W.openPage(uuid);
      await tab.click('hf-edit-form');
      await tab.click(tab.of(3, 'remove'));
      await tab.save();
      tab.type(tab.of(2, 'label'), 'Your message');
      await tab.save();
      await tab.addText('Order number');
      await tab.save();
      return [[W.sendPage(uuid, page, { 'Subject*': 'Hi', 'Room number': 'A13' }), titles('contact').slice(-2)], ['Hi | **Room number:** A13', ['Your message', 'Order number']]];
    },

    async 'a page from before "Accept only the latest version"'() {
      const tab = await published('Contact', 'Room number');
      const { uuid } = W.form('contact').carrier;
      const page = W.openPage(uuid);
      await tab.click('hf-edit-form');
      await tab.click(tab.of(3, 'remove'));
      await tab.save();
      W.other('form/retire-history', { key: 'contact' });
      await tab.addText('Order number');
      await tab.save();
      return [/Order number/.test(W.sendPage(uuid, page, { 'Subject*': 'Hi', 'Room number': 'A13' })), false];
    },

    async 'what is typed while the next view loads'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.save();
      let go = null;
      W.beforeBackend = (path) => (path === 'store' ? new Promise((done) => { go = done; }) : null);
      tab.press('All forms');
      await W.until(() => go);
      tab.type(tab.of(1, 'label'), 'What is it about?');
      tab.press('All forms'); // a second click
      W.beforeBackend = null;
      go();
      await W.until(tab.dialog);
      const asked = tab.text('dialog[open] h2');
      await tab.click('Keep editing');
      return [[asked, tab.dialog(), tab.el(tab.of(1, 'label')).value], ['Save your changes?', null, 'What is it about?']];
    },

    async '"Publish" in a window from before the form had a link'() {
      const first = await W.open();
      await first.newForm('Contact');
      await first.click('hf-publish-top');
      const second = await W.open();
      await second.click('hf-form-contact_publish');
      await first.click('hf-carrier-create');
      const { uuid } = W.form('contact').carrier;
      await second.click('hf-carrier-create');
      return [[online(), W.form('contact').carrier.uuid === uuid, /in another window/.test(second.text('#hf-part-link'))], [['on (the link)'], true, true]];
    },

    async 'an existing online form, in a window from before the form had a link'() {
      const first = await W.open();
      await first.newForm('Contact');
      await first.click('hf-publish-top');
      const second = await W.open();
      await second.click('hf-form-contact_publish');
      await first.click('hf-carrier-create');
      const { uuid } = W.form('contact').carrier;
      yt.youtrack('admin/projects/0-4/plugins/helpDeskSettings/feedbackForms', 'POST', { title: 'Spare', blocks: ['Email', 'Summary', 'Description'].map((name, ordinal) => ({ $type: name + 'FeedbackBlock', ordinal })) });
      await second.click('hf-carrier-existing');
      Array.from(second.dialog().querySelectorAll('input[type=radio]')).find((r) => /Spare/.test(r.closest('li, label, div').textContent)).click();
      second.dialog().querySelector('.hf-dialog-actions button').click();
      await W.settle();
      return [[online(), W.form('contact').carrier.uuid === uuid], [['on (the link)', 'on'], true]];
    },

    async '"Delete" in a list that still shows a draft'() {
      const first = await W.open();
      await first.newForm('Contact');
      await first.save();
      await first.click('All forms');
      const second = await W.open();
      await second.click('hf-form-contact_publish');
      await second.click('hf-carrier-create');
      await first.click('hf-form-contact_delete');
      const asked = first.text('dialog[open]');
      await first.click('Delete form');
      return [[/Its link stops working/.test(asked), Object.keys(W.store().forms), online()], [true, [], ['off']]];
    },

    async 'the form is published while the question about deleting is open'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.save();
      await tab.click('All forms');
      await tab.click('hf-form-contact_delete');
      const first = /never published/.test(tab.text('dialog[open]'));
      const other = await W.open();
      await other.click('hf-form-contact_publish');
      await other.click('hf-carrier-create');
      await tab.click('Delete form');
      return [[first, /Its link stops working/.test(tab.text('dialog[open]')), Object.keys(W.store().forms)], [true, true, ['contact']]];
    },

    async 'an import says where answers go, whatever keys the file has'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.pick(tab.of(2, 'target'), 'Notes');
      await tab.pick('hf-tag-add-select', 'needs-triage');
      await tab.click('hf-tag-add');
      await tab.publish();
      await tab.click('All forms');
      const { def } = W.form('contact');
      const told = async (change) => {
        const next = JSON.parse(JSON.stringify(def));
        change(next);
        const dialog = await chooseBackup(tab, { contact: { def: next, rev: 1 } });
        const list = Array.from(dialog.querySelectorAll('.hf-import-changes li')).map((li) => li.textContent);
        await tab.click('Cancel');
        return list;
      };
      const elsewhere = (next) => { next.fields[2].target = { kind: 'description' }; };
      const change = '"Message": saved to ticket description (until now: saved to Notes)';
      return [[
        await told(elsewhere),
        await told((next) => { elsewhere(next); next.fields.forEach((f) => { f.key = 'x_' + f.key; }); }),
        await told((next) => { next.presets.tags = []; next.fields.pop(); }),
        await told((next) => { next.fields[1].label = 'Message'; next.fields[2].label = 'Subject'; })
      ], [
        [change], [change], ['"Message" is no longer asked', 'Tickets no longer get the tag "needs-triage"'],
        ['"Message": saved to ticket summary (until now: saved to Notes)', '"Subject": saved to Notes (until now: saved to ticket summary)']
      ]];
    },

    async 'an import that drops the oldest version'() {
      W.other('form/save', { def: Object.assign(Core.newDefinition('en'), { title: 'Contact' }) });
      const { def } = W.form('contact');
      for (let i = 0; i < Core.LIMITS.history; i++) W.other('form/save', { key: 'contact', def: Object.assign({}, def, { intro: 'Text ' + i }) });
      const tab = await W.open();
      await chooseBackup(tab, { contact: { def, rev: 1 } });
      await tab.click('Import');
      return [/"Contact": Websites that still have the code of version 1 can no longer send this form/.test(tab.text('.hf-messages')), true];
    },

    async 'an approval that comes after a newer version'() {
      const first = await published('Contact');
      await first.click('hf-edit-form');
      const q = question((path, body) => /feedbackForms\/120/.test(path) && body.title);
      first.type('hf-set-intro', 'Text of window 1');
      first.press('hf-save-top');
      await W.until(() => q.asked);
      const opening = W.open(); // does not settle before the answer
      const second = W.tabs[1];
      await W.until(() => second.doc && second.el('hf-form-contact_edit'));
      second.press('hf-form-contact_edit');
      await W.until(() => second.el('hf-set-intro'));
      second.type('hf-set-intro', 'Text of window 2');
      second.press('hf-save-top');
      await W.until(() => /new version/.test(second.text('.hf-messages')));
      q.answer();
      await opening;
      await W.settle();
      const form = W.form('contact');
      return [[titles('contact')[0], form.def.intro, form.carrier.page.rev === form.rev], ['Text of window 2', 'Text of window 2', true]];
    },

    async 'two forms want the same free label field'() {
      const { first, second } = await withFreeRoom();
      await first.addText('Floor');
      await second.addText('Building');
      const q = question((path, body) => body.localizedName === 'Floor');
      first.press('hf-save-top');
      await W.until(() => q.asked);
      second.press('hf-save-top');
      await W.until(() => /new version/.test(second.text('.hf-messages')));
      q.answer();
      await W.settle();
      const { uuid } = W.form('second').carrier;
      return [[titles('first').pop(), titles('second').pop(), W.sendPage(uuid, W.openPage(uuid), { 'Subject*': 'Hi', Building: 'B2' })], ['Floor', 'Building', 'Hi | **Building:** B2']];
    },

    async 'two first publications at the same moment'() {
      const first = await W.open();
      await first.newForm('First');
      await first.pick(first.of(2, 'target'), 'Line');
      await first.pick(first.of(2, 'input'), 'Single-line text');
      await first.click('hf-publish-top');
      const second = await W.open();
      await second.newForm('Second');
      await second.click('hf-publish-top');
      const waiting = [];
      W.beforePost = (path, body) => (body && body.localizedName === 'Message' ? new Promise((done) => { waiting.push(done); }) : null);
      first.press('hf-carrier-create');
      await W.until(() => waiting.length === 1);
      second.press('hf-carrier-create');
      await W.until(() => waiting.length === 2);
      W.beforePost = null;
      waiting.forEach((done) => done());
      await W.settle();
      for (const tab of [first, second]) if (tab.el('hf-look-more')) await tab.click('hf-look-more');
      return [[W.form('first').carrier.bound, W.form('second').carrier.bound], [true, true]];
    },

    async 'two tags with the same name'() {
      yt.tags.push(bobsTag);
      let tab = await W.open();
      await tab.newForm('Contact');
      await tab.click('hf-pal-basic-checkbox');
      const look = () => [tab.el(tab.of(3, 'target')).selectedOptions[0].textContent, /Only .* can see/.test(tab.text(tab.el(tab.of(3, 'notes')))),
        tab.$$('#hf-tags-list li').map((li) => li.textContent)];
      const choose = async (id, value) => {
        const entry = Array.from(tab.el(id).options).find((o) => o.value === value);
        entry.textContent = '(Bob) ' + entry.textContent;
        await tab.pick(id, '(Bob)');
      };
      await choose(tab.of(3, 'target'), 'tag:6-9');
      await choose('hf-tag-add-select', '6-9');
      await tab.click('hf-tag-add');
      const now = look();
      const offered = Array.from(tab.el('hf-tag-add-select').options).filter((o) => /vip/.test(o.textContent)).map((o) => o.value !== '6-9');
      await tab.save();
      tab.close();
      W.later(); // another visit, not a reload
      tab = await W.open();
      await tab.click('hf-form-contact_edit');
      const later = look();
      const right = [later[0].replace('(Bob) ', ''), false, ['vip']];
      return [[now.map((x) => (typeof x === 'string' ? x.replace('(Bob) ', '') : x)), offered, later, /visible only/.test(later[0])], [right, [true], right, false]];
    },

    async 'a tag that is being added when the admin leaves'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.save();
      let go = null;
      W.beforeBackend = (path) => (path === 'tag/stamp' ? new Promise((done) => { go = done; }) : null);
      tab.el('hf-tag-add-select').value = '6-1';
      tab.press('hf-tag-add');
      await W.until(() => go);
      tab.press('All forms');
      await W.nap(50);
      go();
      W.beforeBackend = null;
      await W.until(tab.dialog);
      const asked = tab.text('dialog[open] h2');
      await tab.click('Keep editing');
      await tab.save();
      return [[asked, W.form('contact').def.presets.tags.map((t) => t.name)], ['Save your changes?', ['needs-triage']]];
    },

    async 'websites that were allowed elsewhere'() {
      const tab = await published('Contact');
      const [form] = yt.feedbackForms;
      const allow = async (domain) => {
        if (!tab.el('hf-part-website').open) {
          tab.$('#hf-part-website summary').click();
          await W.settle();
        }
        tab.type('hf-origin-input', domain);
        await tab.click('hf-origin-add');
        await tab.click('Allow');
      };
      await allow('a.example.com');
      form.allowedOrigins += ', shop.example.com'; // as an admin types it in Online Forms
      await allow('b.example.com');
      return [form.allowedOrigins, 'a.example.com,shop.example.com,b.example.com'];
    },

    async 'entries that allow no website'() {
      await published('Contact');
      const [form] = yt.feedbackForms;
      form.allowedOrigins = '*.example.com; WWW.Shop.com, https://ok.example.com/help'; // as an admin types it in Online Forms
      const tab = await sharing('contact');
      const chips = () => tab.$$('.hf-chip span').map((el) => el.textContent);
      const seen = [chips(), tab.$('#hf-part-website .hf-notice').textContent.split(' allow')[0], await cors(tab)];
      tab.type('hf-origin-input', 'https://www.shop.com:443/contact');
      await tab.click('hf-origin-add');
      await tab.click('Allow');
      const allowed = form.allowedOrigins;
      for (const domain of ['ok.example.com', 'www.shop.com']) {
        tab.$(`[aria-label="Remove ${domain}"]`).click();
        await W.settle();
        await tab.click('Remove website');
      }
      return [[...seen, allowed, chips(), await cors(tab)],
        [['*.example.com', 'WWW.Shop.com', 'ok.example.com'], '"*.example.com", "WWW.Shop.com"', true,
          '*.example.com,WWW.Shop.com,https://ok.example.com/help,www.shop.com', ['*.example.com', 'WWW.Shop.com'], false]];
    },

    async 'websites go along to another link'() {
      await published('Contact');
      yt.feedbackForms[0].allowedOrigins = 'http://shop.example.com, *.example.com';
      const tab = await sharing('contact');
      const before = await cors(tab);
      tab.$('#hf-part-advanced summary').click();
      await W.settle();
      await tab.click('hf-carrier-create');
      await tab.click('Create another link');
      await W.until(() => tab.el('hf-origins-apply') && tab.el('hf-copy'));
      const waiting = [W.form('contact').origins, tab.el('hf-origins-apply').textContent, await cors(tab)];
      await tab.click('hf-origins-apply');
      await tab.click('Allow');
      return [[before, ...waiting, yt.feedbackForms[1].allowedOrigins, await cors(tab)],
        [true, ['shop.example.com'], 'Allow shop.example.com', false, 'shop.example.com', true]];
    },

    async 'a YouTrack with CAPTCHA keys'() {
      const captcha = () => yt.feedbackForms.map((f) => (f.disabled ? 'off' : f.useCaptcha ? 'CAPTCHA' : 'open'));
      const first = await published('Contact');
      const seen = [W.form('contact').carrier.bound, captcha()];
      yt.feedbackForms[0].useCaptcha = true;
      const tab = await sharing('contact');
      tab.$('#hf-part-advanced summary').click();
      await W.settle();
      await tab.click('hf-carrier-create');
      await tab.click('Create another link');
      await W.until(() => /The link is ready/.test(tab.text('#hf-part-link')));
      seen.push(captcha(), W.form('contact').carrier.uuid === yt.feedbackForms[1].uuid);
      // an online form of the project that has CAPTCHA, as YouTrack makes it
      yt.youtrack('admin/projects/0-4/plugins/helpDeskSettings/feedbackForms', 'POST', { title: 'Spare', blocks: ['Email', 'Summary', 'Description'].map((name, ordinal) => ({ $type: name + 'FeedbackBlock', ordinal })) });
      seen.push(captcha());
      await first.click('All forms');
      await first.newForm('Order');
      await first.click('hf-publish-top');
      await first.click('hf-carrier-existing');
      Array.from(first.dialog().querySelectorAll('input[type=radio]')).find((el) => !el.disabled && /Spare[^]*CAPTCHA is on. The setup/.test(el.closest('li, label, div').textContent)).click();
      let writes = 0;
      W.beforePost = (path, body) => (body && body.useCaptcha ? (writes += 1, Promise.reject(new Error('The POST request to "x" was declined by user'))) : null);
      first.dialog().querySelector('.hf-dialog-actions button').click();
      await W.until(() => /The link is ready/.test(first.text('#hf-part-link')));
      return [[...seen, writes, W.form('order').carrier.bound, captcha(), /CAPTCHA was on before the setup. It is off now/.test(first.text('#hf-part-captcha'))],
        [true, ['open'], ['off', 'CAPTCHA'], true, ['off', 'CAPTCHA', 'CAPTCHA'], 1, true, ['off', 'CAPTCHA', 'open'], true]];
    },

    async 'CAPTCHA comes back after a setup that did not work'() {
      yt.youtrack('admin/projects/0-4/plugins/helpDeskSettings/feedbackForms', 'POST', { title: 'Spare', blocks: ['Email', 'Summary', 'Description'].map((name, ordinal) => ({ $type: name + 'FeedbackBlock', ordinal })) });
      const [spare] = yt.feedbackForms;
      spare.disabled = true;
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.click('hf-publish-top');
      await tab.click('hf-carrier-existing');
      tab.dialog().querySelector('input[type=radio]').click();
      const { submitFetch } = W;
      W.submitFetch = async () => ({ type: 'opaque', ok: false, status: 0 }); // the setup ticket does not arrive
      W.beforePost = (path, body) => (body && body.useCaptcha ? Promise.reject(new Error('The POST request to "x" was declined by user')) : null);
      tab.dialog().querySelector('.hf-dialog-actions button').click();
      await W.until(() => /did not confirm the setup within/.test(tab.text('#hf-part-link')));
      const failed = [spare.useCaptcha, /It is off now, because/.test(tab.doc.body.textContent), /turned off\. Turn it on/.test(tab.text('#hf-part-link'))];
      W.beforePost = null;
      W.submitFetch = async () => { throw new TypeError('Failed to fetch'); };
      await tab.click('hf-carrier-retry');
      const broken = [spare.useCaptcha, /Sending a setup ticket failed/.test(tab.text('#hf-part-link'))];
      W.submitFetch = submitFetch;
      await tab.click('hf-carrier-retry');
      return [[...failed, ...broken, W.form('contact').carrier.bound, spare.useCaptcha], [false, true, false, true, true, true, true]];
    },

    async 'CAPTCHA goes along to another link, also when the admin leaves meanwhile'() {
      await published('Contact');
      yt.feedbackForms[0].useCaptcha = true;
      const tab = await sharing('contact');
      tab.$('#hf-part-advanced summary').click();
      await W.settle();
      await tab.click('hf-carrier-create');
      const q = question((path, body) => body.disabled === true);
      tab.press('Create another link');
      await W.until(() => q.asked);
      tab.press('All forms');
      await W.until(tab.dialog);
      tab.press('Leave');
      await W.until(() => tab.el('hf-form-contact_publish'));
      q.answer();
      await W.settle();
      const left = [W.form('contact').carrier.bound, yt.feedbackForms[1].useCaptcha];
      await tab.click('hf-form-contact_publish');
      await tab.click('hf-carrier-retry');
      return [[...left, online(), W.form('contact').carrier.bound, yt.feedbackForms[1].useCaptcha], [false, false, ['off', 'on (the link)'], true, true]];
    },

    async 'a backup has what is stored now'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.save();
      await tab.click('All forms');
      const { def } = W.form('contact');
      def.fields[1].label = 'Newest label';
      W.other('form/save', { key: 'contact', def });
      W.other('form/save', { def: Object.assign(Core.newDefinition('en'), { title: 'Second form' }) });
      await tab.click('hf-export');
      const { forms } = JSON.parse(await W.until(() => W.download));
      return [[Object.keys(forms), forms.contact.def.fields[1].label], [['contact', 'second-form'], 'Newest label']];
    },

    async 'the answer to the first save gets lost'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      W.loseAnswers = true;
      await tab.save();
      W.loseAnswers = false;
      tab.type(tab.of(1, 'label'), 'Other words');
      await tab.save();
      return [Object.values(W.store().forms).map((f) => [f.key, f.def.fields[1].label]), [['contact', 'Other words']]];
    },

    async 'leaving while the online form is made'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.click('hf-publish-top');
      const q = question((path) => /feedbackForms$/.test(path));
      tab.press('hf-carrier-create');
      await W.until(() => q.asked);
      tab.press('All forms');
      await W.until(tab.dialog);
      tab.press('Leave');
      await W.until(() => tab.el('hf-form-contact_publish'));
      tab.press('hf-form-contact_publish'); // back before the request is through
      await W.until(() => tab.el('hf-carrier-create'));
      tab.press('hf-carrier-create');
      await W.nap(50);
      q.answer();
      await W.settle();
      return [[online(), W.form('contact').carrier.bound], [['on (the link)'], true]];
    },

    async 'starting again with a new online form turns off the first one'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.click('hf-publish-top');
      W.beforeBackend = (path) => { if (path === 'carrier/prepare') throw yt.fail(500, { error: 'server_error' }); };
      await tab.click('hf-carrier-create');
      W.beforeBackend = null;
      await tab.click('Start again');
      return [online(), ['off', 'on (the link)']];
    },

    async 'an admin who may not see private fields'() {
      let tab = await W.open();
      await tab.newForm('Contact');
      await tab.click('hf-pal-pf-92-4'); // "Customer ID", a private field
      await tab.save();
      tab.close();
      W.later(); // another visit, not a reload
      const { fetchYouTrack } = W.host;
      W.host.fetchYouTrack = async (path, opts) => {
        const answer = await fetchYouTrack(path, opts);
        return /\/customFields$/.test(path) && Array.isArray(answer) ? answer.filter((x) => x.isPublic !== false) : answer;
      };
      tab = await W.open();
      const told = /cannot be saved/.test(tab.text('.hf-form-card'));
      await tab.click('hf-form-contact_edit');
      tab.type('hf-set-title', 'Contact us');
      await tab.save();
      const { def } = W.form('contact');
      tab.close();
      W.later();
      yt.customFields.splice(yt.customFields.findIndex((x) => x.field.name === 'Customer ID'), 1);
      tab = await W.open();
      return [[told, def.title, def.fields[3].target.name, /"Customer ID" is no longer in this project, you may not see it/.test(tab.text('.hf-form-card'))], [false, 'Contact us', 'Customer ID', true]];
    },

    // ---- updates of the link that wait for an approval while something else is saved

    async 'a second save during an update, and then the approval is declined'() {
      const tab = await published('Contact', 'Room number');
      const { uuid } = W.form('contact').carrier;
      await tab.click('hf-edit-form');
      tab.el(tab.of(3, 'required')).click();
      await tab.save();
      await tab.click(tab.of(3, 'remove'));
      const asked = [];
      const isPage = (path, body) => /feedbackForms\/120/.test(path) && body.title;
      W.beforePost = (path, body) => (isPage(path, body) ? new Promise((done, fail) => { asked.push({ done, fail }); }) : null);
      tab.press('hf-save-top');
      await W.until(() => asked.length === 1);
      tab.press('hf-pal-basic-text');
      await W.until(() => tab.$$('.hf-field-grip').length === 4);
      tab.type(tab.of(3, 'label'), 'Order number');
      tab.el(tab.of(3, 'required')).click();
      tab.press('hf-save-top');
      await W.until(() => W.form('contact').def.fields.length === 4);
      asked[0].done();
      await W.until(() => asked.length === 2);
      const send = () => W.sendPage(uuid, W.openPage(uuid), { 'Subject*': 'Hi', Message: 'It is broken' });
      const meanwhile = send();
      const declined = new Error('The POST request to "x" was declined by user');
      W.beforePost = (path, body) => (isPage(path, body) ? Promise.reject(declined) : null); // the update of the second save, too
      asked[1].fail(declined);
      await W.settle();
      return [[titles('contact').slice(-2), meanwhile, send(), /earlier version/.test(tab.text('.hf-messages'))], [['Subject*', 'Message'], 'Hi | It is broken', 'Hi | It is broken', true]];
    },

    async 'an approval for a label field that comes after a newer version'() {
      const first = await published('Contact', 'Room');
      const { uuid } = W.form('contact').carrier;
      await first.click('hf-edit-form');
      first.el(first.of(3, 'required')).click();
      const q = question((path, body) => body.localizedName === 'Room*');
      first.press('hf-save-top'); // Room is required
      await W.until(() => q.asked);
      const opening = W.open();
      const second = W.tabs[1];
      await W.until(() => second.doc && second.el('hf-form-contact_edit'));
      second.press('hf-form-contact_edit');
      await W.until(() => second.el('hf-save-top') && second.$$('.hf-field-grip').length === 4);
      second.el(second.of(3, 'required')).click(); // and here it is optional again
      second.press('hf-save-top');
      await W.until(() => /new version/.test(second.text('.hf-messages')));
      q.answer();
      await opening;
      await W.settle();
      const form = W.form('contact');
      return [[form.def.fields[3].required, titles('contact').pop(), form.carrier.page.rev === form.rev, W.sendPage(uuid, W.openPage(uuid), { 'Subject*': 'Hi' })], [false, 'Room', true, 'Hi | _Sent with the form "Contact" (version ' + form.rev + ')._']];
    },

    async 'a question with the old words of a label field that is being renamed'() {
      const { first, second } = await withFreeRoom();
      await first.addText('Floor');
      await second.addText('Room');
      const q = question((path, body) => body.localizedName === 'Floor');
      first.press('hf-save-top');
      await W.until(() => q.asked);
      second.press('hf-save-top');
      await W.until(() => /new version/.test(second.text('.hf-messages')));
      q.answer();
      await W.settle();
      const { uuid } = W.form('second').carrier;
      return [[titles('first').pop(), titles('second').pop(), W.sendPage(uuid, W.openPage(uuid), { 'Subject*': 'Hi', Room: 'R1' })], ['Floor', 'Room', 'Hi | **Room:** R1']];
    },

    async 'a new label field that another form takes before the page is recorded'() {
      const first = await published('First');
      await first.click('All forms');
      await first.newForm('Second');
      await first.publish();
      await first.click('All forms');
      const second = await W.open();
      await first.click('hf-form-first_edit');
      await first.addText('Floor');
      await second.click('hf-form-second_edit');
      await second.addText('Building');
      let go = null;
      W.beforeBackend = (path) => (path === 'carrier/page' && !go ? new Promise((done) => { go = done; }) : null);
      first.press('hf-save-top');
      await W.until(() => go);
      const q = question((path, body) => body.localizedName === 'Building');
      second.press('hf-save-top');
      await W.until(() => q.asked);
      W.beforeBackend = null;
      go();
      await W.until(() => /new version/.test(first.text('.hf-messages')));
      q.answer();
      await W.settle();
      const { uuid } = W.form('first').carrier;
      return [[titles('first').pop(), titles('second').pop(), W.sendPage(uuid, W.openPage(uuid), { 'Subject*': 'Hi', Floor: 'F3' })], ['Floor', 'Building', 'Hi | **Floor:** F3']];
    },

    async 'published in another window while this one waits for an approval'() {
      const first = await W.open();
      await first.newForm('Contact');
      await first.click('hf-publish-top');
      const q = question((path) => /feedbackForms$/.test(path));
      first.press('hf-carrier-create');
      await W.until(() => q.asked);
      const opening = W.open();
      const second = W.tabs[1];
      await W.until(() => second.doc && second.el('hf-form-contact_publish'));
      second.press('hf-form-contact_publish');
      await W.until(() => second.el('hf-carrier-create'));
      second.press('hf-carrier-create');
      await W.until(() => /The link is ready/.test(second.text('#hf-part-link')));
      const { uuid } = W.form('contact').carrier;
      q.answer();
      await opening;
      await W.settle();
      return [[W.form('contact').carrier.uuid === uuid, online().sort(), W.sendPage(uuid, W.openPage(uuid), { 'Subject*': 'Hi' }).slice(0, 2), /in another window/.test(first.text('#hf-part-link'))], [true, ['off', 'on (the link)'], 'Hi', true]];
    },

    // ---- online forms that were made but not connected

    async 'an unfinished online form that another form uses by now'() {
      const tab = await leftWhileMaking('Alpha');
      await tab.newForm('Beta');
      await tab.click('hf-publish-top');
      await tab.click('hf-carrier-existing');
      tab.dialog().querySelector('input[type=radio]').click();
      tab.dialog().querySelector('.hf-dialog-actions button').click();
      await W.settle();
      await tab.click('All forms');
      await tab.click('hf-form-alpha_publish');
      await tab.click('hf-carrier-create');
      return [[online(), W.form('alpha').carrier.bound, W.form('beta').carrier.bound], [['on (the link)', 'on (the link)'], true, true]];
    },

    async 'the choice of the names stays with an unfinished setup'() {
      const tab = await leftWhileMaking('Contact', () => W.tabs[0].$$('#hf-part-link input[type=radio]')[1].click());
      await tab.click('hf-form-contact_publish');
      const before = yt.customFields.length;
      await tab.click('hf-carrier-retry');
      return [[W.form('contact').labels, yt.customFields.length - before, online()], [false, 0, ['on (the link)']]];
    },

    async 'an unfinished online form that was deleted in YouTrack'() {
      const first = await W.open();
      await first.newForm('Contact');
      await first.click('hf-publish-top');
      W.beforeBackend = (path) => { if (path === 'carrier/prepare') throw new TypeError('Failed to fetch'); };
      await first.click('hf-carrier-create');
      W.beforeBackend = null;
      const second = await W.open();
      await second.click('hf-form-contact_publish');
      await second.click('hf-carrier-create');
      const { uuid } = W.form('contact').carrier;
      await first.click('hf-carrier-retry'); // too late
      const after = online();
      yt.feedbackForms.splice(yt.feedbackForms.findIndex((f) => f.uuid !== uuid), 1);
      first.$('#hf-part-advanced summary').click();
      await W.settle();
      await first.click('hf-carrier-create');
      await first.click('Create another link');
      return [[after, online(), W.form('contact').carrier.bound], [['off', 'on (the link)'], ['off', 'on (the link)'], true]];
    },

    async 'a form that is deleted and made again with the same title'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.click('hf-publish-top');
      const { submitFetch } = W;
      W.submitFetch = async () => ({ type: 'opaque', ok: false, status: 0 }); // the setup ticket does not arrive
      await tab.click('hf-carrier-create');
      W.submitFetch = submitFetch;
      await tab.click('All forms');
      await tab.click('hf-form-contact_delete');
      await tab.click('Delete form');
      yt.feedbackForms.forEach((f) => { f.disabled = true; }); // as the message says
      await tab.newForm('Contact');
      await tab.click('hf-publish-top');
      const offered = !!tab.el('hf-carrier-retry');
      await tab.click('hf-carrier-create');
      return [[offered, online(), W.form('contact').carrier.bound], [false, ['off', 'on (the link)'], true]];
    },

    // ---- the list, the editor and slow answers

    async '"Save draft" and at once "All forms"'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      const { fetchApp } = W.host;
      W.host.fetchApp = async (path, opts) => {
        if (path === 'backend/form/save') await W.nap(60);
        const answer = await fetchApp(path, opts);
        if (path === 'backend/store') await W.nap(150);
        return answer;
      };
      tab.press('hf-save-top');
      await W.nap(5);
      tab.press('All forms');
      await W.until(() => !tab.el('hf-save-top'));
      await W.settle();
      return [!!tab.el('hf-form-contact_edit'), true];
    },

    async 'a project field that is renamed or removed while the editor is open'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.pick(tab.of(2, 'target'), 'Notes');
      await tab.save();
      const at = yt.customFields.findIndex((x) => x.field.name === 'Notes');
      const back = async () => { tab.doc.dispatchEvent(new tab.win.Event('visibilitychange')); await W.settle(); return tab.text(tab.el(tab.of(2, 'fixes'))); };
      yt.customFields[at].field.name = 'Remarks';
      const renamed = await back();
      yt.customFields.splice(at, 1);
      return [[renamed, await back()], ['Save to "Remarks"', 'Save to "Line in description"']];
    },

    async 'two windows save the same new form'() {
      const first = await W.open();
      const second = await W.open();
      await first.click('hf-empty-create');
      await second.click('hf-empty-create');
      await first.save();
      await second.save();
      return [Object.keys(W.store().forms).length, 2];
    },

    async 'the list of forms never comes'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.save();
      let asked = false;
      W.beforeBackend = (path) => { if (path !== 'store' || asked) return null; asked = true; return new Promise(() => {}); };
      tab.press('All forms');
      await W.until(() => tab.el('hf-form-contact_edit'));
      return [asked, true];
    },

    // ---- the same form in two windows, or a form that goes, while a question of YouTrack is open

    async 'the same form in two windows gives a free label field two names'() {
      const { q, second, done } = await renameWaits(['Room'], ['Building'], 'Building');
      second.type(second.of(3, 'label'), 'Floor');
      await saveNow(second);
      q.answer();
      onlyRename('Building');
      await done();
      return [[underItsWords('first'), titles('first').pop()], [[], 'Floor']];
    },

    async 'a free label field that the other window has put on the page meanwhile'() {
      const { q, second, done } = await renameWaits(['Room', 'Desk'], ['Alpha', 'Building'], 'Alpha');
      second.press(second.of(4, 'remove'));
      second.type(second.of(3, 'label'), 'Floor');
      await saveNow(second);
      q.answer();
      onlyRename('Building');
      await done();
      return [underItsWords('first'), []];
    },

    async 'the other window saves without the question that waits for its label field'() {
      const { q, second, done } = await renameWaits(['Room'], ['Building'], 'Building');
      second.press(second.of(3, 'remove'));
      second.type('hf-set-intro', 'Hello');
      await saveNow(second);
      second.press('All forms');
      await W.until(() => second.el('hf-form-second_edit'));
      second.press('hf-form-second_edit');
      await W.until(() => second.$$('.hf-field-grip').length === 3);
      second.press('hf-pal-basic-text');
      await W.until(() => second.$$('.hf-field-grip').length === 4);
      second.type(second.of(3, 'label'), 'Room');
      await saveNow(second);
      q.answer();
      await done();
      return [[underItsWords('second'), titles('second').pop()], [[], 'Room']];
    },

    async 'the form is deleted while its label field waits for its name'() {
      const { q, second, done } = await renameWaits(['Room'], ['Building'], 'Building');
      W.other('form/delete', { key: 'first' });
      second.press('All forms');
      await W.until(() => second.el('hf-form-second_edit'));
      second.press('hf-form-second_edit');
      await W.until(() => second.$$('.hf-field-grip').length === 3);
      second.press('hf-pal-basic-text');
      await W.until(() => second.$$('.hf-field-grip').length === 4);
      second.type(second.of(3, 'label'), 'Room');
      await saveNow(second);
      q.answer();
      await done();
      return [[underItsWords('second'), titles('second').pop()], [[], 'Room']];
    },

    async 'a late approval drops a box of the newer page, and the next one is declined'() {
      const first = await published('Contact');
      await first.click('hf-edit-form');
      await first.addText('Order');
      const isPage = (path, body) => /feedbackForms\/120/.test(path) && body.title;
      const q = question(isPage);
      first.press('hf-save-top');
      await W.until(() => q.asked);
      const opening = W.open();
      const second = W.tabs[1];
      await W.until(() => second.doc && second.el('hf-form-contact_edit'));
      second.press('hf-form-contact_edit');
      await W.until(() => second.$$('.hf-field-grip').length === 4);
      second.type(second.of(2, 'label'), 'What happened?');
      second.el(second.of(2, 'required')).click();
      await saveNow(second);
      q.answer();
      W.beforePost = (path, body) => (isPage(path, body || {}) ? Promise.reject(new Error('The POST request to "x" was declined by user')) : null);
      await opening;
      await W.settle();
      return [underItsWords('contact'), []];
    },

    async 'an existing online form that was turned on for nothing'() {
      yt.youtrack('admin/projects/0-4/plugins/helpDeskSettings/feedbackForms', 'POST', { title: 'Spare', blocks: ['Email', 'Summary', 'Description'].map((name, ordinal) => ({ $type: name + 'FeedbackBlock', ordinal })) });
      yt.feedbackForms[0].disabled = true;
      const first = await W.open();
      await first.newForm('Contact');
      await first.click('hf-publish-top');
      const second = await W.open();
      await second.click('hf-form-contact_publish');
      await first.click('hf-carrier-existing');
      first.dialog().querySelector('input[type=radio]').click();
      const q = question((path, body) => body.disabled === false);
      first.dialog().querySelector('.hf-dialog-actions button').click();
      await W.until(() => q.asked);
      second.press('hf-carrier-create');
      await W.until(() => /The link is ready/.test(second.text('#hf-part-link')));
      q.answer();
      await W.settle();
      return [online(), ['off', 'on (the link)']];
    },

    // ---- leaving the editor

    async 'the question when the admin leaves: save'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.save();
      tab.type(tab.of(1, 'label'), 'What is it about?');
      await tab.click('All forms');
      const asked = [tab.text('dialog[open] h2'), Array.from(tab.dialog().querySelectorAll('.hf-dialog-actions button')).map((b) => b.textContent)];
      await tab.click('hf-leave-save');
      return [[asked, W.form('contact').def.fields[1].label, !!tab.el('hf-form-contact_edit'), await W.yt.kept()],
        [['Save your changes?', ['Save draft', 'Leave without saving', 'Keep editing']], 'What is it about?', true, 0]];
    },

    async 'the question when the admin leaves: save, but the form has a problem'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.save();
      tab.type(tab.of(1, 'label'), '');
      await tab.click('All forms');
      await tab.click('hf-leave-save');
      return [[!!tab.el('hf-save-top'), /problem/.test(tab.text('.hf-summary')), W.form('contact').def.fields[1].label], [true, true, 'Subject']];
    },

    async 'the question when the admin leaves: leave without saving'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.save();
      tab.type(tab.of(1, 'label'), 'What is it about?');
      await tab.click('All forms');
      await tab.click('hf-leave-discard');
      return [[W.form('contact').def.fields[1].label, !!tab.el('hf-form-contact_edit'), !!tab.$('.hf-kept'), await W.yt.kept()], ['Subject', true, false, 0]];
    },

    async 'a new form in a window that is closed comes back'() {
      let tab = await W.open();
      await tab.newForm('Order a spare part');
      await tab.addText('Serial number');
      await W.settle();
      tab.close(); // the tab, or YouTrack's back button: nothing asks
      W.later(); // a reload a moment later opens the editor again ('a reload opens the form that was open')
      tab = await W.open();
      const offered = tab.text('.hf-kept');
      await tab.click('hf-kept-0');
      await tab.click('hf-kept-restore');
      const back = [tab.el('hf-set-title').value, tab.$$('.hf-field-grip').length];
      await tab.save();
      await tab.click('All forms');
      return [[/Order a spare part \(new form\)/.test(offered), back, Object.values(W.store().forms).map((f) => f.def.title), !!tab.$('.hf-kept'), await W.yt.kept()],
        [true, ['Order a spare part', 4], ['Order a spare part'], false, 0]];
    },

    async 'a reload opens the form that was open'() {
      let tab = await W.open();
      await tab.newForm('Contact');
      await tab.save();
      tab.type(tab.of(2, 'label'), 'Your message');
      await W.settle();
      tab.close(); // a reload: the page is gone, its note is from a moment ago
      tab = await W.open();
      await W.until(() => tab.$('#hf-set-title'));
      const editor = [tab.text('.hf-view h1'), tab.el('hf-set-title').value, /left without saving/.test(tab.text('.hf-kept'))];
      await tab.click('hf-kept-discard');
      await tab.click('hf-go-share');
      tab.close();
      tab = await W.open();
      await W.until(() => /^Publish/.test(tab.text('.hf-view h1')));
      const share = tab.text('.hf-view h1');
      // while another window of the builder is open, a new one starts at the list
      const other = await W.open();
      const list = !!other.$('#hf-new');
      tab.close();
      other.close();
      W.later();
      tab = await W.open();
      return [[editor, share, list, !!tab.$('#hf-new')], [['Edit form: Contact', 'Contact', true], 'Publish: Contact', true, true]];
    },

    async 'changes to a stored form in a window that is closed come back, or are discarded'() {
      let tab = await W.open();
      await tab.newForm('Contact');
      await tab.save();
      tab.type(tab.of(2, 'label'), 'Your message');
      await W.settle();
      tab.close();
      W.later();
      tab = await W.open();
      await tab.click('hf-form-contact_edit');
      const offered = /You changed this form on .* and left without saving/.test(tab.text('.hf-kept'));
      await tab.click('hf-kept-restore');
      const back = [tab.el(tab.of(2, 'label')).value, tab.text('#hf-dirty')];
      tab.close();
      W.later();
      tab = await W.open();
      await tab.click('hf-form-contact_edit');
      await tab.click('hf-kept-discard');
      const after = [tab.el(tab.of(2, 'label')).value, !!tab.$('.hf-kept'), await W.yt.kept()];
      return [[offered, back, after], [true, ['Your message', 'Unsaved changes'], ['Message', false, 0]]];
    },

    async 'the add buttons: ticket first, then the project, then the rest'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      const groups = tab.$$('.hf-palette-group h4').map((x) => x.textContent);
      const ticket = tab.$$('.hf-palette-group')[0].querySelectorAll('button');
      await tab.click('hf-pal-email');
      const opened = tab.doc.activeElement && tab.doc.activeElement.id === tab.of(0, 'label');
      return [[groups, Array.from(ticket).map((b) => b.textContent), opened, tab.$$('.hf-field-grip').length], [['Ticket', 'Project fields', 'Basic fields'], ['Email address', 'Ticket summary', 'Ticket description', 'File upload'], true, 3]];
    },

    async 'undo after removing a field'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.click(tab.of(2, 'remove'));
      const shown = [tab.text('.hf-removed'), tab.doc.activeElement.id, !!tab.$('.hf-removed .hf-icon')];
      await tab.click('hf-undo-remove');
      return [[shown, tab.$$('.hf-field-grip').length], [['"Message" was removed.Undo', 'hf-undo-remove', true], 3]];
    },

    // ---- each ticket shows only the fields of its form (form-field.js)

    async 'each ticket shows only the fields of its form'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.pick(tab.of(2, 'target'), 'Notes');
      await tab.publish();
      await tab.click('All forms');
      await tab.newForm('Order');
      await tab.click('hf-pal-pf-92-5'); // "Order number"
      await tab.publish();
      await tab.click('All forms');
      await tab.click('hf-ticket-fields-on');
      const asked = tab.text('dialog[open]');
      await tab.click('Set up');
      const field = (name) => yt.customFields.find((x) => x.field.name === name);
      const condition = (name) => { const c = field(name).condition; return c ? c.values.map((v) => v.name).concat(c.showForNullValue ? ['(or empty)'] : []) : null; };
      const form = field('Form');
      const setUp = [!!form && form.isPublic, form && form.bundle.values.map((v) => v.name), condition('Notes'), condition('Order number'), condition('Priority'), W.store().formField.on];
      // a ticket from each form
      const send = (key, answers) => {
        const { uuid } = W.form(key).carrier;
        const page = W.openPage(uuid);
        const r = W.request(uuid, { email: 'visitor@example.org', fields: page.filter((b) => b.id && answers[b.title] !== undefined).map((b) => ({ id: b.id, value: answers[b.title] })) });
        return r.issue ? [r.issue.raw.Form && r.issue.raw.Form.name, r.issue.raw.Notes || null, r.issue.raw['Order number'] || null] : r.message;
      };
      const tickets = [send('contact', { 'Subject*': 'Hi', Message: 'my note' }), send('order', { 'Subject*': 'Hi', 'Order number': '4711' })];
      // a new title renames the value, so that the tickets follow
      await tab.click('hf-form-contact_edit');
      tab.type('hf-set-title', 'Contact us');
      await tab.save();
      await W.settle();
      const renamed = [form.bundle.values.map((v) => v.name + (v.archived ? ' (archived)' : '')), condition('Notes')];
      // the editor says nothing about the condition of its own form, and that saving adds a form that fills the field later
      const own = tab.text('.hf-fields');
      await tab.click('All forms');
      await tab.click('hf-form-order_edit');
      await tab.pick(tab.of(2, 'target'), 'Notes');
      const added = tab.text('.hf-fields');
      await tab.click('All forms');
      await tab.click('hf-leave-discard');
      const notes = [/only when|does not set/.test(own), /once you save it/.test(added), /does not set/.test(added)];
      await tab.click('hf-ticket-fields-off');
      await tab.click('Show all fields');
      const off = [condition('Notes'), condition('Order number'), W.store().formField.on, !!field('Form')];
      return [[/A new list field "Form"/.test(asked), setUp, tickets, renamed, notes, off], [
        true,
        [true, ['Contact', 'Order'], ['Contact', '(or empty)'], ['Order', '(or empty)'], null, true],
        [['Contact', 'my note', null], ['Order', null, 4711]],
        [['Contact us', 'Order'], ['Contact us', '(or empty)']],
        [false, true, false],
        [null, null, false, true]
      ]];
    },

    // ---- a person who is signed in: YouTrack hides its email box, not the text of the form above it

    async 'the link says why a signed-in person has no email box'() {
      const tab = await W.open();
      await tab.newForm('Kontakt');
      await tab.pick('hf-set-locale', 'Deutsch');
      await tab.publish();
      const page = titles('kontakt');
      // the app gives YouTrack's own address of the page, and opens that one, too
      const { uuid } = W.form('kontakt').carrier;
      const open = tab.el('hf-link-open').getAttribute('href');
      const shown = tab.el('hf-link-url').value;
      return [[page.filter((t) => /E-Mail/.test(t)), page.indexOf('Email') > 0, shown.endsWith('/form/' + uuid), open === shown],
        [['Ihre E-Mail-Adresse  \n_Wird nicht abgefragt, wenn Sie angemeldet sind._'], true, true, true]];
    },

    async 'a value that a deleted form left active is found and archived'() {
      let tab = await W.open();
      await tab.newForm('Contact');
      await tab.pick(tab.of(2, 'target'), 'Notes');
      await tab.publish();
      await tab.click('All forms');
      await tab.newForm('Order');
      await tab.publish();
      await tab.click('All forms');
      await tab.click('hf-ticket-fields-on');
      await tab.click('Set up');
      await tab.click('hf-form-contact_delete');
      await tab.click('Delete form');
      await W.settle();
      // as an older version left it: the value of the deleted form is still active
      const form = yt.customFields.find((x) => x.field.name === 'Form');
      form.bundle.values.forEach((v) => { v.archived = false; });
      tab.close();
      W.later();
      tab = await W.open();
      await W.until(() => tab.$('#hf-ticket-fields-update'));
      const told = /do not follow the forms yet/.test(tab.text('.hf-ticket-fields'));
      await tab.click('hf-ticket-fields-update');
      await W.settle();
      return [[told, form.bundle.values.map((v) => v.name + (v.archived ? ' (archived)' : '')), !!tab.$('#hf-ticket-fields-update')], [true, ['Contact (archived)', 'Order'], false]];
    },

    async 'a deleted form archives its value'() {
      const tab = await W.open();
      await tab.newForm('Contact');
      await tab.pick(tab.of(2, 'target'), 'Notes');
      await tab.publish();
      await tab.click('All forms');
      await tab.click('hf-ticket-fields-on');
      await tab.click('Set up');
      await tab.click('hf-form-contact_delete');
      await tab.click('Delete form');
      await W.settle();
      const form = yt.customFields.find((x) => x.field.name === 'Form');
      const notes = yt.customFields.find((x) => x.field.name === 'Notes');
      return [[form.bundle.values.map((v) => v.name + (v.archived ? ' (archived)' : '')), notes.condition, W.store().formField.values], [['Contact (archived)'], null, {}]];
    }
  };
})();
