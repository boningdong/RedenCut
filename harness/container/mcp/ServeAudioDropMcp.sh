#!/bin/sh
set -eu

# Build the non-packaged main entry from the same startup checkout.
npm run build -- --config electron.harness-audio-drop.config.ts >&2
exec node --import tsx harness/server.ts --audio-drop
