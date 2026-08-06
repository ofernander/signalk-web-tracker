/**
 * Storage tests — the durable send queue and its per-destination watermarks.
 *
 * Unlike the collector tests (which avoid faking app.getSelfPath), Storage's
 * dependency is a real SQLite database, so these run against one in a throwaway
 * temp dir. That makes the watermark behaviour that multi-server tracking hinges
 * on directly verifiable: each destination must advance independently, and an
 * upgrade must carry the old single-server watermark across rather than
 * re-sending the whole buffer.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Storage = require('../plugin/lib/storage');

/** Fake app pointing Storage at a fresh temp dir. Cleaned up by the caller. */
function freshStorage() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-tracker-test-'));
  const app = {
    debug: () => {},
    error: () => {},
    getDataDirPath: () => dir
  };
  const storage = new Storage(app);
  assert.ok(storage.init(), 'storage should initialise');
  return { storage, dir };
}

function cleanup(storage, dir) {
  storage.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

function addPoints(storage, n) {
  const ids = [];
  for (let i = 0; i < n; i++) {
    ids.push(storage.addPoint({
      timestamp: 1000 + i,
      latitude: 1 + i,
      longitude: 2 + i,
      env: [{ label: 'x', value: i, unit: null }]
    }));
  }
  return ids;
}

const A = 'https://a.example.com/ingest';
const B = 'https://b.example.com/ingest';

test('an unknown destination has watermark 0', () => {
  const { storage, dir } = freshStorage();
  try {
    assert.equal(storage.getWatermark(A), 0);
  } finally {
    cleanup(storage, dir);
  }
});

test('watermarks are tracked independently per destination', () => {
  const { storage, dir } = freshStorage();
  try {
    addPoints(storage, 5); // ids 1..5

    storage.setWatermark(A, 5); // A is fully caught up
    storage.setWatermark(B, 2); // B is behind

    assert.equal(storage.getWatermark(A), 5);
    assert.equal(storage.getWatermark(B), 2);

    // Advancing one must not touch the other.
    storage.setWatermark(A, 3);
    assert.equal(storage.getWatermark(A), 3);
    assert.equal(storage.getWatermark(B), 2);
  } finally {
    cleanup(storage, dir);
  }
});

test('backlog count is per-destination', () => {
  const { storage, dir } = freshStorage();
  try {
    addPoints(storage, 3); // ids 1..3

    assert.equal(storage.getBacklogCount(A), 3); // never synced -> all pending
    assert.equal(storage.getBacklogCount(B), 3);

    storage.setWatermark(A, 3);
    assert.equal(storage.getBacklogCount(A), 0); // A caught up
    assert.equal(storage.getBacklogCount(B), 3); // B untouched

    addPoints(storage, 2); // ids 4..5
    assert.equal(storage.getBacklogCount(A), 2); // only the two new ones
    assert.equal(storage.getBacklogCount(B), 5);
  } finally {
    cleanup(storage, dir);
  }
});

test('getPointsSince returns only ids past the given watermark, oldest first', () => {
  const { storage, dir } = freshStorage();
  try {
    addPoints(storage, 4); // ids 1..4
    const rows = storage.getPointsSince(2);
    assert.deepEqual(rows.map(r => r.id), [3, 4]);
    // env round-trips through JSON.
    assert.deepEqual(rows[0].env, [{ label: 'x', value: 2, unit: null }]);
  } finally {
    cleanup(storage, dir);
  }
});

// --- Legacy single-server watermark migration ----------------------------
//
// Pre multi-server, the watermark lived in a one-row `sync_state` table. On
// upgrade it must be carried onto the destination keyed by the old endpoint, or
// the whole buffer re-sends to a server that already has it.

/** Recreate the old single-row sync_state table with a given watermark. */
function seedLegacyTable(storage, value) {
  storage.db.exec(`
    CREATE TABLE IF NOT EXISTS sync_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      last_synced_id INTEGER NOT NULL DEFAULT 0
    )
  `);
  storage.db.prepare(
    `INSERT OR REPLACE INTO sync_state (id, last_synced_id) VALUES (1, ?)`
  ).run(value);
}

test('legacy watermark is migrated onto the given endpoint', () => {
  const { storage, dir } = freshStorage();
  try {
    seedLegacyTable(storage, 42);
    assert.equal(storage.getWatermark(A), 0); // not migrated yet

    storage.migrateLegacyWatermark(A);
    assert.equal(storage.getWatermark(A), 42);
  } finally {
    cleanup(storage, dir);
  }
});

test('migration does not clobber an endpoint that already has a watermark', () => {
  const { storage, dir } = freshStorage();
  try {
    seedLegacyTable(storage, 42);
    storage.setWatermark(A, 100); // already ahead of the legacy value

    storage.migrateLegacyWatermark(A);
    assert.equal(storage.getWatermark(A), 100); // untouched
  } finally {
    cleanup(storage, dir);
  }
});

test('migration is a no-op on a fresh install with no legacy table', () => {
  const { storage, dir } = freshStorage();
  try {
    assert.doesNotThrow(() => storage.migrateLegacyWatermark(A));
    assert.equal(storage.getWatermark(A), 0);
  } finally {
    cleanup(storage, dir);
  }
});
