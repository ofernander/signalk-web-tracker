# signalk-web-tracker
Self hosted vessel tracker, designed to share real time location to the public via a [self hosted server](https://github.com/ofernander/signalk-web-tracker-server).

Records position at intervals and sends to a remotely hosted tracking server. The tracker
serves a map of the voyage for anyone you share the link with. 

![The tracker map showing a vessel's route and last known position](./assets/screenshots/main.png)

## Features
- Position reports to remote server
- Configurable SignalK paths, logged on remote server
- Offline position points buffered locally in SQLite and transmitted once internet/connection to server is restored

## Dependencies
None. Uses built-in node:sqlite, node:crypto and fetch.

## Installation
Install via the SignalK Appstore.

To install manually from npm:
```bash
cd ~/.signalk
npm install signalk-web-tracker
```

To run a local checkout for development:
```bash
git clone https://github.com/ofernander/signalk-web-tracker.git
cd signalk-web-tracker
npm link
cd ~/.signalk
npm link signalk-web-tracker
```

Restart SignalK, enable the plugin, then set the tracker URL and signing key.

## Requirements
Node 22.5 or newer — the plugin uses the built-in `node:sqlite` module.

## Tracker server
The server half is designed to be deployed via Docker. 
[signalk-web-tracker-server](https://github.com/ofernander/signalk-web-tracker-server)

