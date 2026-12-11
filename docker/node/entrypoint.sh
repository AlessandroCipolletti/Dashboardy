#!/bin/sh
# Filevora signs presigned upload URLs for FILEVORA_S3_ENDPOINT (http://localhost:9000)
# and also uses that endpoint for its own S3 calls. Inside the containers localhost
# is the container itself, so forward 127.0.0.1:9000 to the MinIO service.
set -e
if [ "${FILEVORA_MINIO_FORWARD:-}" = "1" ]; then
  socat TCP-LISTEN:9000,bind=127.0.0.1,fork,reuseaddr TCP:minio:9000 &
fi
exec "$@"
