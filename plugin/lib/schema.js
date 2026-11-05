module.exports = {
  type: 'object',
  properties: {
    interval: {
      type: 'number',
      title: 'Report Interval (minutes)',
      description: 'How often to read position, buffer it, and push to the tracker.',
      default: 15,
      minimum: 1,
      maximum: 1440
    },

    positionPath: {
      type: 'string',
      title: 'Position Path',
      description: 'SignalK path to read vessel position from.',
      default: 'navigation.position'
    },

    temperatureUnit: {
      type: 'string',
      title: 'Temperature Unit',
      description: 'Temperatures are converted from SignalK Kelvin to this unit before being sent to the tracker. Speeds are always sent in knots and angles in degrees.',
      enum: ['C', 'F'],
      enumNames: ['Celsius (°C)', 'Fahrenheit (°F)'],
      default: 'C'
    },

    minDistance: {
      type: 'number',
      title: 'Minimum Distance Between Points (meters)',
      description: 'Skip recording if the vessel has moved less than this since the last recorded point. Set to 0 to record every interval regardless.',
      default: 20,
      minimum: 0,
      maximum: 10000
    },

    maxInterval: {
      type: 'number',
      title: 'Force Position Every (hours)',
      description: 'Always send a position at least this often, even if the vessel has not moved. Proves the tracker is alive during long stops. Set to 0 to disable.',
      default: 24,
      minimum: 0,
      maximum: 168
    },

    turnBoost: {
      type: 'boolean',
      title: 'Capture Extra Points in Turns',
      description: 'While moving, record additional points when course changes sharply, so tacks, gybes, and headland roundings are captured in detail instead of cut across by the fixed interval.',
      default: true
    },

    turnThreshold: {
      type: 'number',
      title: 'Turn Sensitivity (degrees)',
      description: 'How much course over ground must change to trigger an extra point. Lower captures gentler turns; higher only sharp ones.',
      default: 20,
      minimum: 1,
      maximum: 180
    },

    turnInterval: {
      type: 'number',
      title: 'Turn Check Interval (seconds)',
      description: 'How often to check course for a turn while moving. Only affects how quickly a turn is noticed — points are still only recorded when a turn actually happens.',
      default: 15,
      minimum: 1,
      maximum: 300
    },

    turnMinSpeed: {
      type: 'number',
      title: 'Turn Detection Minimum Speed (knots)',
      description: 'Below this speed, course over ground is unreliable (GPS jitter spins it wildly) and turn detection is skipped. 1 knot suits most vessels.',
      default: 1,
      minimum: 0,
      maximum: 20
    },

    servers: {
      type: 'array',
      title: 'Tracking Servers',
      description: 'Servers to push position reports to. Add as many as you like — each drains independently, so an always-on local server and an intermittent remote one never hold each other up.',
      items: {
        type: 'object',
        properties: {
          enabled: {
            type: 'boolean',
            title: 'Enabled',
            description: 'Uncheck to stop sending to this server without deleting its configuration.',
            default: true
          },
          endpoint: {
            type: 'string',
            title: 'Ingest URL',
            description: 'Full URL of the tracker ingest endpoint, e.g. https://track.example.com/api/ingest'
          },
          sharedKey: {
            type: 'string',
            title: 'Shared Signing Key',
            description: 'HMAC key shared with this tracker. Must match the SHARED_KEY on that tracker host.'
          }
        }
      },
      default: [
        { enabled: true, endpoint: '', sharedKey: '' }
      ]
    },

    batchLimit: {
      type: 'number',
      title: 'Max Points Per Push',
      description: 'Cap on points sent per cycle. Backlog drains over successive cycles.',
      default: 500,
      minimum: 1,
      maximum: 5000
    },

    envPaths: {
      type: 'array',
      title: 'Environment Data Paths',
      description: 'Additional SignalK paths to capture with each position.',
      items: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            title: 'SignalK Path'
          },
          label: {
            type: 'string',
            title: 'Display Label'
          }
        }
      },
      default: [
        { path: 'navigation.headingMagnetic', label: 'Heading' },
        { path: 'environment.wind.speedApparent', label: 'Wind Speed' },
        { path: 'environment.wind.angleApparent', label: 'Wind Direction' },
        { path: 'navigation.speedOverGround', label: 'Boat Speed' },
        { path: 'environment.outside.temperature', label: 'Air Temperature' },
        { path: 'environment.water.temperature', label: 'Sea Temperature' },
        { path: 'environment.outside.pressure', label: 'Barometric Pressure' }
      ]
    }
  }
};
