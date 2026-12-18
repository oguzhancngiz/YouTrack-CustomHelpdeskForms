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

"""Drives a headless Edge or Chrome with real mouse and keyboard events (Chrome DevTools protocol). No dependencies.
BROWSER: path of the browser, when it is not in one of the usual places."""
import base64, json, os, shutil, socket, struct, subprocess, tempfile, time, urllib.request

BROWSERS = [
    os.environ.get('BROWSER', ''),
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
]


class WS:
    def __init__(self, url):
        rest = url.split('://', 1)[1]
        hostport, path = rest.split('/', 1)
        host, port = hostport.split(':')
        self.s = socket.create_connection((host, int(port)), timeout=60)
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall((f'GET /{path} HTTP/1.1\r\nHost: {hostport}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                        f'Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n').encode())
        buf = b''
        while b'\r\n\r\n' not in buf:
            buf += self.s.recv(4096)
        self.buf = buf.split(b'\r\n\r\n', 1)[1]

    def send(self, text):
        data = text.encode()
        mask = os.urandom(4)
        n = len(data)
        head = b'\x81'
        if n < 126:
            head += struct.pack('!B', 0x80 | n)
        elif n < 65536:
            head += struct.pack('!BH', 0x80 | 126, n)
        else:
            head += struct.pack('!BQ', 0x80 | 127, n)
        self.s.sendall(head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def _read(self, n):
        while len(self.buf) < n:
            chunk = self.s.recv(65536)
            if not chunk:
                raise EOFError
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def recv(self):
        out = b''
        while True:
            b1, b2 = self._read(2)
            n = b2 & 127
            if n == 126:
                n = struct.unpack('!H', self._read(2))[0]
            elif n == 127:
                n = struct.unpack('!Q', self._read(8))[0]
            data = self._read(n)
            op = b1 & 15
            if op == 8:
                raise EOFError
            if op in (9, 10):
                continue
            out += data
            if b1 & 128:
                return out.decode('utf-8', 'replace')


class Page:
    def __init__(self, width=780, height=900, dark=False):
        self.prof = tempfile.mkdtemp(prefix='hf-browser-')
        browser = next(b for b in BROWSERS if b and os.path.exists(b))
        self.p = subprocess.Popen([browser, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                                   '--remote-debugging-port=0', '--remote-allow-origins=*', '--user-data-dir=' + self.prof,
                                   f'--window-size={width},{height}', '--hide-scrollbars', 'about:blank'],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        port_file = os.path.join(self.prof, 'DevToolsActivePort')
        end = time.time() + 30
        while time.time() < end and not os.path.exists(port_file):
            time.sleep(0.1)
        time.sleep(0.3)
        self.port = open(port_file).read().split('\n')[0].strip()
        for _ in range(50):
            tabs = json.load(urllib.request.urlopen(f'http://127.0.0.1:{self.port}/json'))
            tabs = [t for t in tabs if t['type'] == 'page']
            if tabs:
                break
            time.sleep(0.1)
        self.ws = WS(tabs[0]['webSocketDebuggerUrl'])
        self.n = 0
        self.log = []
        self.clicks = 0
        self.cmd('Page.enable')
        self.cmd('Runtime.enable')
        self.size(width, height)

    def size(self, width, height):
        self.w, self.h = width, height
        self.cmd('Emulation.setDeviceMetricsOverride', width=width, height=height, deviceScaleFactor=1, mobile=False)

    def cmd(self, method, **params):
        self.n += 1
        self.ws.send(json.dumps({'id': self.n, 'method': method, 'params': params}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get('id') == self.n:
                if 'error' in msg:
                    raise RuntimeError(method + ': ' + json.dumps(msg['error']))
                return msg['result']
            if msg.get('method') == 'Runtime.exceptionThrown':
                d = msg['params']['exceptionDetails']
                self.log.append('EXC ' + (d.get('exception', {}).get('description') or d.get('text', '')))
            if msg.get('method') == 'Runtime.consoleAPICalled' and msg['params']['type'] in ('error', 'warning'):
                self.log.append('CON ' + ' '.join(str(a.get('value', a.get('description', ''))) for a in msg['params']['args']))

    def js(self, expr):
        r = self.cmd('Runtime.evaluate', expression=expr, awaitPromise=True, returnByValue=True)
        if 'exceptionDetails' in r:
            raise RuntimeError(r['exceptionDetails'].get('exception', {}).get('description', str(r['exceptionDetails'])))
        return r['result'].get('value')

    def goto(self, url, ready="document.querySelector('.hf-view')"):
        self.cmd('Page.navigate', url=url)
        self.until(ready, 40)
        time.sleep(0.5)

    def until(self, expr, timeout=12):
        end = time.time() + timeout
        while time.time() < end:
            try:
                if self.js('!!(' + expr + ')'):
                    return True
            except RuntimeError:
                pass
            time.sleep(0.1)
        raise TimeoutError(expr)

    FIND = """(sel) => {
      const docs = [document, ...[...document.querySelectorAll('iframe')].map((f) => { try { return f.contentDocument; } catch (e) { return null; } }).filter(Boolean)];
      for (const d of docs) {
        let el = null;
        const top = d.querySelector('dialog[open]') || d;
        if (sel.startsWith('css:')) el = d.querySelector(sel.slice(4));
        else el = [...top.querySelectorAll('button, summary, a, label')].find((b) => b.getClientRects().length && b.textContent.trim().replace(/^\\+\\s*/, '').startsWith(sel));
        if (el) return el;
      }
      return null;
    }"""

    def box(self, sel):
        return self.js('((find) => { const el = find(' + json.dumps(sel) + '); if (!el) return null;'
                       'let r0 = el.getBoundingClientRect(); let w0 = el.ownerDocument.defaultView; let y0 = r0.top;'
                       'while (w0 !== window) { y0 += w0.frameElement.getBoundingClientRect().top; w0 = w0.parent; }'
                       'if (y0 < 64 || y0 + r0.height > innerHeight) el.scrollIntoView({ block: "center" });'
                       'let r = el.getBoundingClientRect(); let x = r.left, y = r.top; let w = el.ownerDocument.defaultView;'
                       'while (w !== window) { const f = w.frameElement.getBoundingClientRect(); x += f.left; y += f.top; w = w.parent; }'
                       'return { x, y, w: r.width, h: r.height, text: el.textContent.trim().slice(0, 80) }; })(' + self.FIND + ')')

    def click(self, sel, wait=0.9, count=True):
        end = time.time() + 8
        b = self.box(sel)
        while not b and time.time() < end:
            time.sleep(0.15)
            b = self.box(sel)
        if not b:
            raise LookupError('not found: ' + sel)
        x, y = b['x'] + min(b['w'] / 2, 40), b['y'] + b['h'] / 2
        self.cmd('Input.dispatchMouseEvent', type='mouseMoved', x=x, y=y)
        self.cmd('Input.dispatchMouseEvent', type='mousePressed', x=x, y=y, button='left', clickCount=1)
        self.cmd('Input.dispatchMouseEvent', type='mouseReleased', x=x, y=y, button='left', clickCount=1)
        if count:
            self.clicks += 1
        time.sleep(wait)
        return b

    def answer(self, wait=0.8, timeout=8):
        """Presses the first button of the open dialog."""
        d = "(document.querySelector('iframe') && document.querySelector('iframe').contentDocument || document)"
        self.until(d + ".querySelector('dialog[open] .hf-dialog-actions button')", timeout)
        time.sleep(0.4)
        self.js(d + ".querySelector('dialog[open] .hf-dialog-actions button').id = 'cdp-go'")
        return self.click('css:#cdp-go', wait)

    def hover(self, sel):
        b = self.box(sel)
        self.cmd('Input.dispatchMouseEvent', type='mouseMoved', x=b['x'] + b['w'] / 2, y=b['y'] + b['h'] / 2)
        time.sleep(0.3)

    def away(self):
        self.cmd('Input.dispatchMouseEvent', type='mouseMoved', x=2, y=2)
        time.sleep(0.2)

    def text(self, value):
        self.cmd('Input.insertText', text=value)
        time.sleep(0.3)

    KEYS = {'Tab': 9, 'Enter': 13, 'Escape': 27, 'ArrowDown': 40, 'ArrowUp': 38, ' ': 32, 'a': 65, 's': 83}

    def key(self, key, mods=0, wait=0.15):
        code = self.KEYS[key]
        extra = {'text': '\r'} if key == 'Enter' else {'text': ' '} if key == ' ' else {}
        self.cmd('Input.dispatchKeyEvent', type='keyDown', key=key, windowsVirtualKeyCode=code, modifiers=mods, code=key, **extra)
        self.cmd('Input.dispatchKeyEvent', type='keyUp', key=key, windowsVirtualKeyCode=code, modifiers=mods, code=key)
        time.sleep(wait)

    def shot(self, path, full=False):
        args = {'format': 'png'}
        if full:
            h = self.js('Math.ceil(document.documentElement.scrollHeight)')
            args.update(captureBeyondViewport=True, clip={'x': 0, 'y': 0, 'width': self.w, 'height': h, 'scale': 1})
        data = self.cmd('Page.captureScreenshot', **args)['data']
        with open(path, 'wb') as f:
            f.write(base64.b64decode(data))
        return path

    def close(self):
        try:
            self.cmd('Browser.close')
        except Exception:
            pass
        try:
            self.p.wait(8)
        except Exception:
            self.p.kill()
        # the last processes of the browser hold files for a moment longer
        for _ in range(20):
            time.sleep(0.2)
            shutil.rmtree(self.prof, ignore_errors=True)
            if not os.path.exists(self.prof):
                break

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.close()
