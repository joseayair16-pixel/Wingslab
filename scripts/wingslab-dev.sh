#!/usr/bin/env bash
# Local development with hot reload. Only the requested WingsLab app is changed.
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="infrastructure/runtime"
APP="${1:-}"
ACTION="${2:-}"
OPTION="${3:-}"
if [[ $# -gt 3 ]] || [[ -n "$OPTION" && ( "$APP" != "backend" || "$ACTION" != "start" || ( "$OPTION" != "--synthetic-driver-lab" && "$OPTION" != "--local-driver-writers-controlled" && "$OPTION" != "--standard" ) ) ]]; then
  echo "Opción no válida; las opciones de reparto solo se admiten para backend start."
  exit 2
fi
if [[ -z "$APP" || -z "$ACTION" ]]; then
  echo "Usage: $0 {all|customer|restaurant|backend} {start|logs|prod|compile}"
  exit 2
fi
if [[ "$APP" == "all" && "$ACTION" == "start" ]]; then
  for app in backend customer restaurant; do "$0" "$app" start; done
  echo "Desarrollo listo: 3101 / 3102 / 3103. Edita y recarga."
  exit 0
fi
if [[ "$APP" == "backend" && "$ACTION" == "compile" ]]; then
  node node_modules/prisma/build/index.js generate --schema packages/backend/prisma/schema.prisma
  ./node_modules/.bin/tsc -p packages/shared/tsconfig.json
  ./node_modules/.bin/tsc -p packages/backend/tsconfig.json
  ./node_modules/.bin/tsc-alias -p packages/backend/tsconfig.json
  # Single reload signal after every file is written. The dev runner watches
  # this sentinel instead of the dist tree, so it never restarts mid-build.
  node -e "require('node:fs').writeFileSync('packages/backend/dist/.reload', String(Date.now()))"
  echo "Backend dist recompiled; the container restarts automatically."
  exit 0
fi
if [[ "$APP" == "backend" && "$ACTION" == "start" && -z "$OPTION" ]]; then
  # Do not silently close an explicitly enabled delivery mode, nor silently
  # renew its operator authorization. Require an explicit choice instead.
  current_command=$(docker --context desktop-linux inspect --format '{{json .Config.Cmd}}' wingslab-2b-backend-1 2>/dev/null || true)
  case "$current_command" in
    *--synthetic-driver-lab*|*--local-driver-writers-controlled*)
      echo "El backend tiene un modo de reparto local activo; el reinicio normal lo cerraría."
      echo "Para conservarlo, reinicia con su misma opción explícita. Para cerrarlo, usa backend start --standard."
      exit 1
      ;;
  esac
fi
OVERLAY="$BASE/compose.${APP}-dev.yml"
[[ -f "$OVERLAY" ]] || { echo "Unknown app: $APP"; exit 2; }
COMMON_ARGS=(
  --context desktop-linux compose
  -f "$BASE/compose.yml"
  -f "$OVERLAY"
  --project-name wingslab-2b
  --env-file "$BASE/runtime.env"
  --profile approved-2b
  --profile approved-backend
  --profile "approved-${APP}"
)
if [[ "$OPTION" == "--synthetic-driver-lab" ]]; then
  COMMON_ARGS+=(-f "$BASE/compose.backend-qr-dev.yml")
elif [[ "$OPTION" == "--local-driver-writers-controlled" ]]; then
  COMMON_ARGS+=(-f "$BASE/compose.backend-driver-local.yml")
fi
case "$ACTION" in
  start)
    # Host ports (3101-3103) are published only by `edge`, and `--no-deps`
    # below skips postgres/redis/edge. Start the shared services explicitly so
    # the stack is reachable even after Docker or the whole stack was stopped.
    docker "${COMMON_ARGS[@]}" up -d --pull never postgres redis edge
    for _ in $(seq 1 30); do
      not_ready=$(docker --context desktop-linux inspect \
        --format '{{.State.Health.Status}}' \
        wingslab-2b-postgres-1 wingslab-2b-redis-1 2>/dev/null \
        | grep -cv '^healthy$' || true)
      [[ "$not_ready" == "0" ]] && break
      sleep 1
    done
    # Both web dev servers can stay active with the capped heap below.
    docker "${COMMON_ARGS[@]}" up -d --no-deps --pull never --force-recreate "$APP"
    echo "$APP development started — edit source and reload."
    ;;
  logs)
    docker "${COMMON_ARGS[@]}" logs --follow "$APP"
    ;;
  prod)
    docker --context desktop-linux compose \
      -f "$BASE/compose.yml" --project-name wingslab-2b \
      --env-file "$BASE/runtime.env" \
      --profile approved-2b --profile approved-backend --profile "approved-${APP}" \
      up -d --no-deps --pull never --force-recreate "$APP"
    echo "$APP restored to its compiled production image."
    ;;
  *)
    echo "Usage: $0 {customer|restaurant|backend} {start|logs|prod|compile}"
    exit 2
    ;;
esac
