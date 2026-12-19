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
// Test-only shims so that hfRunForm can run in the IE11 engine (htmlfile COM, documentMode 11).
(function () {
  var queue = [];
  window.__drain = function () {
    var guard = 0;
    while (queue.length && guard++ < 100000) queue.shift()();
  };
  function P(executor) {
    var self = this;
    self.state = 0;
    self.value = undefined;
    self.handlers = [];
    function run(h) {
      queue.push(function () {
        var cb = self.state === 1 ? h.onF : h.onR;
        if (typeof cb !== 'function') {
          (self.state === 1 ? h.resolve : h.reject)(self.value);
          return;
        }
        try { h.resolve(cb(self.value)); } catch (e) { h.reject(e); }
      });
    }
    function settle(state, value) {
      if (self.state) return;
      if (state === 1 && value && typeof value.then === 'function') {
        value.then(function (v) { settle(1, v); }, function (e) { settle(2, e); });
        return;
      }
      self.state = state;
      self.value = value;
      var hs = self.handlers;
      self.handlers = [];
      for (var i = 0; i < hs.length; i++) run(hs[i]);
    }
    self._run = run;
    try { executor(function (v) { settle(1, v); }, function (e) { settle(2, e); }); } catch (e) { settle(2, e); }
  }
  P.prototype.then = function (onF, onR) {
    var self = this;
    return new P(function (resolve, reject) {
      var h = { onF: onF, onR: onR, resolve: resolve, reject: reject };
      if (self.state) self._run(h); else self.handlers.push(h);
    });
  };
  P.prototype['catch'] = function (onR) { return this.then(null, onR); };
  P.resolve = function (v) { return new P(function (r) { r(v); }); };
  P.reject = function (e) { return new P(function (a, r) { r(e); }); };
  window.Promise = P;

  window.FormData = function () { this.parts = []; };
  window.FormData.prototype.append = function (name, value, filename) { this.parts.push([name, value, filename]); };

  window.__fetchLog = [];
  window.__fetchPlan = { kind: 'status', status: 200, body: '{"idReadable":"HELP-1"}' };
  window.__fetchHold = false;
  window.fetch = function (url, opts) {
    window.__fetchLog.push({ url: url, opts: opts });
    var plan = window.__fetchPlan;
    return new P(function (resolve, reject) {
      if (plan.kind === 'typeerror') { reject(new TypeError('Failed to fetch')); return; }
      if (plan.kind === 'opaque') { resolve({ type: 'opaque', status: 0, text: function () { return P.resolve(''); } }); return; }
      resolve({ type: 'cors', status: plan.status, text: function () { return P.resolve(plan.body); } });
    });
  };

  // A clock that tests can move forward, for the minimum fill time.
  var realNow = Date.now;
  var shift = 0;
  Date.now = function () { return realNow.call(Date) + shift; };
  window.__advance = function (ms) { shift += ms; };

  var tid = 0;
  window.__timers = {};
  window.__delays = {};
  window.setTimeout = function (fn, ms) { tid++; window.__timers[tid] = fn; window.__delays[tid] = ms; return tid; };
  window.clearTimeout = function (id) { delete window.__timers[id]; };
  window.__runTimers = function () {
    var ids = Object.keys(window.__timers);
    for (var i = 0; i < ids.length; i++) {
      var fn = window.__timers[ids[i]];
      delete window.__timers[ids[i]];
      if (fn) fn();
    }
  };

  var store = {};
  window.__storage = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; },
    key: function (i) { return Object.keys(store)[i]; },
    get length() { return Object.keys(store).length; },
    dump: function () { return store; }
  };
  try {
    Object.defineProperty(window, 'sessionStorage', { value: window.__storage, configurable: true });
    window.__storageShim = window.sessionStorage === window.__storage;
  } catch (e) {
    window.__storageShim = false;
  }

  Element.prototype.attachShadow = function () {
    var r = document.createElement('div');
    r.className = '__shadow';
    this.insertBefore(r, this.firstChild);
    this.shadowRoot = r;
    return r;
  };
})();
