FROM node:22-slim
WORKDIR /app

COPY package.json ./
COPY tsconfig.json ./
COPY src ./src
COPY proto ./proto
RUN npm install && npm run build && npm prune --omit=dev && npm cache clean --force

ENV OTEL_PROTO_DIR=/app/proto
EXPOSE 4317 4318
USER node
CMD ["node", "dist/index.js"]
