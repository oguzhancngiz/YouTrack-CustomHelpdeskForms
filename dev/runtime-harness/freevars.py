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
"""Crude JS scanner: lists identifiers used in a function that are not declared inside it.

Usage: python freevars.py <file.js> <functionName>
"""
import re
import sys

KEYWORDS = set('''break case catch continue debugger default delete do else finally for function if in instanceof
new return switch this throw try typeof var void while with true false null undefined let const class extends super
import export yield async await of get set static arguments NaN Infinity'''.split())

GLOBALS = set('''window document Object Array String Number Boolean Math Date JSON RegExp Error TypeError isNaN isFinite
parseInt parseFloat encodeURIComponent decodeURIComponent FormData fetch Promise setTimeout clearTimeout navigator
sessionStorage localStorage console Symbol Map Set'''.split())


def tokens(src):
    i, n = 0, len(src)
    out = []
    prev_sig = ''
    while i < n:
        c = src[i]
        if c in ' \t\r\n':
            i += 1
            continue
        if src.startswith('//', i):
            j = src.find('\n', i)
            i = n if j < 0 else j
            continue
        if src.startswith('/*', i):
            j = src.find('*/', i + 2)
            i = n if j < 0 else j + 2
            continue
        if c in '\'"`':
            j = i + 1
            while j < n and src[j] != c:
                j += 2 if src[j] == '\\' else 1
            out.append(('str', src[i:j + 1], i))
            prev_sig = 'str'
            i = j + 1
            continue
        if c == '/' and (prev_sig in ('', 'punct') or prev_sig in ('return', 'typeof', 'case')):
            j = i + 1
            in_class = False
            while j < n:
                if src[j] == '\\':
                    j += 2
                    continue
                if src[j] == '[':
                    in_class = True
                elif src[j] == ']':
                    in_class = False
                elif src[j] == '/' and not in_class:
                    break
                elif src[j] == '\n':
                    raise SystemExit('unterminated regex at %d: %r' % (i, src[i:i + 40]))
                j += 1
            j += 1
            while j < n and src[j].isalpha():
                j += 1
            out.append(('re', src[i:j], i))
            prev_sig = 're'
            i = j
            continue
        m = re.match(r'[A-Za-z_$][\w$]*', src[i:])
        if m:
            word = m.group(0)
            out.append(('id', word, i))
            prev_sig = word if word in ('return', 'typeof', 'case') else 'id'
            i += len(word)
            continue
        m = re.match(r'\d+(\.\d+)?([eE][+-]?\d+)?', src[i:])
        if m:
            out.append(('num', m.group(0), i))
            prev_sig = 'num'
            i += len(m.group(0))
            continue
        out.append(('punct', c, i))
        prev_sig = 'id' if c in ')]' else 'punct'
        i += 1
    return out


def function_body(src, name):
    start = src.index('function ' + name + '(')
    depth = 0
    toks = tokens(src[start:])
    for kind, text, pos in toks:
        if kind == 'punct' and text == '{':
            depth += 1
        elif kind == 'punct' and text == '}':
            depth -= 1
            if depth == 0:
                return src[start:start + pos + 1]
    raise SystemExit('no end')


def main():
    src = open(sys.argv[1], encoding='utf-8').read()
    body = function_body(src, sys.argv[2])
    toks = tokens(body)
    declared = set()
    used = {}
    for k, (kind, text, pos) in enumerate(toks):
        if kind != 'id':
            continue
        prev = toks[k - 1] if k else ('', '', 0)
        nxt = toks[k + 1] if k + 1 < len(toks) else ('', '', 0)
        if prev[0] == 'punct' and prev[1] == '.':
            continue
        if prev[0] == 'id' and prev[1] in ('var', 'function', 'let', 'const'):
            declared.add(text)
            continue
        if nxt[0] == 'punct' and nxt[1] == ':' and prev[0] == 'punct' and prev[1] in '{,':
            continue  # object literal key
        used.setdefault(text, pos)
    # parameters: identifiers between 'function name? (' and ')'
    for m in re.finditer(r'function\s*[\w$]*\s*\(([^)]*)\)', body):
        for p in m.group(1).split(','):
            if p.strip():
                declared.add(p.strip())
    for m in re.finditer(r'catch\s*\(\s*([\w$]+)\s*\)', body):
        declared.add(m.group(1))
    free = sorted(w for w in used if w not in declared and w not in KEYWORDS)
    print('globals used:', [w for w in free if w in GLOBALS])
    print('UNKNOWN free identifiers:', [w for w in free if w not in GLOBALS])
    print('function length:', len(body))


main()
