FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl wget gnupg \
      xvfb openbox x11vnc novnc websockify x11-xserver-utils \
      fonts-noto fonts-noto-color-emoji fonts-liberation \
      dbus-x11 procps nodejs npm \
    && wget -q https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb -O /tmp/chrome.deb \
    && apt-get install -y --no-install-recommends /tmp/chrome.deb \
    && rm -f /tmp/chrome.deb \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json proxy.js backup.js restore.js start.sh ./
RUN npm install --omit=dev --no-audit --no-fund \
    && chmod +x start.sh \
    && mkdir -p /data/profile /data/downloads /data/uploads \
    && useradd -m -s /bin/bash browser \
    && chown -R browser:browser /data /app

USER browser
ENV HOME=/home/browser
EXPOSE 6080
CMD ["./start.sh"]
