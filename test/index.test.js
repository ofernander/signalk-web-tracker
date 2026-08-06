/**
 * Plugin shape test.
 *
 * Verifies the module exports a factory returning a valid SignalK plugin
 * object. This is the cheapest, highest-value test in the suite: if this fails
 * the plugin cannot load at all, and it mirrors what the SignalK plugin
 * registry checks in its own "load" tier.
 *
 * Note this only builds the plugin object — it does NOT call start(), which
 * would open a real SQLite database and begin polling for GPS.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const createPlugin = require('../plugin/index.js');

/** Minimal fake of the SignalK app object the plugin is handed at load. */
function fakeApp() {
  return {
    debug: () => {},
    error: () => {},
    setPluginError: () => {},
    setPluginStatus: () => {},
    getSelfPath: () => null,
    getDataDirPath: () => '/tmp'
  };
}

test('module exports a factory function', () => {
  assert.equal(typeof createPlugin, 'function');
});

test('plugin constructor returns a valid SignalK plugin object', () => {
  const plugin = createPlugin(fakeApp());

  assert.equal(typeof plugin, 'object');
  assert.equal(plugin.id, 'signalk-web-tracker');
  assert.equal(typeof plugin.name, 'string');
  assert.equal(typeof plugin.description, 'string');
  assert.equal(typeof plugin.start, 'function');
  assert.equal(typeof plugin.stop, 'function');
});

test('plugin exposes a JSON configuration schema', () => {
  const plugin = createPlugin(fakeApp());

  assert.equal(typeof plugin.schema, 'object');
  assert.equal(plugin.schema.type, 'object');
  assert.equal(typeof plugin.schema.properties, 'object');
});

test('schema declares the settings the plugin actually reads', () => {
  const { properties } = createPlugin(fakeApp()).schema;

  // These are the options sync.js and collector.js read by name. If one is
  // renamed in the schema but not in the code (or vice versa), the setting
  // silently stops working — the plugin falls back to a default and nothing
  // errors.
  //
  // Note: the legacy single-server `endpoint`/`sharedKey` are deliberately NOT
  // here. The code still reads them, but only from a previously-saved config to
  // auto-migrate into `servers` — they are not user-facing form fields, so they
  // must NOT be in the schema (see the assertion below).
  for (const key of [
    'interval',
    'positionPath',
    'temperatureUnit',
    'minDistance',
    'maxInterval',
    'servers',
    'batchLimit',
    'envPaths'
  ]) {
    assert.ok(properties[key], `schema is missing "${key}"`);
  }
});

test('legacy single-server fields are not exposed as form fields', () => {
  // They live on only as saved data for one-time migration into `servers`.
  // Re-adding them to the schema brings back the confusing double UI.
  const { properties } = createPlugin(fakeApp()).schema;
  assert.equal(properties.endpoint, undefined);
  assert.equal(properties.sharedKey, undefined);
});

test('servers array declares the per-destination fields sync.js reads', () => {
  const { properties } = createPlugin(fakeApp()).schema;
  const item = properties.servers.items;

  assert.equal(properties.servers.type, 'array');
  assert.equal(item.type, 'object');
  // sync.js reads endpoint, sharedKey, and enabled off each entry. There is no
  // name/label — a destination is identified by its endpoint URL.
  for (const key of ['endpoint', 'sharedKey', 'enabled']) {
    assert.ok(item.properties[key], `servers item is missing "${key}"`);
  }
});

test('every default env path carries a display label', () => {
  const { properties } = createPlugin(fakeApp()).schema;
  const defaults = properties.envPaths.default;

  assert.ok(Array.isArray(defaults));
  assert.ok(defaults.length > 0);
  for (const entry of defaults) {
    assert.equal(typeof entry.path, 'string', 'env path must be a string');
    assert.ok(entry.path.length > 0, 'env path must not be empty');
    assert.equal(typeof entry.label, 'string', `"${entry.path}" is missing a label`);
    assert.ok(entry.label.length > 0, `"${entry.path}" has an empty label`);
  }
});

test('stop() is safe to call when the plugin was never started', () => {
  const plugin = createPlugin(fakeApp());
  // SignalK calls stop() on shutdown regardless of whether start() succeeded.
  // If start() bailed early (bad config), storage/sync are still null.
  assert.doesNotThrow(() => plugin.stop());
});
