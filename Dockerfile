# Pipeline runtime: fetch, extract, verify, publish.
# The website is not in this image; only the ingest code and its deps.
FROM node:22-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY tsconfig.json ./
COPY lib ./lib
COPY pipeline ./pipeline
COPY briefs ./briefs
COPY scripts ./scripts

RUN chmod +x pipeline/entrypoint.sh

CMD ["./pipeline/entrypoint.sh"]

