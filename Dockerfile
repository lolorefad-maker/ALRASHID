# Al-Rashed OS — production image
FROM node:24-slim
ENV NODE_ENV=production TZ=Asia/Amman PORT=4100 TRUST_PROXY=1 COOKIE_SECURE=1
RUN apt-get update && apt-get install -y --no-install-recommends tzdata && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY public ./public
COPY scripts ./scripts
# the database, backups and camera images live on a volume — never inside the image
RUN mkdir -p /app/data && chown -R node:node /app/data
VOLUME /app/data
EXPOSE 4100
HEALTHCHECK --interval=60s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4100)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
USER node
CMD ["node", "server/index.js"]
