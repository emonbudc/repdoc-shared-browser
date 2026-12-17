#!/bin/bash
set -u
mkdir -p /data/profile /data/downloads /data/uploads "$HOME/.vnc"

# Restore profile from PostgreSQL backup (FlyNode has no persistent volume)
# and record the persistent boot count. Must run before Chrome starts.
node /app/restore.js || true

# VNC password comes from env (set by owner via FlyNode private env link).
# Without it the remote view refuses connections instead of opening publicly.
if [ -n "${VNC_PASSWORD:-}" ]; then
  x11vnc -storepasswd "$VNC_PASSWORD" "$HOME/.vnc/passwd" >/dev/null 2>&1
  VNC_AUTH="-rfbauth $HOME/.vnc/passwd"
else
  echo "WARNING: VNC_PASSWORD not set; remote view locked"
  VNC_AUTH="-passwd locked-no-password-set"
fi

export DISPLAY=:99
Xvfb :99 -screen 0 1440x900x24 -ac +extension GLX +render -noreset &
sleep 1
openbox &
dbus-launch --sh-syntax > /tmp/dbus.env 2>/dev/null && . /tmp/dbus.env

# Chrome with persistent profile. CDP bound to localhost only; the proxy
# exposes it solely behind the CDP_TOKEN header.
google-chrome \
  --no-sandbox --disable-dev-shm-usage --disable-gpu \
  --user-data-dir=/data/profile \
  --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222 \
  --window-size=1440,900 --start-maximized \
  --no-first-run --no-default-browser-check \
  --disable-features=Translate \
  about:blank &

x11vnc -display :99 -forever -shared -localhost $VNC_AUTH -rfbport 5900 -quiet &
websockify --web=/usr/share/novnc 6081 localhost:5900 &

exec node /app/proxy.js
