# Kapoot! production image
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3000 \
    KAPOOT_DATA=/data/quizzes.json

WORKDIR /app

# Install dependencies first so this layer is cached between code changes.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server.js ./
COPY lib ./lib
COPY public ./public
COPY data/sample-quizzes.json ./data/sample-quizzes.json

# Saved quizzes live on a volume so they survive rebuilds and upgrades.
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
