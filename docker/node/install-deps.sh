#!/bin/sh
# Build Filevora inside the container, then install Dashboardy against that build.
# The copy stays on a volume at /Filevora so the API, worker, and Vite containers
# resolve file:../Filevora without writing Linux modules into the Mac checkout.
set -eu
if [ ! -f /src/Filevora/packages/filevora/package.json ]; then
  echo "Mount the Filevora repo at /src/Filevora." >&2
  exit 1
fi
rm -rf /tmp/filevora
mkdir -p /tmp/filevora
tar -C /src/Filevora -cf - --exclude node_modules --exclude .git . | tar -C /tmp/filevora -xf -
cd /tmp/filevora
# The Filevora package lists redis-memory-server for its own tests. Skip that download.
REDISMS_DISABLE_POSTINSTALL=1 pnpm install --frozen-lockfile --filter filevora...
pnpm --filter filevora build
rm -rf /Filevora/packages
mkdir -p /Filevora/packages/filevora
cp -a /tmp/filevora/packages/filevora/. /Filevora/packages/filevora/
rm -rf /Filevora/packages/filevora/node_modules
cd /app
pnpm install --frozen-lockfile
