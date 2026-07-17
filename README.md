# signalk-web-tracker
Self hosted vessel tracker plugin, designed to share real time location to the public via a companion app deployed with docker on a remote public facing host.

![Screenshot](./assets/screenshots/main.png)

## Features
- Position reports to remote tracking server
- Configurable SignalK paths, displayed on remote tracking server
- Offline position points buffered locally in a SQLite database and transmitted once internet/connection to tracking server is restored

## Tracking server
[signalk-web-tracker-server](https://github.com/ofernander/signalk-web-tracker-server)

The compantion tracking server is designed to be deployed via Docker. Access to an off vessel public facing server with terminal access and a basic understanding of terminal commands and web hosting practices is required.

## Dependencies
node >=22.5.0, Currently CerboGX is not supported

## Installation
Install via the SignalK App store

To install manually from npm:
```bash
cd ~/.signalk
npm install signalk-web-tracker
```

To build locally:
```bash
git clone https://github.com/ofernander/signalk-web-tracker.git
cd signalk-web-tracker
npm link
cd ~/.signalk
npm link signalk-web-tracker
```

Restart SignalK, enable the plugin, then set the tracker URL and signing key.