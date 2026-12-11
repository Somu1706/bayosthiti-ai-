#!/usr/bin/env bash
# Offline end-to-end test of the ingestion pipeline against a LOCAL Postgres with pgvector.
# Uses fixtures (tests/fixtures/items.json) and a mock Gemini server.
#   DATABASE_URL=postgres://postgres@localhost:5432/signal_test npm run test:pipeline
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL to a disposable local database}"
case "$DATABASE_URL" in *localhost*|*127.0.0.1*) ;; *) echo "Refusing: DATABASE_URL must be local"; exit 1;; esac

psql "$DATABASE_URL" -qc "drop schema public cascade; create schema public;" >/dev/null
MOCK_PORT=9998 node scripts/mock-gemini.mjs >/dev/null & MOCK=$!
trap 'kill $MOCK 2>/dev/null || true' EXIT
sleep 1

export GEMINI_API_KEY=test GEMINI_BASE_URL=http://localhost:9998/v1beta GEMINI_MODEL=mock \
  SIM_AUTO_MERGE=0.8 SIM_CANDIDATE=0.35 INGEST_FIXTURES=tests/fixtures/items.json
npx tsx scripts/run-ingest.ts test >/dev/null

q() { psql "$DATABASE_URL" -Atc "$1"; }
stories=$(q "select count(*) from stories where merged_into is null")
gpt=$(q "select count(*) from articles a join stories s on s.id = a.story_id where s.primary_url like '%openai.com%'")
noise=$(q "select count(*) from articles where status = 'irrelevant'")
echo "stories=$stories (expect 4)  gpt-6-mini reports=$gpt (expect 5)  filtered=$noise (expect 2)"
[ "$stories" = 4 ] && [ "$gpt" = 5 ] && [ "$noise" = 2 ] && echo PASS || { echo FAIL; exit 1; }

again=$(npx tsx scripts/run-ingest.ts test | grep -c '"itemsNew": 0' || true)
[ "$again" = 1 ] && echo "idempotent: PASS" || { echo "idempotent: FAIL"; exit 1; }
