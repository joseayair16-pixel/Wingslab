#!/usr/bin/env bash
set -euo pipefail

# Creates only an unnamed, disposable container with a fresh database.
# No volumes, migrations, application configuration, or shared database.
root="$(cd "$(dirname "$0")/.." && pwd)"
container=""
cleanup() {
  if [[ -n "$container" ]]; then
    docker rm -f "$container" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

container="$(docker run -d --rm -p 127.0.0.1::5432 \
  -e POSTGRES_USER=refresh_test -e POSTGRES_PASSWORD=refresh_test \
  -e POSTGRES_DB=refresh_test postgres:16)"
for attempt in {1..60}; do
  if docker exec "$container" pg_isready -U refresh_test -d refresh_test >/dev/null 2>&1; then
    break
  fi
  if [[ "$attempt" == 60 ]]; then
    echo "Disposable PostgreSQL did not become ready" >&2
    exit 1
  fi
  sleep 1
done
port="$(docker port "$container" 5432/tcp | sed -n 's/^127\.0\.0\.1:\([0-9]*\)$/\1/p')"
if [[ -z "$port" ]]; then
  echo "Could not determine isolated PostgreSQL port" >&2
  exit 1
fi
cd "$root/packages/backend"
REFRESH_TEST_DATABASE_URL="postgresql://refresh_test:refresh_test@127.0.0.1:$port/refresh_test?connection_limit=5" \
  npx jest --config jest.refresh-postgres.config.cjs --runInBand
