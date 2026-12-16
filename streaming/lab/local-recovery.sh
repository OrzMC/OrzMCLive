#!/usr/bin/env bash
set -uo pipefail
PORT=19354
URL="rtmp://127.0.0.1:${PORT}/live/probe"
OUT=/tmp/supervisor-recovery2.jsonl
rm -f "$OUT"

ffmpeg -hide_banner -loglevel error -listen 1 -i "$URL" -f null - 2>/dev/null &
L1=$!
sleep 1

BROADCAST_INGEST_URL="$URL" timeout 120 node streaming/broadcast/src/cli.js --supervise \
  --capture lavfi --audio lavfi --max-runtime 6 --max-restarts 8 --out "$OUT" \
  > /tmp/recovery2-stdout.jsonl 2>/tmp/recovery2-stderr.txt &
SUP=$!

sleep 3
echo "[test] receiver down"
kill "$L1" 2>/dev/null
sleep 8
echo "[test] receiver back"
ffmpeg -hide_banner -loglevel error -listen 1 -i "$URL" -f null - 2>/dev/null &
L2=$!

wait "$SUP"; CODE=$?
kill "$L2" 2>/dev/null
echo "supervisor exit=$CODE"
echo "--- event sequence ---"
grep -o '"event":"[a-z-]*"' "$OUT" | uniq -c
echo "--- verdicts ---"
grep -o '"status":"[a-z-]*"' "$OUT" | sort | uniq -c
echo "--- ok samples after first restart ---"
awk '/"event":"restart-scheduled"/{seen=1} seen && /"status":"ok"/{c++} END{print c+0}' "$OUT"
echo "--- restart events ---"
grep -o '"event":"restart-scheduled"[^}]*' "$OUT" | head -4
echo "--- stderr ---"
tail -2 /tmp/recovery2-stderr.txt
