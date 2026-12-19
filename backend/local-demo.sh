#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
node preview-data.mjs
if [ ! -f .env.larder-db ]; then openssl rand -hex 32 > .env.larder-db; fi
export POSTGRES_PASSWORD="$(cat .env.larder-db)"
if docker container inspect larder-preview-db >/dev/null 2>&1; then
  docker start larder-preview-db
else
  docker run -d --name larder-preview-db -e POSTGRES_PASSWORD -e POSTGRES_DB=larder_preview -p 127.0.0.1:55432:5432 -v larder-preview-data:/var/lib/postgresql/data postgres:16
fi
for n in $(seq 1 30); do docker exec larder-preview-db pg_isready -U postgres && break; sleep 1; done
export ConnectionStrings__DefaultConnection="Host=localhost;Port=55432;Database=larder_preview;Username=postgres;Password=$POSTGRES_PASSWORD"
export ASPNETCORE_ENVIRONMENT=Development Larder__Preview=true
export Larder__LocalUnlimited="${Larder__LocalUnlimited:-true}"
exec dotnet run --no-launch-profile --urls http://localhost:5050
