FROM php:8.4-cli-bookworm

ADD --chmod=0755 https://github.com/mlocati/docker-php-extension-installer/releases/latest/download/install-php-extensions /usr/local/bin/install-php-extensions

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        ffmpeg \
        ghostscript \
        git \
        poppler-utils \
        qpdf \
        unzip \
    && rm -rf /var/lib/apt/lists/* \
    && install-php-extensions imagick gd pdo_pgsql pdo_sqlite pcntl zip \
    && echo "memory_limit=1G" > "$PHP_INI_DIR/conf.d/zz-dashboardy.ini"

RUN apt-get update \
    && apt-get install -y --no-install-recommends socat \
    && rm -rf /var/lib/apt/lists/*

COPY entrypoint.sh /usr/local/bin/dashboardy-entrypoint
RUN chmod +x /usr/local/bin/dashboardy-entrypoint

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

ENV COMPOSER_ALLOW_SUPERUSER=1 \
    COMPOSER_NO_INTERACTION=1

ENTRYPOINT ["dashboardy-entrypoint"]
WORKDIR /app
