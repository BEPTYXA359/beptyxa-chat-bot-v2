FROM node:22-alpine AS builder
WORKDIR /app

COPY package*.json ./
COPY cloudflare/llm-proxy/package.json ./cloudflare/llm-proxy/
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app

COPY package*.json ./
COPY cloudflare/llm-proxy/package.json ./cloudflare/llm-proxy/
# chromium.launch({ headless: true }) использует только headless shell — полный Chromium не нужен;
# браузеры лежат в общем каталоге, доступном и непривилегированному пользователю
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npm ci --omit=dev && npx playwright install --with-deps --only-shell chromium

COPY --from=builder /app/dist ./dist

ENV NODE_ENV=production

# Chromium запускается без sandbox (настройка Playwright по умолчанию) — не даём ему права root
USER node

CMD ["npm", "start"]