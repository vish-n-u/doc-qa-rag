# One image for the API, the worker and migrations. docker-compose.yml picks
# which program each container runs.

# Installs all packages, including dev tools.
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# Compiles TypeScript. The `test` service in docker-compose.yml runs tests from this stage.
FROM deps AS build
COPY tsconfig.json tsconfig.build.json vitest.config.ts ./
COPY src ./src
COPY test ./test
COPY migrations ./migrations
RUN npm run typecheck && npm run build

# What actually runs: compiled code and production packages only.
FROM node:22-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
USER node
CMD ["node", "dist/api/index.js"]
