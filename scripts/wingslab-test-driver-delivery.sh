#!/usr/bin/env bash
# Synthetic integration test. Never connects to the shared database or Redis.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
mode="${1:-login}"
if [[ "$#" -gt 1 || ( "$mode" != login && "$mode" != assignment && "$mode" != reassignment-http ) ]]; then
  echo 'Uso: bash scripts/wingslab-test-driver-delivery.sh [login|assignment|reassignment-http]' >&2
  exit 2
fi
scratch="$(mktemp -d "${TMPDIR:-/tmp}/wingslab-driver.XXXXXXXX")"
pg=
redis=
cleanup() {
  local id
  for id in "$pg" "$redis"; do
    [[ -z "$id" ]] || docker rm -fv "$id" >/dev/null
  done
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Read only image IDs, not runtime configuration or credentials.
pg_image="$(docker inspect --format '{{.Image}}' wingslab-2b-postgres-1)"
if [[ "$mode" == login ]]; then
  redis_image="$(docker inspect --format '{{.Image}}' wingslab-2b-redis-1)"
fi
password="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
pg="$(docker run --pull never -d -p 127.0.0.1::5432 \
  -e POSTGRES_USER=qr_claim_test -e POSTGRES_DB=qr_claim_test \
  -e POSTGRES_PASSWORD="$password" "$pg_image")"
if [[ "$mode" == login ]]; then
  redis="$(docker run --pull never -d -p 127.0.0.1::6379 "$redis_image")"
fi
for ((i=0; i<60; i++)); do
  if docker exec "$pg" pg_isready -h 127.0.0.1 -U qr_claim_test -d qr_claim_test >/dev/null &&
     { [[ "$mode" != login ]] || docker exec "$redis" redis-cli ping | grep -qx PONG; }; then
    break
  fi
  if ((i == 59)); then echo 'No arrancaron los servicios sintéticos.' >&2; exit 1; fi
  sleep 1
done
docker exec "$pg" psql -v ON_ERROR_STOP=1 -U qr_claim_test -d qr_claim_test \
  -c 'CREATE ROLE wingslab_local NOLOGIN' >/dev/null
pg_port="$(docker port "$pg" 5432/tcp)"
[[ "$pg_port" =~ ^127\.0\.0\.1:[0-9]+$ ]]
database="postgresql://qr_claim_test:$password@$pg_port/qr_claim_test"

mkdir "$scratch/migrations"
cp packages/backend/prisma/schema.prisma "$scratch/schema.prisma"
cp packages/backend/prisma/migrations/migration_lock.toml "$scratch/migrations/"
for migration in packages/backend/prisma/migrations/*/; do
  case "$(basename "$migration")" in
    202611*|20261202000000_qr_delivery_claim|20261203000000_user_email_nullable|20261205000000_delivery_confirmation_audit|20261207000000_qr_claim_version|20261208000000_qr_claim_reassignment|20261209000000_qr_reassignment_audit|20261210000000_driver_account_sessions|20261211000000_driver_session_token_history|20261212000000_driver_history_index|20261213000000_delivery_release_audit|20261214000000_delivery_account_only_barrier)
      cp -R "${migration%/}" "$scratch/migrations/" ;;
  esac
done
cd "$scratch"
env -i PATH="$PATH" HOME="$scratch" CHECKPOINT_DISABLE=1 WINGSLAB_DATABASE_URL="$database" \
  "$root/node_modules/.bin/prisma" migrate deploy --schema "$scratch/schema.prisma"

cd "$root/packages/backend"
if [[ "$mode" == assignment ]]; then
  env -i PATH="$PATH" HOME="$scratch" WINGSLAB_MODE=test \
    QR_CLAIM_TEST_ENABLE=1 QR_CLAIM_TEST_DATABASE_URL="$database" \
    ../../node_modules/.bin/jest --config jest.qr-postgres.config.cjs --runInBand
  exit
fi
if [[ "$mode" == reassignment-http ]]; then
  env -i PATH="$PATH" HOME="$scratch" WINGSLAB_MODE=test \
    QR_CLAIM_TEST_ENABLE=1 QR_CLAIM_TEST_DATABASE_URL="$database" \
    ../../node_modules/.bin/jest --config jest.qr-postgres.config.cjs --runInBand \
    --testMatch '**/restaurant-reassignment-http.postgres.test.ts'
  exit
fi
redis_port="$(docker port "$redis" 6379/tcp)"
[[ "$redis_port" =~ ^127\.0\.0\.1:[0-9]+$ ]]
env -i PATH="$PATH" HOME="$scratch" WINGSLAB_MODE=test \
  QR_CLAIM_TEST_ENABLE=1 QR_CLAIM_TEST_DATABASE_URL="$database" \
  QR_AUTH_TEST_REDIS_URL="redis://$redis_port/15" \
  ../../node_modules/.bin/jest --config jest.qr-postgres.config.cjs --runInBand \
  --testMatch '**/driver-delivery-login.postgres.test.ts'
