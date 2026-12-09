# The portals as a small non-root image, built from the workspace root (see compose.yaml).
# Checks run before packaging (`npm run package`), not on the customer's build.
FROM node:22-alpine@sha256:0a7108bf6c7bf5de370ffb1a3ed6be93d405b43ff159f681a8d18c0e2bc2e402
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --workspace server --omit=dev --ignore-scripts && npm cache clean --force
COPY server/src server/src
COPY server/public server/public
WORKDIR /app/server
ENV MOCK_BIND=0.0.0.0 MOCK_PORT=4400
USER node
EXPOSE 4400
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+process.env.MOCK_PORT+'/mock/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "src/app/server.ts"]
