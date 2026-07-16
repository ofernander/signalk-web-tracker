/**
 * Distance — great-circle distance between two positions.
 *
 * Pure function, no dependencies. Lives in its own module so the
 * minimum-distance filter in sync.js has a testable seam: the math can be
 * verified against reference points without constructing a Sync.
 *
 * Returns METERS (the unit minDistance is configured in). Note that
 * signalk-noon-log's distance.js returns nautical miles for its own reasons —
 * these are not interchangeable.
 */

/**
 * Great-circle distance between two lat/lon points, in meters.
 */
function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000; // earth radius, meters
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

module.exports = { haversineMeters };
