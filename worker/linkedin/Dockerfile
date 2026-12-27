FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    DISPLAY=:99 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    CHROMIUM_PATH=/usr/bin/chromium \
    LINKEDIN_PROFILE_DIR=/data/profile

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    chromium \
    xvfb \
    x11vnc \
    novnc \
    websockify \
    ca-certificates \
    fonts-liberation \
    fonts-dejavu-core \
    tini \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY index.mjs start.sh ./
RUN chmod +x start.sh

VOLUME ["/data/profile"]
EXPOSE 6080

ENTRYPOINT ["/usr/bin/tini", "--", "/app/start.sh"]
