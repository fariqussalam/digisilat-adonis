#!/usr/bin/env bash
#
# prepare-app.sh - materialise a throwaway copy of the baked app in /work.
#
# Used by entrypoint.sh (and by seed-db.sh via a one-off container) so the
# committed source + database at /app stay pristine while the running oracle
# gets its own writable tree and DB file.
set -euo pipefail

echo '[harness] materialising throwaway app copy in /work'
rm -rf /work
mkdir -p /work
tar -C /app -cf - --exclude=node_modules . | tar -C /work -xf -
ln -s /app/legacy/node_modules /work/legacy/node_modules
