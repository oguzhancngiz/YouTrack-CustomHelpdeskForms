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

"""Builds the release package of Custom Helpdesk Forms.

    python build.py

1. Copies form-core.js (shared by the backend, the intake rule and the widget) to widgets/builder/.
2. Writes dist/ with only the files YouTrack needs; development files (dev/, CONTRACT.md, README.md, the code
   between @preview-start and @preview-end) are left out.
3. Zips dist/ into custom-helpdesk-forms.zip, which you upload in YouTrack: Administration > Apps > Add app >
   Upload ZIP file.
"""
import json
import os
import re
import shutil
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(ROOT, 'dist')
ZIP = os.path.join(ROOT, 'custom-helpdesk-forms.zip')

ROOT_FILES = ['manifest.json', 'entity-extensions.json', 'backend.js', 'intake.js', 'form-core.js',
              'icon.svg', 'icon-dark.svg', 'LICENSE', 'NOTICE', 'THIRD-PARTY-NOTICES.txt']
WIDGET_DIR = os.path.join('widgets', 'builder')
WIDGET_EXT = {'.html', '.js', '.css', '.svg'}
PREVIEW_RE = re.compile(r'[ \t]*// @preview-start.*?// @preview-end[^\n]*\n', re.S)
FORBIDDEN = ['127.0.0.1', 'localhost', 'fake-host', 'builder-dev']


def check_text(name, text):
    lower = text.lower()
    for word in FORBIDDEN:
        if word in lower:
            raise SystemExit(f'{name} still contains {word!r}')


def check_package():
    """Checks every file that goes into the package, whatever its type, for development-only words."""
    for folder, _, files in os.walk(DIST):
        for f in files:
            full = os.path.join(folder, f)
            name = os.path.relpath(full, DIST).replace(os.sep, '/')
            check_text(name, open(full, 'rb').read().decode('utf-8', 'replace'))


def main():
    shutil.copyfile(os.path.join(ROOT, 'form-core.js'), os.path.join(ROOT, WIDGET_DIR, 'form-core.js'))
    # the card in Project settings > Channels has the logo of the app
    shutil.copyfile(os.path.join(ROOT, 'icon.svg'), os.path.join(ROOT, WIDGET_DIR, 'icon.svg'))
    manifest = json.load(open(os.path.join(ROOT, 'manifest.json'), encoding='utf-8'))
    json.load(open(os.path.join(ROOT, 'entity-extensions.json'), encoding='utf-8'))
    if os.path.isdir(DIST):
        shutil.rmtree(DIST)
    os.makedirs(os.path.join(DIST, WIDGET_DIR))
    for name in ROOT_FILES:
        shutil.copyfile(os.path.join(ROOT, name), os.path.join(DIST, name))
    for name in sorted(os.listdir(os.path.join(ROOT, WIDGET_DIR))):
        src = os.path.join(ROOT, WIDGET_DIR, name)
        if not os.path.isfile(src) or os.path.splitext(name)[1] not in WIDGET_EXT:
            continue
        dst = os.path.join(DIST, WIDGET_DIR, name)
        if name.endswith(('.js', '.html')):
            text = open(src, encoding='utf-8').read()
            if name.endswith('.js'):
                text = PREVIEW_RE.sub('', text)
            open(dst, 'w', encoding='utf-8', newline='\n').write(text)
        else:
            shutil.copyfile(src, dst)
    for w in manifest['widgets']:
        for key in ('indexPath', 'iconPath'):
            if key in w and not os.path.isfile(os.path.join(DIST, 'widgets', w[key])):
                raise SystemExit(f'Missing {w[key]} for widget {w["key"]}')
    for key in ('icon', 'iconDark'):
        if key in manifest and not os.path.isfile(os.path.join(DIST, manifest[key])):
            raise SystemExit(f'Missing {manifest[key]}')
    check_package()
    if len(manifest['title']) > 30:
        raise SystemExit('The app title must be 30 characters or fewer')
    if os.path.exists(ZIP):
        os.remove(ZIP)
    with zipfile.ZipFile(ZIP, 'w', zipfile.ZIP_DEFLATED) as z:
        for folder, _, files in os.walk(DIST):
            for f in sorted(files):
                full = os.path.join(folder, f)
                z.write(full, os.path.relpath(full, DIST).replace(os.sep, '/'))
    print(f'Built {os.path.basename(ZIP)}: {manifest["title"]} {manifest["version"]}')


if __name__ == '__main__':
    main()
