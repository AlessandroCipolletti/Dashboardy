FROM node:22-bookworm

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        ffmpeg \
        ghostscript \
        poppler-utils \
        qpdf \
        socat \
    && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@10.32.1 --activate

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0

COPY entrypoint.sh /usr/local/bin/dashboardy-entrypoint
RUN chmod +x /usr/local/bin/dashboardy-entrypoint

ENTRYPOINT ["dashboardy-entrypoint"]
WORKDIR /app
