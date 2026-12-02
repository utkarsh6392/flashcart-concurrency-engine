#!/bin/sh
set -eu

BACKUP_DIR="/backups"
INTERVAL="${BACKUP_INTERVAL_SECONDS:-300}"
RETENTION="${BACKUP_RETENTION_COUNT:-10}"

mkdir -p "$BACKUP_DIR"

echo "[backup] PostgreSQL backup sidecar started (interval=${INTERVAL}s, retention=${RETENTION})"

while true; do
  TIMESTAMP="$(date -u +%Y%m%d_%H%M%S)"
  TARGET_FILE="${BACKUP_DIR}/flashcart_${TIMESTAMP}.sql"
  TMP_FILE="${TARGET_FILE}.tmp"

  echo "[backup] Starting pg_dump at ${TIMESTAMP} UTC"
  if PGPASSWORD="${POSTGRES_PASSWORD}" pg_dump \
    -h "${POSTGRES_HOST}" \
    -p "${POSTGRES_PORT:-5432}" \
    -U "${POSTGRES_USER}" \
    -d "${POSTGRES_DB}" \
    --clean \
    --if-exists \
    --no-owner \
    > "${TMP_FILE}"; then
    mv "${TMP_FILE}" "${TARGET_FILE}"
    echo "[backup] Saved ${TARGET_FILE}"

    # Prune oldest backups beyond retention count
    ls -1t "${BACKUP_DIR}"/flashcart_*.sql 2>/dev/null | tail -n +"$((RETENTION + 1))" | xargs -r rm -f
  else
    rm -f "${TMP_FILE}"
    echo "[backup] pg_dump failed; will retry after ${INTERVAL}s" >&2
  fi

  sleep "${INTERVAL}"
done