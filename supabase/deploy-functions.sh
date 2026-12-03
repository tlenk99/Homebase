#!/usr/bin/env bash
# Redeploys the edge functions through the Supabase Management API.
# Usage: PROJECT_REF=abcd1234 ./deploy-functions.sh [notify] [quick] [ics] [lights]   (all of them when none are named)
# Needs a Supabase personal access token in SUPABASE_ACCESS_TOKEN (or one injected by a proxy).
set -euo pipefail
cd "$(dirname "$0")"
: "${PROJECT_REF:?set PROJECT_REF}"
API="https://api.supabase.com/v1/projects/$PROJECT_REF"
AUTH="Authorization: Bearer ${SUPABASE_ACCESS_TOKEN:-placeholder}"
for fn in "${@:-notify quick ics lights}"; do for f in $fn; do
  extra=()
  # the Siri function reads speech with brain.ts and the app's own quick add parser
  if [ "$f" = quick ]; then extra=(-F "file=@functions/quick/brain.ts;filename=brain.ts;type=application/typescript"
                                  -F "file=@../quickparse.js;filename=quickparse.js;type=application/javascript"); fi
  # the lights function keeps its rules in core.ts
  if [ "$f" = lights ]; then extra=(-F "file=@functions/lights/core.ts;filename=core.ts;type=application/typescript"); fi
  curl -sS --fail-with-body -X POST "$API/functions/deploy?slug=$f" -H "$AUTH" \
    -F "metadata={\"entrypoint_path\":\"index.ts\",\"name\":\"$f\",\"verify_jwt\":false};type=application/json" \
    -F "file=@functions/$f/index.ts;filename=index.ts;type=application/typescript" "${extra[@]}"
  echo
done; done
