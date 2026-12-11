#!/usr/bin/env bash
set -euo pipefail

# Only this fresh, disposable container is addressed; no app configuration,
# shared DB, data or notifications. Anonymous Docker volumes are removed by --rm.
root="$(cd "$(dirname "$0")/.." && pwd)"
container=""
cleanup() {
  if [[ -n "$container" ]]; then docker rm -f "$container" >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

container="$(docker run -d --rm -p 127.0.0.1::5432 \
  -e POSTGRES_USER=driver_session_test -e POSTGRES_HOST_AUTH_METHOD=trust \
  -e POSTGRES_DB=driver_session_test postgres:16)"
for attempt in {1..60}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U driver_session_test -d driver_session_test >/dev/null 2>&1; then break; fi
  if [[ "$attempt" == 60 ]]; then echo "Disposable PostgreSQL did not become ready" >&2; exit 1; fi
  sleep 1
done
port="$(docker port "$container" 5432/tcp | sed -n 's/^127\.0\.0\.1:\([0-9]*\)$/\1/p')"
if [[ -z "$port" ]]; then echo "Could not determine isolated PostgreSQL port" >&2; exit 1; fi
cd "$root/packages/backend"
env -i PATH="$PATH" HOME="${HOME}" \
  DRIVER_SESSION_TEST_ENABLE=1 \
  DRIVER_SESSION_TEST_DATABASE_URL="postgresql://driver_session_test@127.0.0.1:$port/driver_session_test" \
  ../../node_modules/.bin/jest --config jest.driver-session-postgres.config.cjs --runInBand
