/**
 * Distance tests — verifies haversineMeters against known reference values.
 *
 * Pure function, no fakes needed. These numbers are the point of the file: the
 * min-distance filter in sync.js decides whether a point gets recorded at all,
 * so a wrong earth radius or a degrees/radians slip would silently change what
 * ends up on the map.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { haversineMeters } = require('../plugin/lib/distance');

test('identical points are zero distance apart', () => {
  assert.equal(haversineMeters(38.44, -122.71, 38.44, -122.71), 0);
});

test('one degree of longitude at the equator is ~111.19 km', () => {
  const d = haversineMeters(0, 0, 0, 1);
  // 2*PI*6371000/360 = 111194.9 m
  assert.ok(Math.abs(d - 111195) < 1, `expected ~111195 m, got ${d}`);
});

test('one degree of latitude is ~111.19 km at any longitude', () => {
  const d = haversineMeters(0, 0, 1, 0);
  assert.ok(Math.abs(d - 111195) < 1, `expected ~111195 m, got ${d}`);
});

test('a degree of longitude shrinks with latitude (cos factor)', () => {
  // At 60 deg N, a degree of longitude is about half its equatorial width.
  const d = haversineMeters(60, 0, 60, 1);
  assert.ok(Math.abs(d - 55597) < 50, `expected ~55597 m, got ${d}`);
});

test('pole to pole is half the circumference', () => {
  const d = haversineMeters(-90, 0, 90, 0);
  // PI * 6371000 = 20015086 m
  assert.ok(Math.abs(d - 20015086) < 10, `expected ~20015086 m, got ${d}`);
});

test('distance is symmetric', () => {
  const a = haversineMeters(38.44, -122.71, 37.77, -122.42);
  const b = haversineMeters(37.77, -122.42, 38.44, -122.71);
  assert.equal(a, b);
});

test('a short hop is in a sane range', () => {
  // Santa Rosa to San Francisco, roughly 78 km great-circle.
  const d = haversineMeters(38.44, -122.71, 37.77, -122.42);
  assert.ok(d > 75000 && d < 82000, `expected ~78 km, got ${d} m`);
});

test('crossing the antimeridian is a short distance, not a long one', () => {
  // 179.9E to 179.9W is 0.2 degrees apart, not 359.8.
  const d = haversineMeters(0, 179.9, 0, -179.9);
  assert.ok(d < 25000, `expected ~22 km, got ${d} m`);
});
