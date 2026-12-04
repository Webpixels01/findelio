FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium ffmpeg fonts-liberation ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN npm install --no-save --ignore-scripts playwright-core@1.62.1
COPY --chmod=0644 render.cjs daily.cjs publication.cjs variation.cjs tracks.json ./
CMD ["node", "render.cjs"]
