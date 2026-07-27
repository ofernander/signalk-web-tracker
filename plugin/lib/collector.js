/**
 * Collector — reads the current position and configured environment paths
 * from SignalK on demand (pull model), converting SI values to display units.
 *
 * SignalK publishes everything in SI base units: temperature in Kelvin, speed
 * in m/s, angles in radians. We convert here, on the boat, so the tracker
 * server stays dumb and simply renders whatever value + unit arrives.
 *
 * Conversion is driven by the unit declared in SignalK's metadata for each
 * path. If no metadata is available, the value passes through untouched (we
 * never guess based on the path name) — a debug line is logged so the absence
 * of conversion is visible rather than silent.
 */

const MS_TO_KNOTS = 1.94384;
const RAD_TO_DEG = 180 / Math.PI;

class Collector {
  constructor(app, options) {
    this.app = app;
    this.options = options;
  }

  /**
   * Read the current self value at a SignalK path. Returns the raw value or
   * null if unavailable.
   */
  getValue(path) {
    try {
      const value = this.app.getSelfPath(path);
      // getSelfPath may return the value directly or wrapped as { value: ... }
      if (value && typeof value === 'object' && 'value' in value) {
        return value.value;
      }
      return value ?? null;
    } catch (error) {
      this.app.debug(`[Collector] error reading ${path}: ${error.message}`);
      return null;
    }
  }

  /**
   * Read the SignalK metadata units for a path, if published. Returns null if
   * unknown.
   */
  getUnit(path) {
    try {
      const meta = this.app.getSelfPath(`${path}.meta`);
      if (meta && typeof meta === 'object') {
        return meta.units ?? (meta.value && meta.value.units) ?? null;
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Convert an SI value to its display unit, based on the SignalK unit string.
   *   K    -> °C or °F   (per the temperatureUnit setting)
   *   m/s  -> kt         (always)
   *   rad  -> °          (always)
   *   anything else, or no unit -> unchanged
   *
   * @returns {{ value: number, unit: string|null }}
   */
  convert(path, value, unit) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return { value, unit };
    }

    if (!unit) {
      this.app.debug(`[Collector] ${path}: no unit metadata — passing value through unconverted`);
      return { value, unit: null };
    }

    switch (unit) {
      case 'K': {
        const wantF = (this.options.temperatureUnit || 'C') === 'F';
        const celsius = value - 273.15;
        return wantF
          ? { value: round(celsius * 9 / 5 + 32, 1), unit: '°F' }
          : { value: round(celsius, 1), unit: '°C' };
      }

      case 'm/s':
        return { value: round(value * MS_TO_KNOTS, 1), unit: 'kt' };

      case 'rad':
        // Normalize to 0–360 so angles read like a compass rather than ±180.
        return { value: round(normalizeDegrees(value * RAD_TO_DEG), 0), unit: '°' };

      default:
        this.app.debug(`[Collector] ${path}: unit "${unit}" has no conversion rule — passing through`);
        return { value, unit };
    }
  }

  /**
   * Collect a full reading: position plus all configured env paths.
   * Returns { timestamp, latitude, longitude, env } or null if no position.
   */
  collect() {
    const positionPath = this.options.positionPath || 'navigation.position';
    const position = this.getValue(positionPath);

    if (
      !position ||
      typeof position.latitude !== 'number' ||
      typeof position.longitude !== 'number'
    ) {
      this.app.debug('[Collector] no valid position available');
      return null;
    }

    const env = [];
    const envPaths = this.options.envPaths || [];
    for (const entry of envPaths) {
      if (!entry || !entry.path) continue;
      const raw = this.getValue(entry.path);
      if (raw === null || raw === undefined) continue;

      const rawUnit = this.getUnit(entry.path);
      const { value, unit } = this.convert(entry.path, raw, rawUnit);

      env.push({
        label: entry.label || entry.path,
        value,
        unit
      });
    }

    return {
      timestamp: Math.floor(Date.now() / 1000),
      latitude: position.latitude,
      longitude: position.longitude,
      env
    };
  }

  /**
   * Read course over ground (deg true) and speed over ground (kt) for the turn
   * detector. Separate from collect(): these are fixed navigation paths used
   * for sampling decisions, not part of the configurable env payload. Returns
   * { cog, sog } with either field null if unavailable.
   */
  collectCourse() {
    const cogRad = this.getValue('navigation.courseOverGroundTrue');
    const sogMs = this.getValue('navigation.speedOverGround');
    const cog = (typeof cogRad === 'number' && Number.isFinite(cogRad))
      ? normalizeDegrees(cogRad * RAD_TO_DEG)
      : null;
    const sog = (typeof sogMs === 'number' && Number.isFinite(sogMs))
      ? sogMs * MS_TO_KNOTS
      : null;
    return { cog, sog };
  }
}

/** Round to a given number of decimal places. */
function round(n, places) {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

/** Wrap an angle in degrees into the 0–360 range. */
function normalizeDegrees(deg) {
  return ((deg % 360) + 360) % 360;
}

module.exports = Collector;
