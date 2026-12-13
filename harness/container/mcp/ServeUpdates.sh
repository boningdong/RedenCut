#!/bin/sh
set -eu
npm run build -- --config electron.harness-updates.config.ts >&2
exec node --import tsx harness/server.ts --updates
