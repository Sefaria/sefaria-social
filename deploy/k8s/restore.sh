#!/bin/sh
# Restores a dump of Social's database (deploy/k8s/prod/backup.yaml) into an EMPTY database, all or nothing (spec 102).
# Runs where Postgres's client tools are, the postgres pod for one: docs/runbooks/deploy.md, "The database's backups".
#
#   DATABASE_URL=postgres://… restore.sh <file.dump>
set -eu
dump="${1:?usage: DATABASE_URL=postgres://... restore.sh <file.dump>}"
: "${DATABASE_URL:?DATABASE_URL is required}"
objects=$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atqc "
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\_%'")
if [ "$objects" != 0 ]; then
  echo "x the database is not empty ($objects tables, indexes or sequences); nothing was changed. Fix: create an empty database and restore into that." >&2
  exit 1
fi
pg_restore --dbname="$DATABASE_URL" --no-owner --no-privileges --exit-on-error --single-transaction "$dump"
echo "restore: done"
