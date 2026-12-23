# Dockerfile pour ARK Print Server
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS dependencies

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

LABEL maintainer="ARK Stock <info@ark.swiss>"
LABEL description="Print Server pour imprimantes ZPL - ARK Stock"

# Correctifs Alpine plus récents que l'image de base. npm et yarn ne servent pas à l'exécution.
RUN apk upgrade --no-cache && \
    rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
      /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn* && \
    addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001 -G nodejs

WORKDIR /app
COPY package.json ./
COPY --from=dependencies /app/node_modules ./node_modules
COPY src ./src

# Le service écrit seulement sa configuration et ses journaux
RUN mkdir -p logs && chown nodejs:nodejs /app logs

USER nodejs

EXPOSE 8099

# Dans le conteneur, l'écoute est ouverte. L'accès se limite avec le port publié par Docker.
ENV NODE_ENV=production \
    PORT=8099 \
    HOST=0.0.0.0 \
    LOG_LEVEL=info

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8099/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

CMD ["node", "src/server.js"]
