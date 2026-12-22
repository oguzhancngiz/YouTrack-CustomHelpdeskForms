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

"""Tests the form for websites (form-runtime.js, embed.js) in a real browser, with real keys and files.

    python dev/website-test.py

One local server plays the customer's website, another one YouTrack's online form; it only records what arrives. The parts
run at the same time, each in its own browser."""
import json, os, sys, tempfile, threading, time
from concurrent.futures import ThreadPoolExecutor
from email.parser import BytesParser
from email.policy import HTTP
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
from browser import Page  # noqa: E402

FORM = "document.querySelector('[id^=hf-form]').shadowRoot"
MAKER = ('<!DOCTYPE html><script src="/widgets/builder/form-core.js"></script><script src="/widgets/builder/form-runtime.js"></script>'
         '<script type="module">import * as E from "/widgets/builder/embed.js"; window.E = E;</script>')
FIELDS = [
    {'key': 'email', 'label': 'Email', 'input': 'email', 'required': True, 'target': {'kind': 'email'}},
    {'key': 'subject', 'label': 'Subject', 'input': 'text', 'required': True, 'target': {'kind': 'summary'}},
    {'key': 'message', 'label': 'Message', 'input': 'textarea', 'target': {'kind': 'description'}}]


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def answer(self, status, body, kind, **headers):
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        for name, value in headers.items():
            self.send_header(name.replace('_', '-'), value)
        self.end_headers()
        self.wfile.write(body)


class Part:
    """One browser with its own website and its own YouTrack. eq() collects what is wrong."""

    def __init__(self, name):
        self.name, self.out, self.failed, self.visits = name, [], 0, 0
        self.pages = {'/maker.html': MAKER, '/blank.html': '<!DOCTYPE html><p id="blank">blank</p>'}
        self.got = []
        self.reply, self.delay = (200, {'idReadable': 'HELP-1'}), 0
        part = self

        class Website(Handler):
            def do_GET(self):
                path = self.path.split('?')[0]
                file = os.path.join(ROOT, path.lstrip('/'))
                if path in part.pages:
                    self.answer(200, part.pages[path].encode('utf-8'), 'text/html; charset=utf-8', Cache_Control='no-store')
                elif os.path.isfile(file):
                    with open(file, 'rb') as f:
                        self.answer(200, f.read(), 'text/javascript; charset=utf-8')
                else:
                    self.answer(404, b'', 'text/plain')

        class YouTrack(Handler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers['Content-Length']))
                message = BytesParser(policy=HTTP).parsebytes(b'Content-Type: ' + self.headers['Content-Type'].encode() + b'\r\n\r\n' + body)
                sent = {'files': []}
                for item in message.iter_parts():
                    data = item.get_payload(decode=True)
                    if item.get_param('name', header='content-disposition') == 'feedbackForm':
                        sent.update(json.loads(data.decode('utf-8')))
                    else:
                        sent['files'].append([item.get_filename(), data.decode('utf-8')])
                part.got.append(sent)
                time.sleep(part.delay)
                status, reply = part.reply
                self.answer(status, json.dumps(reply).encode(), 'application/json', Access_Control_Allow_Origin=self.headers.get('Origin') or '*')

        self.url, self.youtrack = [self.serve(kind) for kind in (Website, YouTrack)]
        self.page = Page(900, 900)

    @staticmethod
    def serve(kind):
        server = ThreadingHTTPServer(('127.0.0.1', 0), kind)
        server.daemon_threads = True
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return 'http://127.0.0.1:%d' % server.server_port

    def eq(self, name, got, expected):
        good = got == expected
        self.failed += not good
        self.out.append(('ok   ' if good else 'FAIL ') + self.name + ': ' + name + ('' if good else '\n     got      %r\n     expected %r' % (got, expected)))

    def code(self, *fields, rev=1, captcha='', **more):
        """The code for a website, made by the app itself."""
        if not self.page.js("location.pathname === '/maker.html' && !!window.E"):
            self.page.goto(self.url + '/maker.html', 'window.E')
        definition = dict({'title': 'Support', 'locale': 'en', 'fields': FIELDS + list(fields)}, **more)
        return self.page.js('''((def, base, rev, captcha) => E.buildSnippet(E.buildConfig({ base, carrierUuid: '00000000-0000-4000-8000-00000000000a',
            formKey: 'support', rev, def: FormCore.normalizeDefinition(def).def, captchaSiteKey: captcha, cors: true })))(%s, %s, %d, %s)''' % (
            json.dumps(definition), json.dumps(self.youtrack), rev, json.dumps(captcha)))

    def visit(self, snippet, head='', after='', clear=True, path='/form.html'):
        self.pages[path] = '<!DOCTYPE html><meta charset="utf-8">' + head + '<body><h1>Website</h1>' + snippet + after + '</body>'
        self.page.cmd('Page.navigate', url=self.url + '/blank.html')
        self.page.until("document.getElementById('blank')")
        if clear:
            self.page.js('sessionStorage.clear()')
        self.visits += clear  # a visit that keeps the storage is a reload, or another page: the address stays the same
        self.page.cmd('Page.navigate', url=self.url + path + '?%d' % self.visits)
        self.page.until("location.search === '?%d' && document.querySelector('[id^=hf-form]') && %s && %s.querySelector('.hf-form')" % (self.visits, FORM, FORM))

    def js(self, code):
        """R: the shadow root of the form."""
        return self.page.js('((R) => %s)(%s)' % (code, FORM))

    def type(self, *texts):
        """Types into the inputs of the form, in order; None leaves one out."""
        for i, text in enumerate(texts):
            if text is not None:
                self.js("R.querySelector('#hf-%d').focus()" % i)
                self.page.cmd('Input.insertText', text=text)

    def keys(self, text):
        for key in text:
            self.page.cmd('Input.dispatchKeyEvent', type='keyDown', key=key, text=key)
            self.page.cmd('Input.dispatchKeyEvent', type='keyUp', key=key)

    def values(self):
        return self.js("Array.from(R.querySelectorAll('[data-hf]')).filter((c) => c.type !== 'file').map((c) => c.type === 'checkbox' ? c.checked : c.value)")

    def send(self):
        """Clicks Send and waits for the answer. Returns what the form says then."""
        self.js("R.querySelector('.hf-actions .hf-button').click()")
        return self.said()

    def said(self):
        self.page.until("((R) => R.querySelector('.hf-form').hidden || (!R.querySelector('.hf-summary').hidden && !R.querySelector('.hf-button').hasAttribute('aria-busy')))(%s)" % FORM, 8)
        return self.js("(R.querySelector('.hf-form').hidden ? R.querySelector('.hf-success-message') : R.querySelector('.hf-summary')).innerText")

    def choose(self, *paths):
        node = self.page.cmd('Runtime.evaluate', expression=FORM + ".querySelector('#hf-files')")['result']['objectId']
        self.page.cmd('DOM.setFileInputFiles', files=list(paths), objectId=node)

    def chosen(self):
        return self.js("Array.from(R.querySelector('#hf-files').files).map((f) => f.name)")


THANKS = 'Thank you. We received your request.'


def addresses(t):
    """Browsers convert the domain of an <input type=email>: the ticket would get another address without a word."""
    t.visit(t.code())
    refused = []
    for address in ('ali@gma\u0131l.com', 'ali@stra\u00dfe.de', 'al\u0131@gmail.com'):
        t.js("R.querySelector('#hf-0').value = ''")
        t.type(address, 'Hi')
        refused.append('Email: Use only the letters a-z' in t.send())
    t.eq('letters that the domain cannot have', [refused, len(t.got)], [[True] * 3, 0])
    t.js("R.querySelector('#hf-0').value = ''")
    t.type('\u200eali@example.com\u200b')
    t.eq('phones do not correct an address', t.js("R.querySelector('#hf-0').autocorrect"), False)
    t.eq('a copied address with invisible characters', [t.send(), t.got[-1]['email']], [THANKS, 'ali@example.com'])


def places(t):
    """Websites that hide, copy or watch the place of the form."""
    box = "document.querySelector('[id^=hf-form]').getBoundingClientRect().height > 300"
    t.visit(t.code(), head='<style>p:empty,div:empty,section:empty{display:none}</style>')
    t.eq('a page that hides empty boxes', t.page.js(box), True)
    t.visit(t.code(), after='''<script data-keep>
      // what Turbo does: keeps a copy of the page for Back, and runs the scripts again
      window.leave = () => { window.kept = document.body.cloneNode(true); const other = document.createElement('body'); other.innerHTML = '<p>other page</p>'; document.body.replaceWith(other); };
      window.back = () => { document.body.replaceWith(window.kept); document.querySelectorAll('script:not([data-keep])').forEach((old) => { const s = document.createElement('script'); s.textContent = old.textContent; old.replaceWith(s); }); };
    </script>''')
    t.page.js('leave(); back()')
    t.page.until(FORM)
    t.eq('a page that comes back from a copy', t.page.js(box), True)
    code = t.code()
    t.visit(code + code)
    t.eq('the same code twice', t.page.js("Array.from(document.querySelectorAll('[id^=hf-form]')).map((m) => m.shadowRoot.querySelectorAll('form').length)"), [1, 1])
    t.visit(t.code({'key': 'link', 'label': 'Link', 'input': 'url', 'target': {'kind': 'line'}}), after='''<input id="q"><script>
      window.seen = [];
      document.addEventListener('keydown', (event) => {
        seen.push(event.key);
        if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(document.activeElement.tagName)) return;
        if (event.key === '/') { document.getElementById('q').focus(); event.preventDefault(); }
      });</script>''')
    t.js("R.querySelector('#hf-3').focus()")
    t.keys('https://x.co/a')
    t.page.key('Escape')
    t.eq('keyboard shortcuts of the page', [t.values()[3], t.page.js("document.getElementById('q').value"), t.page.js('seen')], ['https://x.co/a', '', ['Escape']])


def drafts(t):
    code = t.code()
    t.delay = 1
    t.visit(code)
    t.type('a@b.co', 'Hi', 'secret')
    time.sleep(2.8)  # past the time in which the form waits before it sends (LIMITS.minFillMs)
    t.js("R.querySelector('.hf-actions .hf-button').click()")
    t.page.cmd('Input.insertText', text=' more')
    said = t.said()
    time.sleep(0.8)  # longer than the delay of the draft
    t.eq('nothing is kept after sending, also what was typed meanwhile', [said, t.page.js('Object.keys(sessionStorage)')], [THANKS, []])
    t.delay = 0
    agree = {'key': 'ok', 'label': 'I agree', 'input': 'checkbox', 'target': {'kind': 'line'}}
    size = {'key': 'size', 'label': 'Size', 'input': 'select', 'options': ['S', 'M'], 'target': {'kind': 'line'}}
    t.visit(t.code(agree, size))
    t.type('a@b.co', 'Hi', 'ten minutes of work')
    t.js("(R.querySelector('#hf-3').click(), R.querySelector('#hf-4').value = 'M', R.querySelector('#hf-4').dispatchEvent(new Event('change', { bubbles: true })))")
    t.reply = (400, {'error': 'bad_request', 'error_description': 'HF:old: This form has been updated. Reload the page and send it again.'})
    said = t.send()
    newer = t.code(agree, size, rev=3)
    t.visit(newer, clear=False)
    t.eq('the form was updated meanwhile: the text is there after the reload, a tick is not',
         [said, t.values(), [k[-2:] for k in t.page.js('Object.keys(sessionStorage)')]],
         ['This form has been updated. Reload the page and send it again.', ['a@b.co', 'Hi', 'ten minutes of work', False, 'M'], [':3']])
    t.reply = (200, {'idReadable': 'HELP-2'})
    said = t.send()
    t.visit(newer, clear=False)
    t.eq('and it does not come back after sending', [said, t.values()[:3]], [THANKS, ['', '', '']])
    # two pages of one website with the code of two versions
    older, report = t.code(rev=2), ['a@b.co', 'Report', 'what happened']
    newer = t.code(rev=3)
    t.visit(older, path='/contact.html')
    t.type(*report)
    time.sleep(0.6)  # longer than the delay of the draft
    t.visit(newer, clear=False, path='/support.html')
    other = t.values()
    t.type('a@b.co', 'Short')
    t.send()
    t.visit(older, clear=False, path='/contact.html')
    kept = t.values()
    t.send()
    t.visit(newer, clear=False, path='/support.html')
    t.eq('every page has its own draft', [other, kept, t.values()], [['', '', ''], report, ['', '', '']])
    t.visit(older, path='/contact.html')
    t.type(*report)
    time.sleep(0.6)
    t.visit(older, clear=False, path='/support.html')
    shown = t.values()
    t.visit(newer, clear=False, path='/support.html')
    t.eq('a page that showed the text keeps it when its code is updated', [shown, t.values()], [report, report])


def files(t):
    folder = tempfile.mkdtemp(prefix='hf-files-')
    path = [os.path.join(folder, name) for name in ('photo1.jpg', 'photo2.jpg', 'app.log', 'fourth.txt')]
    for i, name in enumerate(path):
        with open(name, 'w') as f:
            f.write('x' * (i + 1))
    buttons = "Array.from(R.querySelectorAll('.hf-files button')).map((b) => b.getAttribute('aria-label'))"
    t.visit(t.code(attachments={'enabled': True, 'label': 'Files', 'maxFiles': 3}), after='<p style="height:2000px">more</p>')
    t.type('a@b.co', 'Hi')
    t.choose(path[0])
    t.choose(path[1], path[2])
    t.choose(path[3])
    t.eq('files chosen one after the other stay', [t.chosen(), t.js(buttons)], [[os.path.basename(p) for p in path], ['Remove ' + os.path.basename(p) for p in path]])
    t.eq('too many', t.send(), 'Check the fields below:\nFiles: Attach 3 files or fewer.')
    x, y = t.js("((b) => (b.scrollIntoView({ block: 'center' }), [b.getBoundingClientRect().x + 20, b.getBoundingClientRect().y + 20]))(R.querySelectorAll('.hf-files button')[0])")
    for count in (1, 2):
        for kind in ('mousePressed', 'mouseReleased'):
            t.page.cmd('Input.dispatchMouseEvent', type=kind, x=x, y=y, button='left', clickCount=count)
    t.eq('a double click takes out one', t.chosen(), ['photo2.jpg', 'app.log', 'fourth.txt'])
    t.choose(path[0])
    t.js("R.querySelectorAll('.hf-files button')[2].click()")
    t.eq('one is taken out again', [t.chosen(), t.js("R.querySelector('#hf-files-error').hidden"), t.js('R.activeElement.getAttribute("aria-label")')], [['photo2.jpg', 'app.log', 'photo1.jpg'], True, 'Remove photo1.jpg'])
    with open(path[2], 'a') as f:
        f.write(' one more line')
    os.utime(path[2], (time.time() + 5, time.time() + 5))
    said = t.send()
    t.eq('a file that changed is named, nothing is sent', [said, t.chosen(), len(t.got)],
         ['Check the fields below:\nFiles: app.log was changed or moved after you chose it. Choose it again.', ['photo2.jpg', 'photo1.jpg'], 0])
    t.choose(path[2])
    t.eq('chosen again, all arrive', [t.send(), t.got[-1]['files']], [THANKS, [['photo2.jpg', 'xx'], ['photo1.jpg', 'x'], ['app.log', 'xxx one more line']]])
    t.js("R.querySelector('.hf-success .hf-button').click()")
    t.eq('the next request starts without them', [t.chosen(), t.js("R.querySelector('.hf-files').hidden")], [[], True])
    for name in path:
        os.remove(name)
    os.rmdir(folder)


# Plays Google's two scripts: api.js only adds the second one, which makes the box. `second`: 'fails', 'slow' or 'works'.
GOOGLE = """<script>
  window.loads = [];
  const add = Node.prototype.appendChild;
  Node.prototype.appendChild = function (node) {
    if (node.tagName !== 'SCRIPT' || !/recaptcha/.test(node.src)) return add.call(this, node);
    const isFirst = /google/.test(node.src);
    loads.push(isFirst ? 'first' : 'second');
    node.removeAttribute('src');
    const load = () => {
      if (isFirst) {
        window.grecaptcha = { ready() {} };
        const next = document.createElement('script');
        next.src = 'https://www.gstatic.com/recaptcha/recaptcha.js';
        document.head.appendChild(next);
      } else if (window.second === 'fails') {
        node.src = location.origin + '/recaptcha/missing.js';
        add.call(document.head, node);
      } else {
        window.grecaptcha = { render(host, o) { host.textContent = '[box]'; window.tick = () => { window.token = 'TOKEN'; o.callback(); }; return 0; },
          getResponse: () => window.token || '', reset() { window.token = ''; } };
        window.hfRecaptchaOnload();
      }
    };
    setTimeout(load, isFirst || window.second !== 'slow' ? 20 : 1500);
    return node;
  };
</script>"""


def captcha(t):
    t.page.cmd('Network.enable')
    t.page.cmd('Network.setBlockedURLs', urls=['*google*', '*gstatic*'])
    code = t.code(captcha='6Lc_test')
    t.visit(code)
    t.type('a@b.co', 'Hi')
    time.sleep(0.5)
    t.eq('Google is blocked: the form says so', [t.send()[:51], len(t.got)], ['The spam protection (Google reCAPTCHA) did not load', 0])

    box = "document.querySelector('[data-hf-captcha]').textContent === '[box]'"
    t.visit(code, head=GOOGLE.replace('window.loads', "window.second = 'fails'; window.loads", 1))
    t.type('a@b.co', 'Hi')
    time.sleep(0.5)
    blocked = t.send()[:51]
    t.page.js("second = 'works'")
    t.js("R.querySelector('.hf-actions .hf-button').click()")
    t.page.until(box)
    t.eq('only the second script failed: the next try loads both', [blocked, t.page.js('loads')], ['The spam protection (Google reCAPTCHA) did not load', ['first', 'second'] * 2])
    t.eq('the message goes when the box is there', [t.js("R.querySelector('.hf-summary').hidden"), t.js("R.querySelector('#hf-captcha-error').hidden")], [True, True])
    t.eq('now it asks for the tick', t.send(), 'Confirm that you are not a robot, then send again.')
    t.page.js('tick()')
    thanks, refused = t.reply, (403, {'error': 'invalid_captcha', 'error_description': 'reCAPTCHA challenge failed. Please try again.'})
    t.reply = refused
    ready = "R.querySelector('.hf-actions .hf-button').getAttribute('aria-disabled')"
    t.eq('the tick was too old: it asks for a new one, also next to the box, and the button waits for it',
         [t.send(), t.js("R.querySelector('#hf-captcha-error').textContent"), t.js(ready)], ['Confirm that you are not a robot, then send again.'] * 2 + ['true'])
    t.page.js('tick()')
    t.eq('a new tick is refused, too: it does not ask for ever', [t.js(ready), t.send()], [None, 'Something went wrong on our side. Try again in a few minutes.'])
    t.reply = thanks
    t.page.js('tick()')
    t.eq('and sends', [t.send(), t.got[-1]['captchaToken']], [THANKS, 'TOKEN'])
    t.visit(t.code())
    t.type('a@b.co', 'Hi')
    t.reply = refused
    t.eq('code from before CAPTCHA was turned on has no box to ask for', t.send(), 'This form is not available right now. Try again later.')
    t.reply = thanks

    t.visit(code, head=GOOGLE.replace('window.loads', "window.second = 'slow'; window.loads", 1))
    t.type('a@b.co')
    t.js("R.querySelector('#hf-1').value = 'Hi'")
    first = t.send()[:20]
    t.js("R.querySelector('#hf-1').value = ''")
    fields = t.send()
    t.page.until(box)
    t.eq('a slow script: it is not loaded twice, and a list of errors stays', [first, fields, t.js("R.querySelector('.hf-summary').hidden"), t.page.js('loads')],
         ['The spam protection ', 'Check the fields below:\nSubject: Fill in this field.', False, ['first', 'second']])


def run(part):
    t = Part(part.__name__)
    try:
        part(t)
        t.eq('no errors in the page', t.page.log, [])
    except Exception as e:  # noqa: BLE001
        t.eq('went through', repr(e), '')
    finally:
        t.page.close()
    return t


if __name__ == '__main__':
    parts = [addresses, places, drafts, files, captcha]
    with ThreadPoolExecutor(len(parts)) as pool:
        done = list(pool.map(run, parts))
    print('\n'.join(line for t in done for line in t.out))
    failed = sum(t.failed for t in done)
    print('%d FAILED' % failed if failed else 'ALL PASSED')
    sys.exit(1 if failed else 0)
