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

"""Tests what happens between two windows of the builder, slow or lost answers and pages that visitors still have open,
with the real backend.js and intake.js (dev/world).

    python dev/world-test.py [part of a name]"""
import functools, http.server, json, os, sys, threading
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from browser import Page  # noqa: E402

BROWSERS = 4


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
    return 'http://127.0.0.1:%d/dev/world/world.html' % httpd.server_port


def run(url, names):
    out = []
    with Page(1000, 1000) as page:
        page.cmd('Emulation.setFocusEmulationEnabled', enabled=True)
        for i, name in enumerate(names):
            page.goto('%s?%d' % (url, i), "location.search === '?%d' && window.loaded" % i)
            got, expected = page.js('World.ready.then(Scenarios[%s]).catch((e) => [String(e.stack || e), "no error"])' % json.dumps(name))
            problems = page.js('World.problems')
            good = got == expected and not problems
            out.append((good, ('ok   ' if good else 'FAIL ') + name + ('' if good else '\n     got      %r\n     expected %r\n     %s' % (got, expected, problems))))
    return out


if __name__ == '__main__':
    address = serve()
    with Page(400, 300) as first:
        first.goto(address, 'window.loaded')
        all_names = [n for n in first.js('Object.keys(Scenarios)') if len(sys.argv) < 2 or sys.argv[1] in n]
    with ThreadPoolExecutor(BROWSERS) as pool:
        results = sum(pool.map(lambda i: run(address, all_names[i::BROWSERS]), range(BROWSERS)), [])
    print('\n'.join(line for _, line in results))
    failed = sum(not good for good, _ in results)
    print('%d FAILED' % failed if failed else 'ALL PASSED')
    sys.exit(1 if failed else 0)
