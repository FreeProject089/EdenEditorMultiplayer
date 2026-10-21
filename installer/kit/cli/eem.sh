#!/bin/sh
# EEM command line (needs Node.js >= 22.18). See docs/COMMANDS.md.
exec node "$(cd "$(dirname "$0")" && pwd)/tools/eem.cjs" "$@"
