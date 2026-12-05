#!/bin/sh
# "Hent jeres data" (ops/exports.js): builds the zips the kitchens have asked for on Adgang, from the
# local backup, and stores them in Firestore for the app to download. Every 15 minutes; an idle run
# is 1 read. Same service account as the admin overview: it writes the exports and looks up who
# asked (Firebase Auth viewer).
#
#   7-59/15 * * * * sh $HOME/bin/kollegianeren-exports.sh >> $HOME/kollegianeren-backups/exports.log 2>&1
set -e
KEY="$HOME/.config/kollegianeren/stats-sa.json"
OPS="$HOME/kollegianeren/ops"
OUT="$HOME/kollegianeren-backups"
[ -f "$KEY" ] || { echo "$(date -Is) no service account key at $KEY, skipping"; exit 0; }
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$OPS:/ops" -v "$OUT:/backups:ro" -v "$KEY:/key.json:ro" \
  -e GOOGLE_APPLICATION_CREDENTIALS=/key.json -w /ops node:22-slim \
  sh -c "[ -d node_modules ] || npm install --silent --no-audit --no-fund; node exports.js --project prod --from /backups/firebase-ehp $*"
