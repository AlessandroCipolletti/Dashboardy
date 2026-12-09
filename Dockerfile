# Production image for the public web process and the private Filevora worker.
# scripts/deploy/railway.mjs copies Filevora into vendor/filevora before upload.

FROM node:22-bookworm-slim AS build

RUN corepack enable && corepack prepare pnpm@10.32.1 --activate
WORKDIR /app

COPY package.json pnpm-lock.yaml ./
COPY vendor/filevora ./vendor/filevora
RUN node --input-type=module -e "import fs from 'node:fs'; const pkg = JSON.parse(fs.readFileSync('package.json','utf8')); pkg.dependencies.filevora = 'file:./vendor/filevora'; fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');"
RUN pnpm install --ignore-scripts

COPY index.html vite.config.ts tsconfig.json tsconfig.server.json ./
COPY src ./src
COPY server ./server
COPY shared ./shared
RUN pnpm build && pnpm build:server

FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates ffmpeg \
  && rm -rf /var/lib/apt/lists/* \
  && corepack enable && corepack prepare pnpm@10.32.1 --activate

WORKDIR /app
ENV NODE_ENV=production

COPY package.json pnpm-lock.yaml ./
COPY vendor/filevora ./vendor/filevora
RUN node --input-type=module -e "import fs from 'node:fs'; const pkg = JSON.parse(fs.readFileSync('package.json','utf8')); pkg.dependencies.filevora = 'file:./vendor/filevora'; fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');"
RUN pnpm install --prod --ignore-scripts

COPY --from=build /app/dist ./dist

EXPOSE 8080
CMD ["node", "dist/server/server/index.js"]
