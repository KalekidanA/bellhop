FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci

FROM node:22-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS run
LABEL org.opencontainers.image.title="Ostel" org.opencontainers.image.vendor="Thalor Labs" org.opencontainers.image.url="https://ostel.thalorlabs.app"
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/prisma.config.ts ./prisma.config.ts
COPY --from=build /app/node_modules/prisma ./node_modules/prisma
COPY --from=build /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=build /app/node_modules/dotenv ./node_modules/dotenv
EXPOSE 3000
# One image, two services: OSTEL_ROLE=web (default) migrates and serves; OSTEL_ROLE=worker runs
# background jobs (crawls, indexing, emails, reports, webhooks). Migrations use DIRECT_DATABASE_URL.
CMD ["sh", "-c", "if [ \"$OSTEL_ROLE\" = worker ]; then exec node --enable-source-maps dist/worker.mjs; else node node_modules/prisma/build/index.js migrate deploy && exec node server.js; fi"]
