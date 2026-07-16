/**
 * Collector conversion tests.
 *
 * convert() is driven by SignalK's DECLARED unit metadata — never guessed from
 * the path name. These cases pin the arithmetic: a wrong constant here produces
 * a plausible-looking number on the map rather than an obvious break, which is
 * exactly the kind of bug real-world testing on the boat will not catch.
 *
 * Only convert() is tested. getValue()/getUnit() are deliberately NOT tested:
 * both depend on the exact return shape of app.getSelfPath(), which is an
 * unverified assumption. A test built on a fake would assert my assumption and
 * pass while the assumption is wrong — worse than no test, because it looks
 * like coverage. Those two are settled by reading a real server's logs.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const Collector = require('../plugin/lib/collector');

/** Minimal fake app. convert() only ever calls app.debug(). */
function fakeApp(debugLines = []) {
  return {
    debug: (msg) => debugLines.push(msg),
    error: () => {}
  };
}

function collectorWith(temperatureUnit = 'C', debugLines = []) {
  return new Collector(fakeApp(debugLines), { temperatureUnit });
}

// --- Temperature: K -> C -------------------------------------------------

test('273.15K is 0C', () => {
  const c = collectorWith('C');
  assert.deepEqual(c.convert('environment.outside.temperature', 273.15, 'K'), {
    value: 0,
    unit: '°C'
  });
});

test('293.15K is 20C', () => {
  const c = collectorWith('C');
  assert.deepEqual(c.convert('environment.outside.temperature', 293.15, 'K'), {
    value: 20,
    unit: '°C'
  });
});

// --- Temperature: K -> F -------------------------------------------------

test('273.15K is 32F', () => {
  const c = collectorWith('F');
  assert.deepEqual(c.convert('environment.outside.temperature', 273.15, 'K'), {
    value: 32,
    unit: '°F'
  });
});

test('293.15K is 68F', () => {
  const c = collectorWith('F');
  assert.deepEqual(c.convert('environment.outside.temperature', 293.15, 'K'), {
    value: 68,
    unit: '°F'
  });
});

test('373.15K is 212F (boiling)', () => {
  const c = collectorWith('F');
  assert.deepEqual(c.convert('environment.outside.temperature', 373.15, 'K'), {
    value: 212,
    unit: '°F'
  });
});

test('temperatureUnit defaults to C when unset', () => {
  const c = new Collector(fakeApp(), {}); // no temperatureUnit
  assert.deepEqual(c.convert('environment.water.temperature', 273.15, 'K'), {
    value: 0,
    unit: '°C'
  });
});

// --- Speed: m/s -> knots -------------------------------------------------

test('10 m/s is 19.4 kt', () => {
  const c = collectorWith();
  assert.deepEqual(c.convert('navigation.speedOverGround', 10, 'm/s'), {
    value: 19.4,
    unit: 'kt'
  });
});

test('0 m/s is 0 kt', () => {
  const c = collectorWith();
  assert.deepEqual(c.convert('navigation.speedOverGround', 0, 'm/s'), {
    value: 0,
    unit: 'kt'
  });
});

// --- Angle: rad -> degrees, normalized 0-360 -----------------------------

test('PI rad is 180 deg', () => {
  const c = collectorWith();
  assert.deepEqual(c.convert('environment.wind.angleApparent', Math.PI, 'rad'), {
    value: 180,
    unit: '°'
  });
});

test('-PI/2 rad normalizes to 270 deg, not -90', () => {
  const c = collectorWith();
  assert.deepEqual(c.convert('environment.wind.angleApparent', -Math.PI / 2, 'rad'), {
    value: 270,
    unit: '°'
  });
});

test('2*PI rad normalizes to 0 deg, not 360', () => {
  const c = collectorWith();
  assert.deepEqual(c.convert('navigation.headingMagnetic', 2 * Math.PI, 'rad'), {
    value: 0,
    unit: '°'
  });
});

// --- Pass-through --------------------------------------------------------

test('a unit with no conversion rule passes through untouched', () => {
  const c = collectorWith();
  assert.deepEqual(c.convert('environment.outside.pressure', 101325, 'Pa'), {
    value: 101325,
    unit: 'Pa'
  });
});

test('no unit metadata passes the value through with a null unit', () => {
  const c = collectorWith();
  assert.deepEqual(c.convert('some.unknown.path', 42, null), {
    value: 42,
    unit: null
  });
});

test('non-numeric values are returned untouched', () => {
  const c = collectorWith();
  assert.deepEqual(c.convert('some.path', 'not a number', 'K'), {
    value: 'not a number',
    unit: 'K'
  });
});

test('NaN is returned untouched rather than converted', () => {
  const c = collectorWith();
  const result = c.convert('some.path', NaN, 'K');
  assert.ok(Number.isNaN(result.value));
  assert.equal(result.unit, 'K');
});

// --- The debug line is the tell for a broken getUnit() -------------------
//
// If getUnit() ever stops resolving on a real server, everything falls through
// to pass-through and raw Kelvin shows on the map. That looks identical to
// "nothing needed converting" unless the debug line fires. These two tests pin
// that diagnostic in place.

test('missing unit metadata logs a debug line naming the path', () => {
  const lines = [];
  const c = new Collector(fakeApp(lines), { temperatureUnit: 'C' });
  c.convert('environment.outside.temperature', 300, null);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /no unit metadata/);
  assert.match(lines[0], /environment\.outside\.temperature/);
});

test('an unhandled unit logs a debug line naming the unit', () => {
  const lines = [];
  const c = new Collector(fakeApp(lines), { temperatureUnit: 'C' });
  c.convert('environment.outside.pressure', 101325, 'Pa');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /no conversion rule/);
  assert.match(lines[0], /Pa/);
});

test('a successful conversion logs nothing', () => {
  const lines = [];
  const c = new Collector(fakeApp(lines), { temperatureUnit: 'C' });
  c.convert('environment.outside.temperature', 293.15, 'K');
  assert.equal(lines.length, 0);
});
