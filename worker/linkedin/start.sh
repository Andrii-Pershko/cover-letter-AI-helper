#!/bin/sh
set -eu

DISPLAY_NUM="${DISPLAY:-:99}"
export DISPLAY="$DISPLAY_NUM"
SCREEN="${SCREEN:-1440x900x24}"

Xvfb "$DISPLAY_NUM" -screen 0 "$SCREEN" -nolisten tcp -ac >/tmp/xvfb.log 2>&1 &
sleep 2

if [ -n "${VNC_PASSWORD:-}" ]; then
  x11vnc -display "$DISPLAY_NUM" -forever -shared -localhost -rfbport 5900 \
    -passwd "$VNC_PASSWORD" >/tmp/x11vnc.log 2>&1 &
else
  x11vnc -display "$DISPLAY_NUM" -forever -shared -localhost -rfbport 5900 \
    -nopw >/tmp/x11vnc.log 2>&1 &
fi
sleep 1

NOVNC_DIR="${NOVNC_WEB:-/usr/share/novnc}"
if [ ! -f "$NOVNC_DIR/vnc.html" ] && [ -f "/usr/share/novnc/www/vnc.html" ]; then
  NOVNC_DIR="/usr/share/novnc/www"
fi

if [ -f "$NOVNC_DIR/vnc.html" ]; then
  websockify --web="$NOVNC_DIR" 6080 localhost:5900 >/tmp/websockify.log 2>&1 &
else
  websockify 6080 localhost:5900 >/tmp/websockify.log 2>&1 &
  echo "[start] noVNC web files not found; websockify only" >&2
fi

echo "[start] DISPLAY=$DISPLAY_NUM screen=$SCREEN noVNC dir=$NOVNC_DIR"
exec node index.mjs
