const schema = require('./lib/schema');
const Storage = require('./lib/storage');
const Collector = require('./lib/collector');
const Sync = require('./lib/sync');

module.exports = function (app) {
  const plugin = {
    id: 'signalk-web-tracker',
    name: 'SignalK-Web-Tracker',
    description: 'Pushes vessel position and configurable environment data to a remote web tracker at intervals.',

    schema: schema,
    uiSchema: {},

    storage: null,
    collector: null,
    sync: null,
    options: {},

    start: function (options) {
      plugin.options = options || {};
      app.debug('Starting Web Tracker plugin');

      try {
        plugin.storage = new Storage(app);
        if (!plugin.storage.init()) {
          app.setPluginError('Failed to initialize storage');
          return;
        }

        plugin.collector = new Collector(app, plugin.options);
        plugin.sync = new Sync(app, plugin.storage, plugin.collector, plugin.options, plugin.id);
        plugin.sync.start();

        app.debug('Web Tracker started');
      } catch (error) {
        app.setPluginError(`Startup error: ${error.message}`);
        app.error('Web Tracker startup error:', error);
      }
    },

    stop: function () {
      app.debug('Stopping Web Tracker plugin');

      if (plugin.sync) {
        plugin.sync.stop();
        plugin.sync = null;
      }

      if (plugin.storage) {
        plugin.storage.close();
        plugin.storage = null;
      }

      app.setPluginStatus('Stopped');
    }
  };

  return plugin;
};
