FROM node:22.23.4-bookworm-slim@sha256:de170b39439eb0e5a3444ad7d60b015614a381e10fecae2e30ec9e735122f38d AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV CI=true

RUN corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY packages/analytics/package.json ./packages/analytics/package.json
COPY packages/config/package.json ./packages/config/package.json
COPY packages/contracts/package.json ./packages/contracts/package.json
COPY packages/control/package.json ./packages/control/package.json
COPY packages/gpu-hosts/package.json ./packages/gpu-hosts/package.json
COPY packages/credentials/package.json ./packages/credentials/package.json
COPY packages/valkey/package.json ./packages/valkey/package.json
COPY services/admin/package.json ./services/admin/package.json
COPY services/api/package.json ./services/api/package.json
COPY services/console/package.json ./services/console/package.json
COPY services/gateway/package.json ./services/gateway/package.json
COPY services/worker/package.json ./services/worker/package.json
COPY services/mcp/package.json ./services/mcp/package.json
COPY services/gpu-fleet/package.json ./services/gpu-fleet/package.json
COPY services/training-autoscaler/package.json ./services/training-autoscaler/package.json
# Vendored first-party packages the manifests depend on by file (tools/vendor).
COPY vendor ./vendor

RUN pnpm install --frozen-lockfile

COPY packages ./packages
COPY services ./services
COPY inference/images/gpu-base/base-id ./inference/images/gpu-base/base-id

RUN mkdir -p packages/*/.turbo services/*/.turbo \
  && pnpm turbo run build --filter=@gradiated/admin... --filter=@gradiated/api... --filter=@gradiated/worker... --filter=@gradiated/mcp... --filter=@gradiated/gpu-fleet... --filter=@gradiated/training-autoscaler...
# Reinstall only the runtime closure: an in-place --prod install keeps every
# build and test tool in the pnpm virtual store. better-auth still resolves
# drizzle-kit and vitest as optional peers, which bring esbuild's Go binaries;
# nothing at runtime imports esbuild, so remove it.
RUN rm -rf node_modules packages/*/node_modules services/*/node_modules \
  && pnpm install --prod --offline --frozen-lockfile \
  --filter=@gradiated/admin... \
  --filter=@gradiated/api... \
  --filter=@gradiated/worker... \
  --filter=@gradiated/mcp... \
  --filter=@gradiated/gpu-fleet... \
  --filter=@gradiated/training-autoscaler... \
  && rm -rf node_modules/.pnpm/esbuild@* node_modules/.pnpm/@esbuild+*

FROM node:22.23.4-bookworm-slim@sha256:de170b39439eb0e5a3444ad7d60b015614a381e10fecae2e30ec9e735122f38d

# Take Debian security updates published after the base image was built. The
# services start with node only, so drop the base image's package managers.
RUN apt-get update && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
    /usr/local/lib/node_modules /opt/yarn-v* \
    /usr/local/bin/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/yarn /usr/local/bin/yarnpkg

RUN mkdir -p /etc/ssl/certs \
  && chmod 0755 /etc/ssl /etc/ssl/certs \
  && node --input-type=module -e 'import { writeFile } from "node:fs/promises"; const response = await fetch("https://truststore.pki.rds.amazonaws.com/us-east-1/us-east-1-bundle.pem", { signal: AbortSignal.timeout(30000) }); if (!response.ok) throw new Error(`RDS certificate download failed: ${response.status}`); await writeFile("/etc/ssl/certs/aws-rds-us-east-1-bundle.pem", Buffer.from(await response.arrayBuffer()), { mode: 0o444 });'

ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/aws-rds-us-east-1-bundle.pem

WORKDIR /app

COPY --from=build --chown=node:node /app /app

USER node

# Exercise the registration Job's entrypoint and production imports without a target.
RUN --network=none node -e '\
  const assert = require("node:assert/strict"); \
  const result = require("node:child_process").spawnSync(process.execPath, \
    ["services/gpu-fleet/dist/register-instance.js"], { encoding: "utf8", timeout: 15000, killSignal: "SIGKILL" }); \
  assert.equal(result.status, 1); \
  assert.equal(result.stdout, ""); \
  assert.deepEqual(JSON.parse(result.stderr), { event: "invalid_registration_arguments", stage: "arguments" });'

CMD ["node", "services/api/dist/server.js"]
