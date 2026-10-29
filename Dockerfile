# API va worker uchun bitta obraz: docker build --build-arg APP=api .  (yoki APP=worker)
FROM node:22-slim AS build
ARG APP=api
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile=false && pnpm --filter @biznes/schemas build && pnpm --filter @biznes/${APP} build \
 && pnpm --filter @biznes/${APP} deploy --prod --legacy /out

FROM node:22-slim
ARG ENTRY=dist/server.js
ENV NODE_ENV=production ENTRY=${ENTRY}
WORKDIR /app
COPY --from=build /out /app
USER node
EXPOSE 8080
# Worker uchun: --build-arg APP=worker --build-arg ENTRY=dist/index.js
CMD ["sh", "-c", "exec node $ENTRY"]
