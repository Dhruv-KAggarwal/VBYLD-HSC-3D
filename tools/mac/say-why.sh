#!/bin/bash
# Runs a command and, if it fails, puts the end of what it said on the run's
# summary page, which people can read without signing in to GitHub.
set -o pipefail
log=$(mktemp)
"$@" 2>&1 | tee "$log"
code=$?
if [ $code -ne 0 ]; then
  text=$(sed $'s/\x1b\\[[0-9;]*m//g' "$log" | cut -c1-400 | tail -45 | sed 's/%/%25/g' | awk '{printf "%s%%0A", $0}')
  echo "::error title=$1 failed::$text"
fi
exit $code
