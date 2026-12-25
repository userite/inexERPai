# Production image: Python API tester + built schedule UI, one public port.
FROM node:22-bookworm-slim AS ui
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.ts tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-bookworm-slim AS node

FROM python:3.12-slim-bookworm
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -sf /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY package.json package-lock.json /app/
RUN npm ci --omit=dev

COPY app /app/app
COPY src /app/src
COPY scripts/start-prod.sh /app/scripts/start-prod.sh
COPY --from=ui /src/dist /app/dist

RUN chmod +x /app/scripts/start-prod.sh

ENV HOST=0.0.0.0
ENV PORT=8000
ENV SCHEDULE_HOST=127.0.0.1
ENV SCHEDULE_PORT=3001
ENV SCHEDULE_API_URL=http://127.0.0.1:3001

EXPOSE 8000

CMD ["/app/scripts/start-prod.sh"]
