# Lunel + Codex Pocket: deployment and operations

This guide covers the Pocket integration in this Lunel fork on Linux, macOS,
and Windows. Lunel is the client; Codex Pocket runs on the development computer
and talks to the existing Codex shared daemon. Pocket does not sign in to Codex,
copy OAuth credentials, or start a second daemon.

## Prerequisites

- Node.js 22.13 or newer and npm. The Pocket service pins the Node executable
  used to install it, so keep that runtime installed.
- Git, ripgrep (`rg`), and an existing Codex installation with the shared daemon
  socket at `$HOME/.codex/app-server-control/app-server-control.sock`.
- A paired Lunel Android build for native terminal, files, and Git access. The
  web interface remains available through a browser.
- For an installed Pocket service: a Pocket checkout and an exact private HTTPS
  origin. Linux persistent installation uses systemd user services.

On Android, HTTP is limited to private addresses. Use HTTPS for a public host.
Do not expose the Pocket backend directly; it authenticates devices and keeps
its state and attachments in private directories.

## Layout

This fork has the mobile app in `app/`, the TypeScript CLI in `cli/`, and uses
Pocket from the separate checkout at `/home/pingfanh/project/codex-pocket` on
this machine. Pocket is the backend; it is not vendored into Lunel.

## Linux: Pocket service

The installer creates a systemd user service, snapshots a tested release, and
switches the `current` symlink only after checks and health pass. Supply the
exact origin and daemon socket once during installation.

```bash
cd ~/project/codex-pocket
npm ci
npx playwright install chromium   # or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
PUBLIC_ORIGIN="https://HOST.YOUR_TAILNET.ts.net:9443" \
CODEX_DAEMON_SOCKET="$HOME/.codex/app-server-control/app-server-control.sock" \
POCKET_MOBILE_ORIGINS="http://192.168.1.10:9444,http://100.64.0.10:9444" \
npm run pocket:install
```

The first mobile origin is used by `pocket-pair`. To update after changing the
checkout, run from the same source directory:

```bash
cd ~/project/codex-pocket
npm run pocket:update
systemctl --user status codex-pocket
journalctl --user -u codex-pocket -n 50 --no-pager
curl -fsS http://127.0.0.1:4317/healthz
```

`pocket-update` installs dependencies, runs checks, tests, browser tests, and a
build in a candidate release. It leaves the running release alone if those
steps fail. A failed restart restores the previous release. Use
`pocket-rollback` or `npm run pocket:rollback` to switch back explicitly.

Enable the user service after logout only if needed:

```bash
loginctl enable-linger "$USER"
```

The installer does not modify your terminal shell configuration, Tailscale,
the Codex daemon, or unrelated services.

## macOS: foreground or launchd

The Pocket source runs on macOS with Node 22.13+. The provided installer is
systemd-specific, so start Pocket in the foreground for a first local run:

```bash
cd ~/project/codex-pocket
npm ci
npm run build
PUBLIC_ORIGIN="http://127.0.0.1:4317" \
CODEX_DAEMON_SOCKET="$HOME/.codex/app-server-control/app-server-control.sock" \
PORT=4317 npm start
```

A loopback HTTP origin must be numeric (`http://127.0.0.1:4317`), as shown.
For a private HTTPS origin, configure a local TLS reverse proxy or Tailscale
Serve first, then use its exact origin. Pair from another terminal with the
same state directory and origin configuration:

```bash
POCKET_STATE_DIR="$(pwd)/.local/access" npm run pair
```

To keep it running with launchd, save a user agent at
`~/Library/LaunchAgents/io.lunel.codex-pocket.plist`. Use the absolute `node`,
Pocket entry point, working directory, and environment from your installation:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>io.lunel.codex-pocket</string>
  <key>ProgramArguments</key><array>
    <string>/opt/homebrew/bin/node</string>
    <string>/Users/YOU/project/codex-pocket/dist/src/server/main.js</string>
  </array>
  <key>WorkingDirectory</key><string>/Users/YOU/project/codex-pocket</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>EnvironmentVariables</key><dict>
    <key>PUBLIC_ORIGIN</key><string>https://HOST.YOUR_TAILNET.ts.net:9443</string>
    <key>CODEX_DAEMON_SOCKET</key><string>/Users/YOU/.codex/app-server-control/app-server-control.sock</string>
    <key>PORT</key><string>4317</string>
    <key>POCKET_STATE_DIR</key><string>/Users/YOU/project/codex-pocket/.local/access</string>
  </dict>
</dict></plist>
```

Load it with `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/io.lunel.codex-pocket.plist`
and inspect logs with `log stream --predicate 'process == "node"'`.

## Windows: use WSL2 for Pocket

Pocket expects a Unix domain socket and its persistent service flow uses
systemd. Windows users should run Pocket inside WSL2 and run Codex there as
well. Install Node 22.13+ in the WSL distribution, configure the Codex shared
daemon in that same distribution, and use a Linux filesystem path for the
checkout (for example `~/project/codex-pocket`, not a mixed `/mnt/c` checkout).
Follow the Linux sequence above inside WSL2:

```powershell
wsl --install -d Ubuntu
wsl
```

```bash
# Inside WSL2's Ubuntu shell
cd ~/project/codex-pocket
npm ci
npx playwright install chromium
PUBLIC_ORIGIN="https://HOST.YOUR_TAILNET.ts.net:9443" \
CODEX_DAEMON_SOCKET="$HOME/.codex/app-server-control/app-server-control.sock" \
npm run pocket:install
systemctl --user status codex-pocket
```

In WSL2, enable systemd in `/etc/wsl.conf` if your distribution does not start
it by default:

```ini
[boot]
systemd=true
```

Run `wsl --shutdown` from PowerShell once after changing that file. A native
Windows Pocket process is not supported here because it needs the Codex Unix
socket. The Android client can reach the WSL2 service through the computer's
LAN/Tailscale address, subject to the firewall and proxy configuration below.

## LAN access

Pocket binds to loopback (`127.0.0.1:4317`). For Android cleartext HTTP, put a
reverse proxy on a private LAN address and forward only `/api/mobile/*`:

```nginx
server {
    listen 9444;
    server_name _;
    location /api/mobile/ {
        proxy_pass http://127.0.0.1:4317;
        proxy_http_version 1.1;
        proxy_set_header Host $proxy_host;
        proxy_set_header Connection "";
        proxy_buffering off;
    }
}
```

Bind the proxy to the LAN interface rather than all interfaces if the machine
has other network exposure. If you use Caddy instead, keep the same path-only
rule and disable buffering for streaming responses. Open TCP `9444` in the host
firewall only for the trusted LAN or Tailscale subnet, and use the resulting
address in `POCKET_MOBILE_ORIGINS`. Android accepts HTTP only for RFC1918
private IPv4 addresses or a `100.64.0.0/10` Tailscale address. Do not put the
browser frontend on that cleartext route; the browser should use its HTTPS
Pocket origin.

After changing origins, restart the service and regenerate a code:

```bash
systemctl --user restart codex-pocket
pocket-pair --address http://192.168.1.10:9444
```

## Tailscale Serve

Inspect existing Serve routes before changing them. Never run
`tailscale serve reset` to remove Pocket: it can remove unrelated routes.
Add the dedicated HTTPS route for Pocket:

```bash
tailscale serve --bg --https=9443 http://127.0.0.1:4317
tailscale serve status
```

Set Pocket's configured `PUBLIC_ORIGIN` to
`https://YOUR_HOST.YOUR_TAILNET.ts.net:9443` and restart Pocket. The Serve
command adds one route; it does not start Pocket. For Android over HTTP on
Tailscale, use a separate path proxy bound to the Tailscale address and
include its exact origin in `POCKET_MOBILE_ORIGINS`. Tailscale Funnel is not
required and should not be used for this private service.

## Pair Android

With the service healthy, issue a one-time code:

```bash
pocket-pair --address http://192.168.1.10:9444
# installed alias also supports: pocketpair --address ...
```

It prints a code valid for ten minutes and, in an interactive terminal, a QR
code. Enter the code manually in Lunel Connect or scan the QR. The QR encodes

```text
lunel://pocket-connect?address=...&code=...
```

The app saves the device token in Android secure storage. Codex Pocket can
also display a QR/code from its paired browser Settings page. Use
`pocket-pair --revoke` to revoke existing pairings and issue a new code. Treat
the code, QR, and token as secrets.

## Connections and sessions

Open **Settings → App → Connections** to add, switch, or remove Pocket hosts.
Each saved host has its own pairing token. In the sidebar, **Connections and
sessions** lets you show all hosts or filter the recent sessions by one host;
the app keeps the selected host's session and draft state separate. Expired or
revoked pairing shows a reconnect prompt. Removing a connection revokes the
saved token when possible and switches back to another saved host, or to the
disconnected state if none remain.

The title strip switches conversation tools: chat, browser, editor, terminal,
files, and Git. Running sessions show in progress, completed, or error status.
Notifications cover permission requests, completion, failures, retries, and
network errors; sound and vibration follow the app's notification settings.

## Build Lunel on Linux

```bash
cd app
npm ci --legacy-peer-deps
npm run lint -- --quiet
npx expo start          # web/development bundle
npx tsc --noEmit       # known baseline diagnostics remain in unrelated plugins
```

For Android native modules, a development build is required:

```bash
cd app
EXPO_PUBLIC_POCKET_URL="http://192.168.1.10:9444" npx expo run:android
```

`withPocketCleartext.js` enables HTTP cleartext for the private Pocket host, and
`withBrowserProxy.js` adds the native proxy used for links opened from chat.
Android's cleartext policy accepts the private IPv4 addresses enforced by the
pairing parser. Prefer HTTPS for any non-private address.

After pairing with Pocket, tap **New chat** to choose a working folder on the
connected computer. You can use the default directory, pick a recent folder,
browse the host workspace, or enter an absolute path on the host. Tap the folder
above the draft to change it before sending. The first message creates the
session in that folder, and the sidebar groups sessions by connection and folder.

For a release APK:

```bash
cd app
npx expo prebuild --platform android --clean --no-install
cd android
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a
```

Then install with `adb install -r android/app/build/outputs/apk/release/app-release.apk`.
If using wireless ADB, keep the Wireless debugging page open and run
`adb connect DEVICE_IP:PORT` before installing.

## Build Lunel on macOS and Windows

The app uses Expo. On macOS install Node 22.13+, install Xcode and Command Line
Tools for an iOS build, then run `npm ci --legacy-peer-deps` and
`npx expo run:ios`. For Android, use the same Android release procedure above
with Android Studio/SDK and a JDK 17 installation. The `app/android` and
`app/ios` directories are generated by Expo and are intentionally ignored in
this repository.

On native Windows, run the Lunel app build from PowerShell with Node 22.13+ and
Android SDK/JDK 17 available:

```powershell
cd app
npm ci --legacy-peer-deps
npx expo prebuild --platform android --clean --no-install
cd android
.\gradlew.bat :app:assembleRelease -PreactNativeArchitectures=arm64-v8a
```

Run Pocket in WSL2 as described above; the phone reaches it over LAN/Tailscale.
If you use Expo's dev server across WSL2, bind with a reachable host and use the
Windows firewall to permit only the necessary development ports.

## Operations, backup, and recovery

Health and logs:

```bash
curl -fsS http://127.0.0.1:4317/healthz
systemctl --user status codex-pocket --no-pager
journalctl --user -u codex-pocket -n 100 --no-pager
```

Installed layout: releases and checks are under
`~/.local/share/codex-pocket/`; current configuration is
`~/.config/codex-pocket/install.json`; private pairing state is under the
configured state directory (by default `~/.local/share/codex-pocket/data/`);
attachments are under the configured attachments directory. Back up the
private state and attachment directories plus `install.json` together. Do not
commit them. The installer keeps an alias at the original attachment path so
old conversation messages continue to resolve correctly.

An update is not a Git fetch or push. It snapshots the files in the configured
checkout, including uncommitted edits, builds a candidate, and switches the
release. To update the deployed Pocket on this machine:

```bash
cd /home/pingfanh/project/codex-pocket
npm run pocket:update
curl -fsS http://127.0.0.1:4317/healthz
```

If a service fails after a change, inspect the candidate log under
`~/.local/share/codex-pocket/logs/`. `pocket-rollback` switches to the last
healthy release. The installer does not modify the Codex daemon or Tailscale;
restart those only when the separate service itself needs it. During pairing or
service changes, avoid revoking a device while a phone send is in progress.
