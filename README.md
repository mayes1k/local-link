# Local-Link

Open source file sharing between devices. This is the **first web prototype**: HTML5, CSS3 and vanilla JavaScript, no framework, no build step, no dependency.

Link : https://local-link.revlo.workers.dev

> **Status:** real transfers. Files go device-to-device on your local network (WebRTC data channel, with automatic fallback to a relay through the server if the Wi-Fi blocks direct connections). The receiver accepts or declines, then saves the file. Optional **demo devices** (Settings, off by default) are simulated and always labelled "Simulated · not sent". Received files are held in memory until saved (1 GB limit for now). Not encrypted yet.

## Run (to see other devices)

Browsers cannot discover other devices alone, so a tiny zero-dependency Node server lists devices and forwards signaling. It never stores files.

```bash
node server.js          # or: npm start   (PORT=8080 node server.js to change the port)
```

It prints addresses like `http://192.168.1.20:3000`. **Open that address on every device** (phones, laptops) connected to the same Wi-Fi. Each device then appears in the others' "Available Devices". Allow the port in your computer's firewall if phones cannot connect, and avoid Wi-Fi "AP / client isolation".

Without the server (opening `index.html` directly), only windows of the same browser see each other.

## Structure

```
Local-Link/
├── index.html            markup + SVG icon sprite
├── server.js             discovery + signaling + relay fallback (Node, no dependency)
├── manifest.json         PWA manifest (no service worker yet)
├── assets/icons/         app icon
├── css/
│   ├── style.css         tokens (light/dark), base, components
│   ├── responsive.css    breakpoints: phones, tablets, laptops, 1600px+
│   └── animations.css    keyframes + prefers-reduced-motion
└── js/                   plain scripts sharing the `LocalLink` namespace
    ├── utils.js          helpers + event bus
    ├── transport.js      transfer protocol, same-browser + server/WebRTC roads, demo devices
    ├── ui.js             toasts, overlays, online/offline indicator
    ├── settings.js       persisted settings, profile name, settings panel
    ├── devices.js        Available Devices (loading / empty / grid / selection)
    ├── transfers.js      drag & drop, file queue, progress
    ├── incoming.js       incoming files: accept / decline / receive / save
    └── app.js            bootstrap
```

Scripts are classic (non-module) files so the prototype also works from `file://`. They communicate through `LocalLink.util.bus` (`settings:changed`, `devices:changed`, `device:selected`, `files:changed`, `connection:changed`).

## Next features

| Feature | Where it goes |
| --- | --- |
| QR pairing / join link | new `js/qr.js`, entry point in the Available Devices card |
| End-to-end encryption | new `js/crypto.js` (Web Crypto API) wrapped around chunks in `transport.js` |
| PWA | add `sw.js` + PNG icons (192/512) to the existing `manifest.json` |
| Several networks / rooms | `server.js`: group peers by room instead of one global list |

## Accessibility and motion

Keyboard accessible (dropzone, devices, dialogs), visible focus, ARIA progress bars, labelled icon buttons. Animations are short and are disabled by `prefers-reduced-motion` or by the in-app "Reduce animations" setting.
