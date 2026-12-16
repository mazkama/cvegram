FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    ADMIN_BIND=0.0.0.0 \
    DB_FILE=/app/data/cvegram.db
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
EXPOSE 8088
VOLUME ["/app/data"]
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s \
  CMD wget -qO- http://127.0.0.1:8088/healthz >/dev/null || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
