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

"""Writes the HTML versions of the Markdown texts in docs/marketplace (the Getting Started field takes HTML).

    python docs/pages.py            # writes getting-started.html, faq.html and privacy.html
    python docs/pages.py --check    # only says whether they are up to date
Not part of the release ZIP.
"""
import html
import os
import re
import sys

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'marketplace')
PAGES = ['getting-started', 'faq', 'privacy']


def inline(text):
    text = html.escape(text, quote=False)
    text = re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', text)
    return re.sub(r'`(.+?)`', r'<code>\1</code>', text)


def to_html(markdown):
    """The Markdown that these texts use: headings, lists, paragraphs, bold and code. The title is left out."""
    out, open_list = [], None

    def close():
        nonlocal open_list
        if open_list:
            out.append(f'</{open_list}>')
            open_list = None

    for line in markdown.split('\n'):
        number, bullet = re.match(r'(\d+)\.\s+(.*)', line), re.match(r'-\s+(.*)', line)
        if number or bullet:
            kind = 'ol' if number else 'ul'
            if open_list != kind:
                close()
                start = int(number.group(1)) if number else 1
                out.append(f'<{kind}>' if start == 1 else f'<ol start="{start}">')
                open_list = kind
            out.append(f'<li>{inline((number or bullet).group(2 if number else 1))}</li>')
            continue
        if not line.strip() or line.startswith('# '):
            close()
            continue
        close()
        if line.startswith('## '):
            out.append(f'<h3>{inline(line[3:])}</h3>')
        elif re.fullmatch(r'\*\*[^*]+\*\*', line.strip()):
            out.append(f'<h4>{inline(line.strip()[2:-2])}</h4>')  # a question of the FAQ
        else:
            out.append(f'<p>{inline(line)}</p>')
    close()
    return '\n'.join(out) + '\n'


def main():
    old = []
    for name in PAGES:
        with open(os.path.join(HERE, name + '.md'), encoding='utf-8') as f:
            page = to_html(f.read())
        path = os.path.join(HERE, name + '.html')
        if '--check' in sys.argv:
            if not os.path.exists(path) or open(path, encoding='utf-8').read() != page:
                old.append(name + '.html')
            continue
        with open(path, 'w', encoding='utf-8', newline='\n') as f:
            f.write(page)
    if '--check' in sys.argv:
        raise SystemExit('Run docs/pages.py: ' + ', '.join(old) if old else 0)
    print('Wrote ' + ', '.join(name + '.html' for name in PAGES))


if __name__ == '__main__':
    main()
