# ── Dependencies ────────────────────────────────────────
# npm is needed only to install packages; the runtime image below does not
# ship it.
FROM node:24-alpine AS deps

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# ── Runtime ─────────────────────────────────────────────
FROM node:24-alpine

# Pick up Alpine security fixes published after the base image was built, and
# drop the package managers bundled with the image: the app runs node directly,
# and npm's own dependencies account for most of the image's reported CVEs.
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg

WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
# package.json carries "type": "module", which Node needs to load src/ as ESM.
COPY package.json ./
COPY src ./src

ENV NODE_ENV=production
ENV PORT=2504

EXPOSE 2504

USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 2504) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

# Run node directly (not via npm) so SIGTERM reaches the app and triggers the
# graceful shutdown in src/index.js. Configuration comes from the environment
# (docker-compose env_file), not from a .env file in the image.
CMD ["node", "src/index.js"]
