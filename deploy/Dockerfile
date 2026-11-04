# ==============================================================================
# VNeID AutoTicket Enterprise v2 - Production Dockerfile for WebServer & Admin Hub
# Multi-stage lightweight Node.js 22/24 Alpine Container
# ==============================================================================

FROM node:22-alpine AS runtime

# Create app directory
WORKDIR /app

# Set production environment
ENV NODE_ENV=production
ENV PORT=3000
ENV DB_PATH=/app/data/vneid_kiosk.db

# Create persistent storage volume mountpoint
RUN mkdir -p /app/data && chown -R node:node /app

# Copy application files
COPY --chown=node:node server/package.json ./
COPY --chown=node:node server/server.js ./
COPY --chown=node:node server/database.js ./
COPY --chown=node:node server/public ./public

# Switch to non-root user
USER node

# Expose HTTP port
EXPOSE 3000

# Health check probe
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/api/kiosks || exit 1

# Start WebServer Hub
CMD ["node", "server.js"]
