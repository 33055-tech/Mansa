# ============================================================
# MTI Frontend – Next.js Multi-Stage Dockerfile
# ============================================================

FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY frontend/package.json ./frontend/

RUN npm ci --workspace=shared --workspace=frontend

COPY tsconfig.base.json ./
COPY shared/ ./shared/
COPY frontend/ ./frontend/

RUN npm --workspace=shared run build
RUN npm --workspace=frontend run build

# ── Production Runtime ──────────────────────────────────────
FROM node:20-alpine AS production

WORKDIR /app

RUN addgroup -g 1001 -S mti && adduser -S -u 1001 -G mti mti

COPY --from=builder /app/frontend/.next/standalone ./
COPY --from=builder /app/frontend/.next/static ./.next/static
COPY --from=builder /app/frontend/public ./public

RUN chown -R mti:mti /app
USER mti

EXPOSE 3000

ENV PORT 3000
ENV NODE_ENV production

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD wget -qO- http://localhost:3000/api/health || exit 1

CMD ["node", "server.js"]
