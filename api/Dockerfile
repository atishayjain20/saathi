# syntax=docker/dockerfile:1
# Build: docker buildx build --platform linux/arm64 -t saathi-api ./api
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY nest-cli.json tsconfig.json tsconfig.build.json ./
COPY prisma ./prisma
COPY src ./src
# The compiled JavaScript does not depend on the CPU, so it is built once on the build machine.
RUN npx prisma generate && npm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
# Production dependencies plus the Prisma CLI (a dev dependency) at the locked version, for "prisma migrate deploy".
RUN npm ci --omit=dev \
    && npm install --no-save --omit=dev --no-audit --no-fund \
       "prisma@$(node -p "require('./package-lock.json').packages['node_modules/prisma'].version")" \
    && npm cache clean --force
COPY prisma ./prisma
RUN npx prisma generate
COPY --from=build /app/dist ./dist
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
