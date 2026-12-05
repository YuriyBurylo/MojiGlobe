FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
RUN mkdir -p /app/data && chown -R node:node /app
USER node
ENV HOST=0.0.0.0 PORT=3000 DEMO_MODE=0 PAYMENT_MODE=disabled
EXPOSE 3000
VOLUME ["/app/data"]
CMD ["node","server.mjs"]
