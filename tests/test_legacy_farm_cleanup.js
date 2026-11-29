const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const listeners = {};
const deleted = [];
const navigated = [];
let skipped = false;
let unregistered = false;
const scope = 'https://example.test/my-ios-game/';
const context = {
  URL,
  Date,
  caches: {
    keys: async () => ['student-evolution-farm-v1', 'student-evolution-farm-v4', 'other-app-cache'],
    delete: async key => { deleted.push(key); return true; }
  },
  self: {
    addEventListener: (name, callback) => { listeners[name] = callback; },
    skipWaiting: async () => { skipped = true; },
    registration: {
      scope,
      unregister: async () => { unregistered = true; return true; }
    },
    clients: {
      matchAll: async options => {
        assert.strictEqual(options.includeUncontrolled, true);
        return [
          scope,
          scope + 'index.html?keep=1#home',
          'https://example.test/another-app/',
          'https://other.test/my-ios-game/'
        ].map(url => ({ url, navigate: async target => { navigated.push(target); } }));
      }
    }
  }
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8'), context);

(async () => {
  let pending;
  listeners.install({ waitUntil: promise => { pending = promise; } });
  await pending;
  assert(skipped, 'new worker activates without waiting for old tabs to close');
  listeners.activate({ waitUntil: promise => { pending = promise; } });
  await pending;
  assert.deepStrictEqual(deleted, ['student-evolution-farm-v1', 'student-evolution-farm-v4']);
  assert(unregistered, 'retired worker unregisters');
  assert.strictEqual(navigated.length, 2, 'only this project is reloaded');
  assert(navigated.every(url => new URL(url).searchParams.has('_legacy_farm_removed')));
  assert.strictEqual(new URL(navigated[1]).searchParams.get('keep'), '1');
  assert.strictEqual(new URL(navigated[1]).hash, '#home');
  assert(!listeners.fetch, 'retired worker never serves cached farm pages');
  console.log('PASS: legacy farm caches removed; unrelated caches/tabs preserved; worker unregistered.');
})().catch(error => { console.error(error); process.exitCode = 1; });
