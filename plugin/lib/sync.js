/**
 * Sync — the heartbeat of the plugin.
 *
 * Nothing runs until a valid GPS position is available (start() polls until it
 * appears — indefinitely; there is no timeout).
 * Once position is live, three independent timers write to the same local
 * buffer:
 *   - the movement timer: every `interval` minutes, records a point if the
 *     vessel has moved past the minimum-distance threshold, then flushes.
 *   - the heartbeat timer: every `maxInterval` hours, forces a point regardless
 *     of movement (proves the tracker is alive during long stationary stretches),
 *     then flushes.
 *   - the turn watch: every `turnInterval` seconds, records an extra point when
 *     course over ground has swung past `turnThreshold` (skipped below
 *     `turnMinSpeed`, where COG is unreliable), so maneuvers are captured in
 *     detail. Records nothing on a straight course.
 * Recording is a local write that always succeeds; only the network flush can
 * fail, and it retries because the watermark only advances on a valid ACK.
 */
const crypto = require('node:crypto');
const { haversineMeters, angularDiffDegrees } = require('./distance');

class Sync {
  constructor(app, storage, collector, options, pluginId) {
    this.app = app;
    this.storage = storage;
    this.collector = collector;
    this.options = options;
    this.pluginId = pluginId;
    this.interval = null;      // movement timer
    this.heartbeat = null;     // forced-send timer
    this.turnWatch = null;     // fast course-change timer
    this.positionWait = null;  // startup wait-for-position poll
    this.inFlight = false;     // guard against overlapping ticks
    this.lastSentAt = null;    // Date of the last flush that advanced the watermark
    this.lastCourse = null;    // COG (deg) at the last recorded point; turn reference
  }

  start() {
    if (!this.options.endpoint || !this.options.sharedKey) {
      this.app.error('[Sync] endpoint or sharedKey not configured — not starting');
      this.app.setPluginError('Tracker endpoint or signing key not configured');
      this.publishState('error');
      return;
    }

    // Everything is gated on a valid position — a tracker with no GPS has
    // nothing to do. Poll indefinitely until position appears, then start the
    // timers. No timeout: the timers cannot do anything useful without a
    // position, and the 5s poll finds a late fix 180x faster than they would.
    this.waitForPosition();
  }

  /**
   * Poll until the collector returns a valid position, then run the first tick
   * and start both timers. Polls forever until position appears — a position
   * source that comes up late (or hours later) is picked up within 5s.
   * After ~300s without a fix, raises a plugin error once so a misconfigured
   * positionPath is visible as a fault rather than looking like patience.
   * The poll continues regardless.
   */
  waitForPosition() {
    this.app.setPluginStatus('Waiting for GPS position…');
    this.publishState('waiting');
    this.app.debug('[Sync] waiting for position before starting');

    let checks = 0;
    let started = false;
    let warned = false;
    const warnAfter = 60; // 60 * 5s = 300s

    const stopPolling = () => {
      if (this.positionWait) {
        clearInterval(this.positionWait);
        this.positionWait = null;
      }
    };

    const tryStart = () => {
      checks++;
      const reading = this.collector.collect();
      if (!reading) {
        if (!warned && checks >= warnAfter) {
          warned = true;
          this.app.error(`[Sync] still no position after ${checks} checks (~${checks * 5}s) — check positionPath and GPS source`);
          this.app.setPluginError('No GPS position after 5 minutes — still waiting. Check the position path and GPS source.');
          this.publishState('error');
        }
        return; // keep polling
      }

      this.app.debug(`[Sync] position acquired on check #${checks}, starting timers`);
      started = true;
      stopPolling();
      this.beginTimers(true); // record the startup point immediately
    };

    // Check immediately; only set up the poll if the first check didn't start us.
    tryStart();
    if (!started) {
      this.positionWait = setInterval(tryStart, 5000);
    }
  }

  /**
   * Start the movement and heartbeat timers. If runNow is true, fire one tick
   * immediately (the startup point).
   */
  beginTimers(runNow) {
    const intervalMinutes = this.options.interval || 15;
    const intervalMs = intervalMinutes * 60 * 1000;
    this.app.debug(`[Sync] movement timer every ${intervalMinutes} min`);

    if (runNow) this.tick(false);
    this.interval = setInterval(() => this.tick(false), intervalMs);

    // Heartbeat: force a point every maxInterval hours. 0 disables.
    const maxHours = this.options.maxInterval ?? 24;
    if (maxHours > 0) {
      const heartbeatMs = maxHours * 60 * 60 * 1000;
      this.app.debug(`[Sync] heartbeat timer every ${maxHours} h`);
      this.heartbeat = setInterval(() => this.tick(true), heartbeatMs);
    }

    // Turn watch: a fast timer that records an extra point when course swings
    // past the threshold, so maneuvers are captured between movement ticks. It
    // only checks — records nothing on a straight course — so a motoring
    // passage behaves exactly as before.
    if (this.options.turnBoost !== false) {
      const turnSec = this.options.turnInterval || 15;
      this.app.debug(`[Sync] turn watch every ${turnSec}s (threshold ${this.options.turnThreshold ?? 20}°)`);
      this.turnWatch = setInterval(() => this.checkTurn(), turnSec * 1000);
    }
  }

  stop() {
    if (this.positionWait) {
      clearInterval(this.positionWait);
      this.positionWait = null;
    }
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    if (this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
    if (this.turnWatch) {
      clearInterval(this.turnWatch);
      this.turnWatch = null;
    }
    this.app.debug('[Sync] stopped');
  }

  /**
   * One full tick: record then flush. Safe to call directly; no-op if the
   * previous tick is still running. `force` bypasses the min-distance filter.
   */
  async tick(force = false) {
    if (this.inFlight) {
      this.app.debug('[Sync] previous tick still running, skipping');
      return;
    }
    this.inFlight = true;
    try {
      this.record(force);
      await this.flush();
      this.updateStatus();
    } catch (error) {
      this.app.debug(`[Sync] tick error (will retry): ${error.message}`);
    } finally {
      this.inFlight = false;
    }
  }

  /**
   * Turn-watch tick. Cheap and frequent: reads course, and only records a point
   * if it has swung past the threshold AND the boat is moving fast enough for
   * COG to be trustworthy. Bypasses the min-distance gate (force=true) — a
   * detected turn is worth capturing even if the boat has barely advanced.
   */
  async checkTurn() {
    if (this.inFlight) return;              // a tick is mid-flight; don't pile on
    if (this.lastCourse === null) return;   // no reference course yet

    const { cog, sog } = this.collector.collectCourse();
    if (cog === null) return;               // no COG available on this vessel

    const floor = this.options.turnMinSpeed ?? 1;
    if (sog === null || sog < floor) return; // too slow — COG is noise

    const threshold = this.options.turnThreshold ?? 20;
    const swing = angularDiffDegrees(cog, this.lastCourse);
    if (swing < threshold) return;          // not a turn

    this.app.debug(`[Sync] turn: COG ${cog.toFixed(0)}° vs ${this.lastCourse.toFixed(0)}° (${swing.toFixed(0)}° > ${threshold}°) — recording`);
    await this.tick(true); // force=true bypasses min-distance; the turn is the reason
  }

  /**
   * Read the current position/env and buffer it locally. Unless `force` is set,
   * skip if the vessel hasn't moved past the minimum-distance threshold since
   * the last recorded point.
   */
  record(force = false) {
    const reading = this.collector.collect();
    if (!reading) return; // no position — nothing to record this tick

    const minDistance = this.options.minDistance ?? 20;
    if (!force && minDistance > 0) {
      const last = this.storage.getLastPoint();
      if (last) {
        const moved = haversineMeters(
          last.latitude, last.longitude,
          reading.latitude, reading.longitude
        );
        if (moved < minDistance) {
          this.app.debug(`[Sync] moved ${moved.toFixed(0)}m (< ${minDistance}m) — skipping record`);
          return;
        }
      }
    }

    const id = this.storage.addPoint(reading);
    // Refresh the turn reference to the course at this just-recorded point, so
    // the next turn is measured from here. Read fresh: record() is also reached
    // by the movement and heartbeat timers, which take no course sample.
    const { cog } = this.collector.collectCourse();
    if (cog !== null) this.lastCourse = cog;
    this.app.debug(`[Sync] recorded point ${id}${force ? ' (forced)' : ''} at ${reading.latitude.toFixed(5)}, ${reading.longitude.toFixed(5)}`);
  }

  /**
   * Push all unsynced points to the tracker. Advances the watermark only on a
   * valid ACK. On any failure, leaves the watermark untouched so points retry.
   */
  async flush() {
    const sinceId = this.storage.getWatermark();
    const limit = this.options.batchLimit || 500;
    const points = this.storage.getPointsSince(sinceId, limit);

    if (points.length === 0) {
      this.app.debug('[Sync] nothing to flush');
      return;
    }

    const wire = points.map(p => ({
      id: p.id,
      ts: new Date(p.timestamp * 1000).toISOString(),
      lat: p.latitude,
      lon: p.longitude,
      env: p.env
    }));

    const body = JSON.stringify({ points: wire });
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = crypto
      .createHmac('sha256', this.options.sharedKey)
      .update(`${timestamp}.${body}`)
      .digest('hex');

    const res = await fetch(this.options.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Timestamp': timestamp,
        'X-Signature': signature
      },
      body
    });

    if (!res.ok) {
      this.app.error(`[Sync] tracker returned ${res.status} — watermark not advanced`);
      return;
    }

    const result = await res.json();
    const accepted = result?.accepted;
    if (typeof accepted !== 'number' || accepted < sinceId) {
      this.app.error(`[Sync] invalid ACK from tracker: ${JSON.stringify(result)} — watermark not advanced`);
      return;
    }

    this.storage.setWatermark(accepted);
    this.lastSentAt = new Date();
    this.app.debug(`[Sync] flushed ${wire.length} points, watermark ${sinceId} -> ${accepted}`);
  }

  /**
   * Local wall-clock time of the last successful send. Absolute rather than
   * relative: the status only refreshes on a tick (default every 15 min), so a
   * relative label would sit there going stale between updates.
   */
  fmtLastSent() {
    if (!this.lastSentAt) return null;
    return this.lastSentAt.toLocaleTimeString(undefined, {
      hour: '2-digit', minute: '2-digit'
    });
  }

  /**
   * Publish plugin state to SignalK so it's visible in the data browser without
   * digging through logs. Custom paths under vessels.self — not in the spec, but
   * standard practice for plugin-owned data.
   */
  publishState(state) {
    this.app.handleMessage(this.pluginId, {
      updates: [{
        values: [
          { path: 'webTracker.state', value: state },
          { path: 'webTracker.backlog', value: this.storage.getBacklogCount() },
          { path: 'webTracker.lastSent', value: this.lastSentAt ? this.lastSentAt.toISOString() : null }
        ]
      }]
    });
  }

  updateStatus() {
    const backlog = this.storage.getBacklogCount();
    const sent = this.fmtLastSent();
    if (backlog === 0) {
      // No send has happened yet this run — a restart with an empty backlog
      // reaches here before flush() ever advances the watermark.
      this.app.setPluginStatus(sent ? `Up to date · last sent ${sent}` : 'Up to date');
    } else {
      this.app.setPluginStatus(`${backlog} point(s) pending sync`);
    }
    this.publishState('running');
  }
}

module.exports = Sync;
