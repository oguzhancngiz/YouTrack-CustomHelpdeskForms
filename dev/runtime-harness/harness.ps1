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
param([string]$App = (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) '..\..'))
# Dev only. Usage: powershell -File dev\runtime-harness\harness.ps1   (Windows; no Node.js needed)
# Runs tests.js against form-core.js, form-runtime.js and embed.js in the IE11 engine (htmlfile COM, documentMode 11).
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
function Read-Utf8([string]$path) { [System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8) }

$doc = New-Object -ComObject htmlfile
$doc.IHTMLDocument2_write('<!DOCTYPE html><html><head><meta http-equiv="X-UA-Compatible" content="IE=edge"><title>t</title></head><body><textarea id="out"></textarea></body></html>')
$doc.Close()
$w = $doc.parentWindow

$steps = @(
  @{ name = 'polyfills'; code = (Read-Utf8 (Join-Path $here 'polyfills.js')) },
  @{ name = 'form-core'; code = (Read-Utf8 (Join-Path $App 'form-core.js')) },
  @{ name = 'form-runtime'; code = (Read-Utf8 (Join-Path $App 'widgets\builder\form-runtime.js')) },
  @{ name = 'embed'; code = ((Read-Utf8 (Join-Path $App 'widgets\builder\embed.js')) -replace '(?m)^export function', 'function') },
  @{ name = 'tests'; code = (Read-Utf8 (Join-Path $here 'tests.js')) }
)
foreach ($step in $steps) {
  try {
    $w.execScript($step.code, 'JavaScript') | Out-Null
  } catch {
    "SCRIPT ERROR in $($step.name): $_"
    exit 1
  }
}
$doc.getElementById('out').value
