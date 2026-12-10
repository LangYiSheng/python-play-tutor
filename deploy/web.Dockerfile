FROM node:22.19-alpine@sha256:d2166de198f26e17e5a442f537754dd616ab069c47cc57b889310a717e0abbf9 AS build
WORKDIR /app/frontend
ARG VITE_TIME_ZONE=Asia/Shanghai
ENV VITE_TIME_ZONE=$VITE_TIME_ZONE
ARG NPM_REGISTRY=https://registry.npmmirror.com
COPY frontend/package*.json ./
RUN npm ci --registry="$NPM_REGISTRY" --replace-registry-host=always --no-audit --no-fund
COPY frontend/ ./
COPY shared/ /app/shared/
RUN npm run build
COPY scripts/precompress-dist.mjs /app/scripts/precompress-dist.mjs
RUN node /app/scripts/precompress-dist.mjs /app/frontend/dist/assets /app/frontend/dist/python-runtime
FROM node:22.19-alpine@sha256:d2166de198f26e17e5a442f537754dd616ab069c47cc57b889310a717e0abbf9 AS admin-build
WORKDIR /app/admin
ARG VITE_TIME_ZONE=Asia/Shanghai
ENV VITE_TIME_ZONE=$VITE_TIME_ZONE
ARG NPM_REGISTRY=https://registry.npmmirror.com
COPY admin/package*.json ./
RUN npm ci --registry="$NPM_REGISTRY" --replace-registry-host=always --no-audit --no-fund
COPY admin/ ./
COPY shared/ /app/shared/
COPY frontend/public/assets/maps/ /app/frontend/public/assets/maps/
COPY frontend/public/assets/pixel/tilesets/super-retro-world/town_tiles.json /app/frontend/public/assets/pixel/tilesets/super-retro-world/town_tiles.json
RUN npm run build
COPY scripts/precompress-dist.mjs /app/scripts/precompress-dist.mjs
RUN node /app/scripts/precompress-dist.mjs /app/admin/dist/assets
FROM nginx:1.28-alpine@sha256:a8b39bd9cf0f83869a2162827a0caf6137ddf759d50a171451b335cecc87d236
COPY --from=build /app/frontend/dist /usr/share/nginx/html
COPY --from=admin-build /app/admin/dist /usr/share/nginx/html/teacher
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
