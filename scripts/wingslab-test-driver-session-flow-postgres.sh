#!/usr/bin/env bash
set -euo pipefail

# Dedicated, empty PostgreSQL only. The test independently validates its identity.
# No inherited application environment, shared database, Redis or real notifications.
root="$(cd "$(dirname "$0")/.." && pwd)"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/wingslab-driver-session-flow.XXXXXXXX")"
container=""
cleanup() {
  if [[ -n "$container" ]]; then docker rm -fv "$container" >/dev/null 2>&1 || true; fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# The test contract requires a passwordless URL. Trust is confined to this
# disposable instance, published only on a randomly assigned loopback port.
container="$(docker run --pull never -d --rm -p 127.0.0.1::5432 \
  -e POSTGRES_USER=driver_http_test -e POSTGRES_DB=driver_http_test \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16)"
for attempt in {1..60}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U driver_http_test -d driver_http_test >/dev/null 2>&1; then break; fi
  if [[ "$attempt" == 60 ]]; then echo "Disposable PostgreSQL did not become ready" >&2; exit 1; fi
  sleep 1
done
port="$(docker port "$container" 5432/tcp | sed -n 's/^127\.0\.0\.1:\([0-9]*\)$/\1/p')"
if [[ -z "$port" ]]; then echo "Could not determine isolated PostgreSQL port" >&2; exit 1; fi
database="postgresql://driver_http_test@127.0.0.1:$port/driver_http_test"

# The real migration chain includes grants to this otherwise unused role.
docker exec "$container" psql -v ON_ERROR_STOP=1 -U driver_http_test -d driver_http_test \
  -c 'CREATE ROLE wingslab_local NOLOGIN' >/dev/null
cp "$root/packages/backend/prisma/schema.prisma" "$scratch/schema.prisma"
cp -R "$root/packages/backend/prisma/migrations" "$scratch/migrations"
cd "$scratch"
env -i PATH="$PATH" HOME="$scratch" CHECKPOINT_DISABLE=1 WINGSLAB_DATABASE_URL="$database" \
  "$root/node_modules/.bin/prisma" migrate deploy --schema "$scratch/schema.prisma"

cd "$root/packages/backend"
env -i PATH="$PATH" HOME="$scratch" WINGSLAB_MODE=test \
  DRIVER_HTTP_TEST_ENABLE=1 DRIVER_HTTP_TEST_DATABASE_URL="$database" \
  ../../node_modules/.bin/jest --config jest.driver-session-flow-postgres.config.cjs --runInBand
