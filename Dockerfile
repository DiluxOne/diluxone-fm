# DiloFM in one container (#505, infra/README.md "Container"): Xvfb, PulseAudio, Chromium in kiosk, ffmpeg and the
# Node controller, started and kept by infra/container/supervisor.ts in the order the systemd units use. No secret,
# data or YouTube key is in the image: secrets come from the host's environment, and everything that persists lives
# on the volume at /data. It runs as diluxone (uid 10001), with no sudo.

# better-sqlite3's native module, built (or fetched prebuilt) with the tools the final image does not carry.
FROM node:26-bookworm-slim@sha256:7aca44a7e957ff8170d0ea1fcfdc4c5828cd31927abd829007d4e5b668ad207e AS deps
RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -yq --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/diluxone/fm
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

FROM node:26-bookworm-slim@sha256:7aca44a7e957ff8170d0ea1fcfdc4c5828cd31927abd829007d4e5b668ad207e
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/diluxone/browsers
# The same tools as infra/provision.sh: the display, the sound server, the encoder, curl for the health checks, and
# tini as the container's init.
RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -yq --no-install-recommends xvfb pulseaudio ffmpeg curl ca-certificates fonts-liberation tini \
  && rm -rf /var/lib/apt/lists/*
# Chromium from the same Playwright install provision.sh uses, at the version package.json pins, linked where the
# kiosk's command expects it.
COPY package.json /tmp/package.json
RUN version="$(node -p 'require("/tmp/package.json").devDependencies["@playwright/test"]')" \
  && npx --yes "playwright@$version" install --with-deps chromium \
  && mkdir -p /opt/diluxone/bin \
  && ln -s "$(ls -d /opt/diluxone/browsers/chromium-*/chrome-linux*/chrome | head -1)" /opt/diluxone/bin/chromium \
  && test -x /opt/diluxone/bin/chromium \
  && rm -rf /tmp/package.json /root/.npm /var/lib/apt/lists/*
# The service user: no sudo, no login shell; its data volume and its run directory.
RUN groupadd --system --gid 10001 diluxone \
  && useradd --system --uid 10001 --gid 10001 --home-dir /home/diluxone --create-home --shell /usr/sbin/nologin diluxone \
  && mkdir -p /data /run/diluxone /tmp/.X11-unix \
  && chmod 1777 /tmp/.X11-unix \
  && chown diluxone:diluxone /data /run/diluxone \
  && chmod 0750 /data /run/diluxone
WORKDIR /opt/diluxone/fm
COPY --from=deps /opt/diluxone/fm/node_modules ./node_modules
COPY . .
ENV NODE_ENV=production \
  FM_MODE=production \
  FM_DATA_DIR=/data \
  FM_RUN_DIR=/run/diluxone \
  FM_BRAIN_ENGINE=api \
  DISPLAY=:99 \
  LANGUAGE=es_AR:es
USER 10001:10001
VOLUME /data
HEALTHCHECK --interval=30s --timeout=10s --start-period=90s --retries=3 CMD ["node", "infra/container/healthcheck.ts"]
# tini is PID 1: it forwards the stop signal to the supervisor and reaps the processes an exited one leaves behind
# (Chromium's helpers, stream.sh's log filter), which Node as PID 1 would leave as zombies.
ENTRYPOINT ["/usr/bin/tini", "--", "node", "infra/container/supervisor.ts"]
