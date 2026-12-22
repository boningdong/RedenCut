#!/bin/sh
set -eu
. "$(dirname -- "$0")/../config/HarnessEnvironment.sh"

usage='docker-harness.sh mcp [base|speech] [--audio-drop|--theme-drop|--updates|--crash-recovery] [--models-path DIRECTORY]'
target=base
if [ "${1:-}" = base ] || [ "${1:-}" = speech ]; then
  target=$1
  shift
fi
mode=${1:-}
case "$mode" in
  --audio-drop|--theme-drop|--updates|--crash-recovery) shift ;;
esac
case "$#" in
  0) ;;
  2) [ "$1" = --models-path ] || usage_error "$usage" ;;
  *) usage_error "$usage" ;;
esac
case "$mode" in
  --updates) set -- "$@" -- sh harness/container/mcp/ServeUpdates.sh ;;
  --audio-drop) set -- "$@" -- sh harness/container/mcp/ServeAudioDropMcp.sh ;;
  --theme-drop) set -- "$@" -- node --import tsx harness/server.ts --theme-drop ;;
  --crash-recovery) set -- "$@" -- node --import tsx harness/server.ts --crash-recovery ;;
  *) set -- "$@" -- node --import tsx harness/server.ts ;;
esac
exec sh "$harness_root/run/RunContainer.sh" "$target" "$@"
