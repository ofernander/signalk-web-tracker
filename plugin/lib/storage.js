/**
 * Storage — local SQLite buffer for tracker points and the sync watermark.
 *
 * The database IS the durable send queue. Each recorded point persists here
 * immediately; a per-destination watermark tracks the last point id each remote
 * tracker has acknowledged. On reconnect after an outage, everything past that
 * server's watermark flushes in id order.
 *
 * Watermarks are per-destination (keyed by endpoint URL) so an always-on local
 * server and an intermittent remote one advance independently — the local one
 * draining cannot skip the remote past points it never received. The original
 * single-server watermark lived in a one-row `sync_state` table; that value is
 * migrated across on upgrade (see migrateLegacyWatermark).
 */
const { DatabaseSync: Database } = require('node:sqlite'); // built-in Node 22.5+ — no deps
const path = require('path');

class Storage {
  constructor(app) {
    this.app = app;
    const dataDir = app.getDataDirPath();
    this.dbPath = path.join(dataDir, 'web-tracker.db');
    this.db = null;
  }

  init() {
    try {
      this.db = new Database(this.dbPath);
      this.createTables();
      this.app.debug(`[Storage] database ready: ${this.dbPath}`);
      return true;
    } catch (error) {
      this.app.error(`[Storage] init error: ${error.message}`);
      return false;
    }
  }

  createTables() {
    // One row per recorded point. env holds the configured environment readings
    // as a JSON array of { label, value, unit }, kept alongside the position so
    // the whole reading travels as a unit.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS points (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        env TEXT,
        created_at INTEGER DEFAULT (strftime('%s', 'now'))
      )
    `);

    // Per-destination watermark: one row per tracking server, keyed by its
    // ingest URL. Missing row means never synced -> treated as watermark 0, so
    // a newly added server sends everything it hasn't got.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS destination_state (
        endpoint TEXT PRIMARY KEY,
        last_synced_id INTEGER NOT NULL DEFAULT 0
      )
    `);

    // Legacy single-row watermark table (pre multi-server). Kept only so
    // migrateLegacyWatermark can read the old value across an upgrade; no longer
    // written to. Not created on fresh installs.

    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_points_timestamp ON points(timestamp)`);
  }

  /**
   * One-time upgrade bridge: if the old single-server watermark exists and the
   * given endpoint has no per-destination row yet, carry the old value across so
   * an upgrade doesn't re-send the whole buffer to a server that already has it.
   * No-op on fresh installs (no legacy table) and once the row exists.
   */
  migrateLegacyWatermark(endpoint) {
    if (!endpoint) return;
    try {
      if (this.getDestinationRow(endpoint)) return; // already tracked — don't clobber

      const legacyTable = this.db.prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sync_state'`
      ).get();
      if (!legacyTable) return; // fresh install, nothing to migrate

      const row = this.db.prepare(`SELECT last_synced_id FROM sync_state WHERE id = 1`).get();
      const legacy = row ? row.last_synced_id : 0;
      this.setWatermark(endpoint, legacy);
      this.app.debug(`[Storage] migrated legacy watermark ${legacy} -> destination ${endpoint}`);
    } catch (error) {
      this.app.error(`[Storage] legacy watermark migration failed for ${endpoint}: ${error.message}`);
    }
  }

  /** Raw destination_state row for an endpoint, or undefined. */
  getDestinationRow(endpoint) {
    return this.db.prepare(
      `SELECT last_synced_id FROM destination_state WHERE endpoint = ?`
    ).get(endpoint);
  }

  /**
   * Record a point. env is an array of { label, value, unit }.
   * Returns the new row id.
   */
  addPoint({ timestamp, latitude, longitude, env }) {
    const result = this.db.prepare(`
      INSERT INTO points (timestamp, latitude, longitude, env)
      VALUES (?, ?, ?, ?)
    `).run(
      timestamp,
      latitude,
      longitude,
      env ? JSON.stringify(env) : null
    );
    return result.lastInsertRowid;
  }

  /**
   * Most recently recorded point, or null if none. Used for the
   * minimum-distance check.
   */
  getLastPoint() {
    const row = this.db.prepare(`
      SELECT id, timestamp, latitude, longitude FROM points
      ORDER BY id DESC LIMIT 1
    `).get();
    return row || null;
  }

  /**
   * Points with id greater than sinceId, oldest first, capped at limit.
   * env is parsed back into an array.
   */
  getPointsSince(sinceId, limit = 500) {
    const rows = this.db.prepare(`
      SELECT id, timestamp, latitude, longitude, env FROM points
      WHERE id > ?
      ORDER BY id ASC
      LIMIT ?
    `).all(sinceId, limit);

    return rows.map(row => ({
      id: row.id,
      timestamp: row.timestamp,
      latitude: row.latitude,
      longitude: row.longitude,
      env: row.env ? JSON.parse(row.env) : []
    }));
  }

  /** Last id acknowledged by a destination, or 0 if it has never synced. */
  getWatermark(endpoint) {
    const row = this.getDestinationRow(endpoint);
    return row ? row.last_synced_id : 0;
  }

  /** Set (upsert) a destination's watermark. */
  setWatermark(endpoint, lastSyncedId) {
    this.db.prepare(`
      INSERT INTO destination_state (endpoint, last_synced_id)
      VALUES (?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET last_synced_id = excluded.last_synced_id
    `).run(endpoint, lastSyncedId);
  }

  /**
   * Count of points a given destination has not yet acknowledged. Useful for
   * status — the worst-behind destination drives the headline backlog.
   */
  getBacklogCount(endpoint) {
    const watermark = this.getWatermark(endpoint);
    const row = this.db.prepare(
      `SELECT COUNT(*) AS n FROM points WHERE id > ?`
    ).get(watermark);
    return row ? row.n : 0;
  }

  close() {
    try {
      if (this.db) {
        this.db.close();
        this.db = null;
      }
    } catch (error) {
      this.app.error(`[Storage] close error: ${error.message}`);
    }
  }
}

module.exports = Storage;
