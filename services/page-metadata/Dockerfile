FROM node:26.13.1-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY server.mjs fetch-page.mjs favicon-raster.mjs ./
USER node
ENV METADATA_LISTEN_HOST=0.0.0.0
EXPOSE 8080
CMD ["node", "server.mjs"]
