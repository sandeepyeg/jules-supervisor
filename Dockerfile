FROM node:24-alpine AS web-build

WORKDIR /app

COPY web/package*.json ./web/
RUN npm --prefix web ci

COPY web/ ./web/
RUN npm --prefix web run build

FROM node:24-alpine AS runtime

# openssl is used only for optional self-signed HTTPS certificate generation.
RUN apk add --no-cache openssl

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

COPY package*.json ./
RUN npm ci --omit=dev

COPY server.js ./
COPY src/ ./src/
COPY --from=web-build /app/web/dist ./web/dist

# This image serves the Express API and the built Vue web app at /app/.
# It does not include agent runner CLIs, git, provider credentials, or a worker
# sandbox. Do not treat a healthy container as proof that worker execution or
# live verification isolation is ready.
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || '3000') + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
