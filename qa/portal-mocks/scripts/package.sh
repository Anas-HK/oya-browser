#!/bin/sh
# Build dist/portal-mocks.zip for customers: run every check, then pack the tree without installs, secrets or results.
set -e
cd "$(dirname "$0")/.."
npm run check
rm -f dist/portal-mocks.zip
mkdir -p dist
cd ..
zip -rq portal-mocks/dist/portal-mocks.zip portal-mocks \
  -x 'portal-mocks/dist/*' 'portal-mocks/.demo-logs/*' '*/node_modules/*' '*/.env' '*/.run.lock' '*/test-results/*' '*.log' '*/.DS_Store'
echo "portal-mocks/dist/portal-mocks.zip"
