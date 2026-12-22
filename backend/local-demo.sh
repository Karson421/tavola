#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
preview_name=${LARDER_PREVIEW_NAME:-larder-preview}
case "$preview_name" in
  [!a-zA-Z0-9]*|*[!a-zA-Z0-9_.-]*) echo "Invalid preview name" >&2; exit 1 ;;
esac
db="${preview_name}-db"
volume="${preview_name}-data"
if [ ! -f .env.larder-db ] && docker volume inspect "$volume" >/dev/null 2>&1; then
  echo "Existing database without its local password. Restore backend/.env.larder-db or choose a fresh LARDER_PREVIEW_NAME." >&2
  exit 1
fi
node preview-data.mjs
if [ ! -f .env.larder-db ]; then openssl rand -hex 32 > .env.larder-db; fi
export POSTGRES_PASSWORD="$(cat .env.larder-db)"
if docker container inspect "$db" >/dev/null 2>&1; then
  docker start "$db"
else
  docker run -d --name "$db" -e POSTGRES_PASSWORD -e POSTGRES_DB=larder_preview -p 127.0.0.1:55432:5432 -v "$volume":/var/lib/postgresql/data postgres:16
fi
for n in $(seq 1 30); do docker exec "$db" pg_isready -U postgres && break; sleep 1; done
export ConnectionStrings__DefaultConnection="Host=localhost;Port=55432;Database=larder_preview;Username=postgres;Password=$POSTGRES_PASSWORD"
export ASPNETCORE_ENVIRONMENT=Development Larder__Preview=true
export Larder__LocalUnlimited="${Larder__LocalUnlimited:-true}"
exec dotnet run --no-launch-profile --urls http://localhost:5050
