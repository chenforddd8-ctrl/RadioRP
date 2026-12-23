FROM node:26-slim AS compilar
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/desktop/package.json apps/desktop/
RUN npm ci --workspace @radio/server --workspace @radio/shared --include-workspace-root --ignore-scripts --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/server apps/server
RUN npm run build --workspace @radio/server

FROM node:26-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/desktop/package.json apps/desktop/
RUN npm ci --workspace @radio/server --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY --from=compilar /app/apps/server/dist apps/server/dist
RUN mkdir /dados && chown node:node /dados
USER node
WORKDIR /app/apps/server
VOLUME /dados
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/saude').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/index.js"]
