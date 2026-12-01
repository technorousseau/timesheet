# --- Build ---
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm test && npm run build && npm prune --omit=dev

# --- Runtime ---
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4321 DATA_DIR=/data NODE_OPTIONS="--disable-warning=ExperimentalWarning --max-old-space-size=160"
RUN mkdir -p /data && chown node:node /data
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./
# Pour scripts/create-user.ts (exécuté directement par Node, sans build)
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/src/lib ./src/lib
USER node
VOLUME /data
EXPOSE 4321
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:4321/sante >/dev/null || exit 1
CMD ["node", "./dist/server/entry.mjs"]
