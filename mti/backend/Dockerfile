# ============================================================
# MTI Backend – Multi-Stage Dockerfile
# ============================================================
# Stage 1: Builder – compile TypeScript
# Stage 2: Production – minimal runtime image
# ============================================================

# ── Stage 1: Builder ─────────────────────────────────────────
FROM node:20-bullseye-slim AS builder

WORKDIR /app

# Install dependencies for native modules (e.g., bcrypt)
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    python3 \
    build-essential \
    make \
    g++ \
  && rm -rf /var/lib/apt/lists/*

# Copy workspace manifests first (layer cache optimisation)
COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/

# Install all dependencies (including devDeps for build)
RUN npm ci --workspace=shared --workspace=backend

# Copy source code
COPY tsconfig.base.json ./
COPY shared/ ./shared/
COPY backend/ ./backend/

# Generate Prisma client
RUN npm --workspace=backend run db:generate

# Build shared types first, then backend
RUN npm --workspace=shared run build
RUN npm --workspace=backend run build

# ── Stage 2: Production Runtime ──────────────────────────────
FROM node:20-bullseye-slim AS production

WORKDIR /app

# Security: run as non-root user
RUN addgroup -g 1001 -S mti && adduser -S -u 1001 -G mti mti

# Install only production dependencies
COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/

RUN npm ci --omit=dev --workspace=shared --workspace=backend && \
    npm cache clean --force

# Copy compiled output from builder
COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/backend/dist ./backend/dist
COPY --from=builder /app/backend/src/database/prisma ./backend/src/database/prisma

# Copy Prisma schema for migrations
COPY backend/src/database/prisma/schema.prisma ./backend/src/database/prisma/

# Set ownership
RUN chown -R mti:mti /app

USER mti

# Expose API port
EXPOSE 4000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD wget -qO- http://localhost:4000/api/health || exit 1

# Start the server
CMD ["node", "backend/dist/server.js"]
