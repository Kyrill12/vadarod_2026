FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public
COPY --chown=node:node banking-fixtures/banking.sqlite ./banking-fixtures/banking.sqlite
RUN mkdir -p /app/.local && chown node:node /app/.local
USER node
ENV NODE_ENV=production
EXPOSE 4173
CMD ["node", "src/server.mjs"]
