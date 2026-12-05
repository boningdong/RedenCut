#!/bin/sh
set -eu
. "$(dirname -- "$0")/../config/HarnessEnvironment.sh"

usage='docker-harness.sh mcp [base|speech] [--audio-drop] [--models-path DIRECTORY]'
target=base
if [ "${1:-}" = base ] || [ "${1:-}" = speech ]; then
  target=$1
  shift
fi
audio_drop=0
if [ "${1:-}" = --audio-drop ]; then
  audio_drop=1
  shift
fi
if [ "$audio_drop" = 1 ]; then
  case "$#" in
    0) set -- -- sh harness/container/mcp/ServeAudioDropMcp.sh ;;
    2)
      [ "$1" = --models-path ] || usage_error "$usage"
      set -- "$@" -- sh harness/container/mcp/ServeAudioDropMcp.sh ;;
    *) usage_error "$usage" ;;
  esac
else
  case "$#" in
    0) set -- -- node --import tsx harness/server.ts ;;
    2)
      [ "$1" = --models-path ] || usage_error "$usage"
      set -- "$@" -- node --import tsx harness/server.ts ;;
    *) usage_error "$usage" ;;
  esac
fi
exec sh "$harness_root/run/RunContainer.sh" "$target" "$@"
