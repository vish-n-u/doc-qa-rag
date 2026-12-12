#!/bin/sh
# Runs once, when the database volume is first created, as the Postgres superuser.
#
# Three roles, none of them superuser and none able to bypass row-level security:
#   app_owner  owns the tables and runs migrations. The app never connects as it.
#   app_auth   used only by Better Auth, for the sign-in tables.
#   app_user   used by the API and worker for user data. Row-level security applies,
#              because it is neither the tables' owner nor a superuser.
#
# Two databases with the same setup: docqa (the app) and docqa_test (automated
# tests, so they never touch real data or race the running worker).
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v owner_pw="$APP_OWNER_PASSWORD" \
  -v auth_pw="$APP_AUTH_PASSWORD" \
  -v user_pw="$APP_USER_PASSWORD" <<'EOSQL'
CREATE ROLE app_owner LOGIN PASSWORD :'owner_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE app_auth  LOGIN PASSWORD :'auth_pw'  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE app_user  LOGIN PASSWORD :'user_pw'  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE DATABASE docqa_test;
EOSQL

for db in "$POSTGRES_DB" docqa_test; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" <<'EOSQL'
-- Only app_owner may create tables. The other roles get access table by table, in migrations.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO app_owner;
GRANT USAGE ON SCHEMA public TO app_auth, app_user;

-- pgvector needs superuser to install, so it is created here rather than in a migration.
CREATE EXTENSION IF NOT EXISTS vector;
EOSQL
done
