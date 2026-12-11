#!/usr/bin/env bash
set -euo pipefail
# Dedicated container; no application DB, volumes, environment or credentials.
root="$(cd "$(dirname "$0")/.." && pwd)"
container=""
cleanup() {
  if [[ -n "$container" ]]; then
    docker rm -f "$container" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
container="$(docker run -d --rm -p 127.0.0.1::5432 \
  -e POSTGRES_USER=push_fence_test -e POSTGRES_PASSWORD=push_fence_test \
  -e POSTGRES_DB=push_fence_test postgres:16)"
for attempt in {1..60}; do
  if docker exec "$container" pg_isready -U push_fence_test -d push_fence_test >/dev/null 2>&1; then break; fi
  if [[ "$attempt" == 60 ]]; then echo "Disposable PostgreSQL did not become ready" >&2; exit 1; fi
  sleep 1
done
port="$(docker port "$container" 5432/tcp | sed -n 's/^127\.0\.0\.1:\([0-9]*\)$/\1/p')"
if [[ -z "$port" ]]; then echo "Could not determine isolated PostgreSQL port" >&2; exit 1; fi
cd "$root/packages/backend"
PUSH_FENCE_TEST_DATABASE_URL="postgresql://push_fence_test:push_fence_test@127.0.0.1:$port/push_fence_test?connection_limit=8" \
  npx jest --config jest.refresh-postgres.config.cjs --testMatch '**/push-registration-fence.postgres.test.ts' --runInBand
