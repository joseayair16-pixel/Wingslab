#!/usr/bin/env bash
# Disposable integration environment; never reads runtime configuration.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/wingslab-scheduled.XXXXXXXX")"
pg=
redis=
cleanup() {
  for id in "$pg" "$redis"; do
    [[ -z "$id" ]] || docker rm -fv "$id" >/dev/null
  done
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
pg_image="$(docker inspect --format '{{.Image}}' wingslab-2b-postgres-1)"
redis_image="$(docker inspect --format '{{.Image}}' wingslab-2b-redis-1)"
password="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
pg="$(docker run --pull never -d -p 127.0.0.1::5432 \
  -e POSTGRES_USER=qr_claim_test -e POSTGRES_DB=qr_claim_test \
  -e POSTGRES_PASSWORD="$password" "$pg_image")"
redis="$(docker run --pull never -d -p 127.0.0.1::6379 "$redis_image")"
for ((i=0; i<60; i++)); do
  if docker exec "$pg" pg_isready -h 127.0.0.1 -U qr_claim_test -d qr_claim_test >/dev/null &&
     docker exec "$redis" redis-cli ping | grep -qx PONG; then break; fi
  if ((i == 59)); then echo 'No arrancaron los servicios sintéticos.' >&2; exit 1; fi
  sleep 1
done
docker exec "$pg" psql -v ON_ERROR_STOP=1 -U qr_claim_test -d qr_claim_test \
  -c 'CREATE ROLE wingslab_local NOLOGIN' >/dev/null
pg_port="$(docker port "$pg" 5432/tcp)"
redis_port="$(docker port "$redis" 6379/tcp)"
[[ "$pg_port" =~ ^127\.0\.0\.1:[0-9]+$ && "$redis_port" =~ ^127\.0\.0\.1:[0-9]+$ ]]
database="postgresql://qr_claim_test:$password@$pg_port/qr_claim_test"
mkdir "$scratch/migrations"
ln -s "$root/node_modules" "$scratch/node_modules"
cp packages/backend/prisma/schema.prisma "$scratch/schema.prisma"
node -e 'const fs=require("fs"); const p=process.argv[1]; const s=fs.readFileSync(p,"utf8"); fs.writeFileSync(p,s.replace("provider = \"prisma-client-js\"", "provider = \"prisma-client-js\"\n  output = \""+process.argv[2]+"/client\""));' "$scratch/schema.prisma" "$scratch"
cp packages/backend/prisma/migrations/migration_lock.toml "$scratch/migrations/"
for migration in packages/backend/prisma/migrations/*/; do cp -R "${migration%/}" "$scratch/migrations/"; done
cd "$scratch"
env -i PATH="$PATH" HOME="$scratch" CHECKPOINT_DISABLE=1 WINGSLAB_DATABASE_URL="$database" \
  "$root/node_modules/.bin/prisma" migrate deploy --schema "$scratch/schema.prisma"
env -i PATH="$PATH" HOME="$scratch" CHECKPOINT_DISABLE=1 PRISMA_GENERATE_SKIP_AUTOINSTALL=1 WINGSLAB_DATABASE_URL="$database" \
  "$root/node_modules/.bin/prisma" generate --schema "$scratch/schema.prisma"
cd "$root/packages/backend"
env -i PATH="$PATH" HOME="$scratch" WINGSLAB_MODE=test \
  QR_CLAIM_TEST_ENABLE=1 QR_CLAIM_TEST_DATABASE_URL="$database" \
  SCHEDULED_TEST_PRISMA_CLIENT="$scratch/client" \
  QR_AUTH_TEST_REDIS_URL="redis://$redis_port/15" \
  ../../node_modules/.bin/jest --config jest.qr-postgres.config.cjs --runInBand \
  --testMatch '**/scheduled-rejection.postgres.test.ts'
