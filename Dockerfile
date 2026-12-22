FROM node:26-alpine AS base
WORKDIR /app
RUN npm install --global pnpm@12.21.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM base AS web
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM base AS dependencies
RUN pnpm install --frozen-lockfile --prod

FROM postgres:18-alpine AS backup
COPY scripts/backup.sh scripts/restore.sh /
ENTRYPOINT ["/backup.sh"]

FROM node:26-alpine AS app
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY --from=dependencies /app/node_modules ./node_modules
COPY drizzle ./drizzle
COPY src/shared ./src/shared
COPY src/server ./src/server
COPY --from=web /app/dist/web ./dist/web
USER node
CMD ["node", "src/server/main.ts"]
