#!/bin/sh
# EEM command line (the static Linux binary ./eem next to this file; nothing to install). See docs/COMMANDS.md.
exec "$(cd "$(dirname "$0")" && pwd)/eem" "$@"
