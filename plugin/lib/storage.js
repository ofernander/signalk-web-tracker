/**
 * Storage — local SQLite buffer for tracker points and the sync watermark.
 *
 * The database IS the durable send queue. Each recorded point persists here
 * immediately; the sync watermark tracks the last point id acknowledged by the
 * remote tracker. On reconnect after an outage, everything past the watermark
 * flushes in id order.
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

    // Single-row watermark table. Row id pinned to 1. Default 0 so the first
    // sync sends everything.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sync_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        last_synced_id INTEGER NOT NULL DEFAULT 0
      )
    `);
    this.db.exec(`INSERT OR IGNORE INTO sync_state (id, last_synced_id) VALUES (1, 0)`);

    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_points_timestamp ON points(timestamp)`);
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

  getWatermark() {
    const row = this.db.prepare(`SELECT last_synced_id FROM sync_state WHERE id = 1`).get();
    return row ? row.last_synced_id : 0;
  }

  setWatermark(lastSyncedId) {
    this.db.prepare(`UPDATE sync_state SET last_synced_id = ? WHERE id = 1`).run(lastSyncedId);
  }

  /**
   * Count of points not yet acknowledged by the tracker. Useful for status.
   */
  getBacklogCount() {
    const row = this.db.prepare(`
      SELECT COUNT(*) AS n FROM points WHERE id > (SELECT last_synced_id FROM sync_state WHERE id = 1)
    `).get();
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
