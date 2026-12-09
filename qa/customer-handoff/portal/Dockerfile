# Validate the standalone TypeScript project before producing its non-root runtime.
FROM node:22-alpine@sha256:0a7108bf6c7bf5de370ffb1a3ed6be93d405b43ff159f681a8d18c0e2bc2e402 AS check
WORKDIR /app
COPY package.json npm-shrinkwrap.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run typecheck && npm run lint && npm test

FROM node:22-alpine@sha256:0a7108bf6c7bf5de370ffb1a3ed6be93d405b43ff159f681a8d18c0e2bc2e402
WORKDIR /app
COPY package.json npm-shrinkwrap.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=check /app/src ./src
COPY --from=check /app/public ./public
COPY --from=check /app/automation ./automation
COPY --from=check /app/tests/integration ./tests/integration
ENV MOCK_BIND=0.0.0.0 MOCK_PORT=4400
RUN mkdir -p /app/test-results && chown node:node /app/test-results
USER node
EXPOSE 4400
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+process.env.MOCK_PORT+'/mock/state').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "src/app/server.ts"]
