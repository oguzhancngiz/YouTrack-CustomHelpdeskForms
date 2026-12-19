# Copyright 2026 Codeo
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

"""Tests the builder with real mouse and keyboard events on the fake YouTrack (builder-dev.html).

    python dev/ui-test.py [editor|publish|list|together] [--pictures FOLDER]

Serves the project itself on a free port. The parts run at the same time, each in its own browser."""
import functools, http.server, json, os, sys, threading, time
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from browser import Page  # noqa: E402

PICTURES = sys.argv[sys.argv.index('--pictures') + 1] if '--pictures' in sys.argv else ''


class Server(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


def serve():
    http.server.ThreadingHTTPServer.request_queue_size = 128  # several browsers connect at once
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Server, directory=os.path.dirname(HERE)))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return 'http://127.0.0.1:%d/dev/builder-dev.html' % httpd.server_port


class Part:
    """One part of the builder in its own browser. eq() collects what is wrong."""

    def __init__(self, name, url):
        self.name, self.out, self.failed = name, [], 0
        self.page = Page(1000, 1100)
        try:
            self.page.goto(url, "document.querySelector('.hf-form-card')")
        except Exception:
            self.page.close()
            raise
        self.page.js("document.getElementById('dev-toolbar').style.display = 'none'")
        self.dev('Slow answers')

    def dev(self, label):
        self.page.js("[...document.querySelectorAll('#dev-toolbar button')].find((b) => b.textContent.startsWith(%r)).click()" % label)

    def eq(self, what, got, expected):
        good = got == expected
        self.failed += not good
        self.out.append(('ok   ' if good else 'FAIL ') + self.name + ': ' + what + ('' if good else '\n     got      %r\n     expected %r' % (got, expected)))

    def type(self, css, value):
        self.page.click('css:' + css, 0.1)
        self.page.key('a', 2, 0.05)
        self.page.text(value)

    def shot(self, name):
        if PICTURES:
            os.makedirs(PICTURES, exist_ok=True)
            self.page.away()
            self.page.shot(os.path.join(PICTURES, self.name + '-' + name + '.png'), full=True)

    def text(self, css):
        return self.page.js("(document.querySelector(%r) || { innerText: '' }).innerText" % css)

    def labels(self):
        return self.page.js("[...document.querySelectorAll('.hf-field')].filter((r) => r.querySelector('.hf-field-grip')).map((r) => r.querySelector('.hf-field-title > span').textContent)")

    def opened(self):
        return self.page.js("[...document.querySelectorAll('.hf-field-open .hf-field-title > span:first-child')].map((x) => x.textContent)")

    def store(self):
        return self.page.js("window.YTApp.register().then((host) => host.fetchApp('backend/store', {})).then((r) => r.store)")


def row(n, css=''):
    return 'css:.hf-fields > li:nth-child(%d) %s' % (n, css)


def editor(t):
    p = t.page
    p.click('Edit', 0.5)
    t.eq('the rows', t.labels(), ['Your email address', 'Subject', 'Message', 'How urgent is it?', 'Products', 'Phone (optional)'])
    t.shot('rows')
    p.click(row(2, '.hf-field-edit > span'), 0.2)
    t.eq('a click on the word Edit opens the field', t.opened(), ['Subject'])
    p.click(row(2, '.hf-field-edit .hf-icon'), 0.2)
    t.eq('a click on the icon closes it', t.opened(), [])
    p.click(row(3, '.hf-field-meta'), 0.2)
    t.eq('a click beside the button opens the field', t.opened(), ['Message'])
    p.click(row(3, '.hf-field-edit'), 0.2)
    p.js("document.querySelector('.hf-fields > li:nth-child(4) .hf-field-edit').focus()")
    p.key('Enter')
    t.eq('Enter opens the field', t.opened(), ['How urgent is it?'])
    p.key(' ')
    t.eq('Space closes it', t.opened(), [])
    p.click(row(6, '.hf-btn-icon-danger'), 0.2)
    t.eq('a field is removed', t.labels()[-1], 'Products')
    p.click('Undo', 0.2)
    t.eq('and comes back', t.labels()[-1], 'Phone (optional)')
    p.click(row(3, '[aria-label="Move up"]'), 0.2)
    t.eq('the arrow moves a field', t.labels()[1:3], ['Message', 'Subject'])
    a, b = p.box(row(2, '.hf-field-grip')), p.box(row(4, '.hf-field-grip'))
    x = a['x'] + a['w'] / 2
    p.cmd('Input.dispatchMouseEvent', type='mousePressed', x=x, y=a['y'] + a['h'] / 2, button='left', clickCount=1)
    for k in range(1, 11):
        p.cmd('Input.dispatchMouseEvent', type='mouseMoved', x=x, y=a['y'] + (b['y'] + b['h'] - a['y']) * k / 10, button='left', buttons=1)
    p.cmd('Input.dispatchMouseEvent', type='mouseReleased', x=x, y=b['y'] + b['h'], button='left', clickCount=1)
    time.sleep(0.2)
    t.eq('the handle drags a field', t.labels()[1:4], ['Subject', 'How urgent is it?', 'Message'])
    p.click('css:#hf-pal-basic-date', 0.3)
    t.eq('a new field opens at the end', [t.labels()[-1], t.opened()], ['Date', ['Date']])
    p.text('Delivery date')
    t.eq('its label is ready to be typed', t.labels()[-1], 'Delivery date')
    p.click('css:#hf-save-top', 0.4)
    t.eq('a problem stops saving', t.text('#hf-summary-title') != '', True)
    p.click('Remove "Desktop app"', 0.3)
    p.click('Save changes', 0.3)
    p.until("/The link shows the new version/.test(document.querySelector('.hf-messages').innerText)")
    t.eq('saved, and the link too', t.store()['forms']['support-request']['carrier']['page']['rev'], 3)
    t.shot('saved')
    p.click('Save changes', 0.3)
    t.eq('nothing to save', t.text('.hf-messages'), 'There are no changes to save.')
    p.js("{ const i = document.getElementById('hf-set-title'); i.value = 'Support'; i.dispatchEvent(new Event('input', { bubbles: true })); }")
    p.js("Array.from(document.querySelectorAll('*')).find((x) => x.shadowRoot).shadowRoot.querySelector('#hf-1').focus()")
    p.key('s', 2)
    p.until("document.getElementById('hf-dirty').textContent === 'All changes saved'")
    t.eq('Ctrl+S saves, also from the preview', t.store()['forms']['support-request']['def']['title'], 'Support')
    p.until("/The link shows the new version/.test(document.querySelector('.hf-messages').innerText)")
    p.click('All forms', 0.4)
    p.click('New form', 0.4)
    t.eq('a new form speaks the language of the viewer', p.js("(() => { const s = document.getElementById('hf-set-locale'); return [s.value, ...[...s.options].map((o) => o.textContent)]; })()"),
         ['auto', 'YouTrack language of the viewer', 'English', 'Deutsch', 'Türkçe'])
    t.eq('the email row says nothing more then', 'direct link' in t.text('.hf-fields > li .hf-field-meta'), False)
    p.js("{ const s = document.getElementById('hf-set-locale'); s.value = 'tr'; s.dispatchEvent(new Event('change', { bubbles: true })); }")
    time.sleep(0.2)
    t.eq('a new form changes its language', t.labels(), ['E-posta adresiniz', 'Konu', 'Mesajınız'])
    p.js("{ const s = document.getElementById('hf-set-locale'); s.value = 'de'; s.dispatchEvent(new Event('change', { bubbles: true })); }")
    time.sleep(0.2)
    t.eq('and again, to German', t.labels(), ['Ihre E-Mail-Adresse', 'Betreff', 'Nachricht'])
    t.eq('the email row says what the link shows', t.text('.hf-fields > li .hf-field-meta').endswith('the direct link also says "Email address"'), True)
    t.eq('the hint of the language too', 'stands above the email box' in p.js("document.getElementById('hf-set-locale').closest('.hf-control').textContent"), True)
    p.click('All forms', 0.3)
    p.until("document.querySelector('.hf-forms') || document.querySelector('dialog[open]')")


def publish(t):
    p = t.page
    p.click('New form', 0.4)
    t.type('#hf-set-title', 'Contact us')
    p.click('Save and publish', 0.5)
    t.eq('a draft', t.text('.hf-badge'), 'Draft')
    t.shot('draft')
    p.click('css:#hf-carrier-create', 0.1)
    p.until("document.getElementById('hf-link-copy')", 20)
    time.sleep(0.5)
    form = t.store()['forms']['contact-us']
    t.eq('published with its label fields', [t.text('.hf-badge'), form['labels'], sorted(f['name'] for f in form['carrier']['page']['fields'].values())],
         ['Published', True, ['Message (HELP form label)', 'Subject (HELP form label)']])
    t.eq('no field changes twice', 'It shows only your labels.' in t.text('#hf-part-link'), True)
    t.shot('published')
    p.click('Change', 0.4)
    p.answer(0.3)
    p.until("/It shows your labels, and under them/.test(document.getElementById('hf-part-link').innerText)")
    t.eq('YouTrack\'s names are back', t.store()['forms']['contact-us']['labels'], False)
    p.click('Show only my labels', 0.3)
    p.until("/It shows only your labels/.test(document.getElementById('hf-part-link').innerText)")
    t.eq('the fields are used again', len(t.store()['forms']['contact-us']['carrier']['page']['fields']), 2)
    p.click('Show the form on your own website', 0.5)
    t.type('#hf-origin-input', 'https://www.example.com/help')
    p.click('Allow website', 0.4)
    p.answer(0.5)
    p.until("/www.example.com/.test(document.querySelector('.hf-chips') ? document.querySelector('.hf-chips').innerText : '')")
    t.eq('a website', t.store()['forms']['contact-us']['origins'], ['www.example.com'])
    t.shot('website')
    p.click('Pause form', 0.4)
    t.eq('paused', t.text('.hf-badge'), 'Paused')
    p.click('Resume form', 0.3)
    p.click('Edit form', 0.5)
    p.click(row(2, '.hf-field-edit'), 0.2)
    p.key('Tab')
    t.type('.hf-field-open input', 'What is it about?')
    t.dev('Decline the next YouTrack write')
    p.click('Save changes', 0.6)
    t.eq('declined', 'Saved, but the link still shows the earlier version. You declined a request.' in t.text('.hf-messages'), True)
    p.click('Update direct link', 0.3)
    p.until("/The link shows the new version/.test(document.querySelector('.hf-messages').innerText)")
    fields = t.store()['forms']['contact-us']['carrier']['page']['fields']
    t.eq('new words get another field', fields['subject']['name'], 'What is it about? (HELP form label)')
    before = t.store()['forms']['contact-us']['carrier']['uuid']
    p.click('css:#hf-go-share', 0.5)
    p.click('Advanced', 0.4)
    p.click('css:#hf-carrier-create', 0.4)
    p.answer(0.2)
    p.until("/The link is ready/.test(document.getElementById('hf-part-link').innerText)", 20)
    online = p.js("window.YTApp.register().then((host) => host.fetchYouTrack('admin/projects/0-4/plugins/helpDeskSettings/feedbackForms'))")
    off = {f['uuid']: bool(f['disabled']) for f in online}
    t.eq('another link turns off the one before', [off[before], off[t.store()['forms']['contact-us']['carrier']['uuid']]], [True, False])


def boxes(t):
    """Somebody opened YouTrack's own editor, which adds "Summary" and "Description" at once."""
    p = t.page
    p.until("document.querySelector('.hf-form-card .hf-badge').innerText === 'Not working'")
    p.click('Update direct link', 0.4)
    p.until("document.querySelector('.hf-form-card .hf-badge').innerText === 'Published'")
    p.click('Share', 0.6)
    p.until("document.getElementById('hf-look-change')")
    p.click('Show only my labels', 0.5)
    p.answer(0.6)
    p.until("/It shows only your labels/.test(document.body.innerText)", 20)
    t.dev('Open "Edit form"')
    p.click('All forms', 0.6)
    p.until("/also shows the boxes/.test(document.querySelector('.hf-form-card').innerText)")
    t.eq('boxes of YouTrack are named', ['"Summary" and "Description"' in t.text('.hf-form-card'), t.text('.hf-badge')], [True, 'Published'])
    p.click('Share', 0.6)
    p.until("/also shows the boxes/.test(document.body.innerText)")
    t.eq('the share page says it, too', t.text('#hf-entry-update'), 'Remove them')
    p.click('All forms', 0.6)
    p.until("/also shows the boxes/.test(document.querySelector('.hf-form-card').innerText)")
    p.click('Remove them', 0.5)
    p.until("!/also shows the boxes/.test(document.body.innerText)")
    t.eq('one click removes them', 'shows its latest version' in t.text('.hf-messages'), True)
    # with two forms, one click is enough for both
    p.click('New form', 0.5)
    p.click('Save and publish', 1)
    p.click('css:#hf-carrier-create', 0.5)
    p.until("/The link is ready/.test(document.body.innerText)", 25)
    t.dev('Open "Edit form"')
    p.click('All forms', 0.6)
    p.until("document.getElementById('hf-boxes-all')")
    t.eq('one button for all links', t.text('#hf-boxes-all'), 'Remove them from all 2 links')
    t.shot('boxes')
    p.click('css:#hf-boxes-all', 0.5)
    p.until("!/YouTrack adds (them|it) when/.test(document.body.innerText)", 15)
    t.eq('all are as designed', [t.text('.hf-messages'), p.js("document.querySelectorAll('.hf-form-card .hf-notice-warning').length")], ['The direct links of 2 forms show only your fields again.', 1])


def forms(t):
    p = t.page
    p.until("document.querySelector('.hf-form-card .hf-badge').innerText === 'Not working'")
    t.eq('the list', [t.text('.hf-form-title'), t.text('.hf-form-card .hf-btn-primary')], ['Support request', 'Update direct link'])
    t.shot('trouble')
    p.click('Update direct link', 0.4)
    p.until("document.querySelector('.hf-form-card .hf-badge').innerText === 'Published'")
    t.eq('the link is there now', '/form/' in t.text('.hf-form-url'), True)
    p.click('Fix this form', 0.6)
    t.eq('the editor shows the problem', 'Desktop app' in t.text('.hf-summary'), True)
    p.click('All forms', 0.4)
    p.click('How it works', 0.5)
    t.eq('help', 'Design' in t.text('dialog[open]'), True)
    p.key('Escape', 0, 0.3)
    # a backup that sends an answer elsewhere says so before it is imported
    p.js('''((form) => {
      const field = form.def.fields.find((f) => f.target.kind === 'field');
      field.target = { kind: 'line' };
      form.def.presets.tags.push({ key: 'sometagcode1234', name: 'newsletter' });
      const list = new DataTransfer();
      list.items.add(new File([JSON.stringify({ app: 'custom-helpdesk-forms', forms: { 'support-request': form } })], 'backup.json', { type: 'application/json' }));
      const input = document.querySelector('input[type=file]');
      input.files = list.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })(%s)''' % json.dumps(t.store()['forms']['support-request']))
    p.until("document.querySelector('dialog[open] .hf-import-changes')")
    told = t.text('dialog[open] .hf-import-changes')
    t.eq('an import says what it changes', ['until now: saved to' in told, 'Every ticket gets the tag "newsletter"' in told], [True, True])
    p.key('Escape', 0, 0.3)
    p.click('Pause', 0.3)
    t.eq('paused', t.text('.hf-badge'), 'Paused')
    p.click('Delete', 0.5)
    t.eq('it asks before deleting', 'You cannot undo this.' in t.text('dialog[open]'), True)
    p.answer(0.6)
    p.until("document.querySelector('.hf-empty')")
    t.eq('an empty list says what to do', [t.text('.hf-empty h2'), t.store()['forms']], ['Create your first form', {}])
    t.shot('empty')
    p.click('New form', 0.4)
    p.click('Save and publish', 0.2)
    p.until("document.getElementById('hf-carrier-create')")
    t.dev('Decline the next YouTrack write')
    p.click('css:#hf-carrier-create', 0.2)
    p.until("document.getElementById('hf-look-names')")
    t.dev('Setup ticket binds')
    p.click('css:#hf-look-names', 0.2)
    p.until("/Waiting for YouTrack/.test(document.getElementById('hf-part-link').innerText)")
    p.click('All forms', 0.4)
    p.answer(0.4)
    t.eq('a setup that goes on later keeps what the admin chose', t.store()['forms']['support-request']['labels'], False)
    t.dev('Setup ticket binds')
    p.click('css:.hf-form-card .hf-btn-primary', 0.4)
    p.click('css:#hf-carrier-retry', 0.2)
    p.until("document.getElementById('hf-link-copy')", 20)
    p.click('Edit form', 0.5)
    t.type('#hf-set-title', 'Contact us')
    t.dev('Decline the next YouTrack write')
    p.click('Save changes', 0.6)
    p.click('All forms', 0.4)
    p.until("document.querySelector('.hf-form-card .hf-btn-primary')")
    p.js("window.YTApp.register().then(async (host) => { const { store } = await host.fetchApp('backend/store', {}); "
         "await host.fetchApp('backend/form/delete', { method: 'POST', body: { rev: store.rev, key: 'support-request' } }); })")
    p.click('Update direct link', 0.3)
    p.until("document.querySelector('.hf-messages').innerText")
    t.eq('another admin deleted the form', [t.text('.hf-messages').strip(), t.text('.hf-empty h2')], ['This form was deleted in the meantime.', 'Create your first form'])


def together(t):
    """Two admins, and clicks while something is still running."""
    p = t.page
    other = ("(async () => { const host = await window.YTApp.register(); const { store } = await host.fetchApp('backend/store', {}); const { def } = store.forms['support-request'];"
             " def.fields[1].label = %r; await host.fetchApp('backend/form/save', { method: 'POST', body: { rev: store.rev, key: 'support-request', def } }); })()")
    p.js(other % 'Full name')
    p.click('Update direct link', 0.4)
    p.until("document.querySelector('.hf-form-card .hf-badge').innerText === 'Published'")
    t.eq('the link gets the version that another admin saved', t.store()['forms']['support-request']['carrier']['page']['rev'], 3)
    p.js(other % 'First and last name')
    p.click('Edit', 0.6)
    t.eq('the editor opens it, too', t.labels()[1], 'First and last name')
    p.js(other % 'Your full name')
    p.click('Remove "Desktop app"', 0.3)
    p.click('Save changes', 0.5)
    t.eq('a version of another admin is not replaced without a word', ['Someone else changed the forms' in t.text('.hf-messages'), t.store()['forms']['support-request']['def']['fields'][1]['label']], [True, 'Your full name'])
    p.js("window.YTApp.register().then(async (host) => { const { store } = await host.fetchApp('backend/store', {}); const def = window.FormCore.newDefinition('en'); def.title = 'Other';"
         " await host.fetchApp('backend/form/save', { method: 'POST', body: { rev: store.rev, def } }); })")
    p.click('Save changes', 0.4)
    p.until("/The link shows the new version/.test(document.querySelector('.hf-messages').innerText)", 20)
    t.eq('a change of another form is no reason to stop', t.store()['forms']['support-request']['def']['fields'][1]['label'], 'First and last name')
    p.click('css:#hf-add-field', 0.3)
    t.eq('a field from the button below the rows', [t.labels()[-1], t.opened()], ['New field', ['New field']])
    p.text('Room')
    t.dev('Slow answers')
    p.click(row(2, '.hf-field-edit'), 0.2)
    p.js("document.getElementById('hf-save-top').click(); document.querySelector('.hf-field-open input[id$=-label]').focus({ preventScroll: true })")
    p.text(' of the customer')
    p.until("/Saved/.test(document.querySelector('.hf-messages').innerText)")
    t.eq('what is typed while YouTrack saves is not lost', [t.labels()[1], t.store()['forms']['support-request']['def']['fields'][1]['label'], 'Unsaved changes' in t.text('.hf-header')],
         ['First and last name of the customer', 'First and last name', True])
    p.until("/The link shows the new version/.test(document.querySelector('.hf-messages').innerText)", 20)
    time.sleep(0.5)  # the page goes back to where it was before YouTrack's questions
    p.click('Save changes', 0.2)
    p.until("/All changes saved/.test(document.querySelector('.hf-header').innerText)")
    p.click('Share', 0.2)
    p.until("document.getElementById('hf-link-copy')")
    said = set()
    for _ in range(40):
        said.add('still shows an earlier version' in t.text('#hf-part-link'))
        form = t.store()['forms']['support-request']
        if form['carrier']['page']['rev'] == form['rev']:
            break
    time.sleep(1.5)
    said.add('still shows an earlier version' in t.text('#hf-part-link'))
    t.eq('a link that the editor is still updating is not called old', [said, form['carrier']['page']['rev']], [{False}, form['rev']])
    p.click('All forms', 0.5)
    p.click('New form', 0.6)
    p.click('Save and publish', 0.2)
    p.until("document.getElementById('hf-carrier-create')")
    p.click('css:#hf-carrier-create', 0.5)
    p.click('All forms', 0.5)
    t.eq('leaving stops the setup, so it asks', 'Leave while the link is being made?' in t.text('dialog[open]'), True)
    p.click('Stay', 0.3)
    p.until("document.getElementById('hf-link-copy')", 30)
    t.dev('Slow answers')
    p.click('Show the form on your own website', 0.4)
    t.type('#hf-origin-input', 'www.exmaple.com')
    t.dev('Decline the next YouTrack write')
    p.click('Allow website', 0.4)
    p.answer(0.6)
    t.eq('a website that was declined leaves nothing behind', [t.store()['forms']['support-request-2']['origins'], 'You declined' in t.text('#hf-part-website')], [[], True])


def main():
    parts = {'editor': editor, 'publish': publish, 'list': forms, 'boxes': boxes, 'together': together}
    chosen = [a for a in sys.argv[1:] if a in parts] or list(parts)
    url = serve()

    def run(name):
        t = None
        try:
            t = Part(name, url)
            parts[name](t)
        except Exception as e:  # what came before still counts
            t = t or type('T', (), {'out': [], 'failed': 0, 'page': None})()
            t.failed += 1
            t.out.append('FAIL ' + name + ' stopped: %s: %s' % (type(e).__name__, e))
            if t.page:
                t.shot('stopped')
        if t.page:
            t.failed += len(t.page.log)
            t.out += ['FAIL ' + name + ' console: ' + line for line in t.page.log]
            t.page.close()
        return t

    with ThreadPoolExecutor(len(chosen)) as pool:
        results = list(pool.map(run, chosen))
    failed = sum(t.failed for t in results)
    print('\n'.join(line for t in results for line in t.out))
    print('%d FAILED' % failed if failed else 'ALL PASSED (%d)' % sum(len(t.out) for t in results))
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
