#!/usr/bin/env bash
# Merge new GMGN wallets, refresh the Hyperliquid stock-perp snapshot, then commit
# data/smart-money.json, data/smart-wallets.json, data/hl-smart.json,
# data/chain-volume.json, data/big-buys.json (when present), data/whale-buys.json (when present) and (when changed) data/gmgn-top-wallets.json and push
# to main using $GH_TOKEN (never stored in .git/config).
set -euo pipefail
cd "$(dirname "$0")"
[ -n "${GH_TOKEN:-}" ] || { echo "GH_TOKEN not set" >&2; exit 1; }
python3 -c "import json;json.load(open('data/smart-money.json'))" || { echo "invalid JSON" >&2; exit 1; }
python3 tools/merge-wallets.py
FILES="data/smart-money.json data/smart-wallets.json"
if [ -f data/gmgn-top-wallets.json ]; then
  python3 - <<'PYCHK' || { echo "invalid data/gmgn-top-wallets.json" >&2; exit 1; }
import json, re
w = json.load(open("data/gmgn-top-wallets.json"))["wallets"]
assert 1 <= len(w) <= 15 and all(re.fullmatch(r"[1-9A-HJ-NP-Za-km-z]{32,44}", x["walletFull"]) for x in w)
PYCHK
  FILES="$FILES data/gmgn-top-wallets.json"
fi
# Hyperliquid xyz stock-perp snapshot. Best-effort: a failed build keeps the
# last good file and does not block the GMGN push.
if python3 tools/build-hl-smart.py && python3 - <<'PYHL'
import json
d = json.load(open("data/hl-smart.json"))
assert d.get("asOfET") and isinstance(d.get("tickers"), list) and d["tickers"]
PYHL
then
  FILES="$FILES data/hl-smart.json"
else
  echo "hl-smart refresh skipped or invalid; not staging a new file" >&2
  if [ -f data/hl-smart.json ] && python3 -c "import json;d=json.load(open('data/hl-smart.json'));assert d.get('tickers')"; then
    FILES="$FILES data/hl-smart.json"
  fi
fi
# Chain Volume (DefiLlama free API, daily data). The builder itself skips the
# refetch when data/chain-volume.json is under 3 hours old. Best-effort.
if python3 tools/build-chain-volume.py && python3 - <<'PYCV'
import json
d = json.load(open("data/chain-volume.json"))
assert d.get("asOfET") and d.get("days") and isinstance(d.get("chains"), list) and d.get("volume")
PYCV
then
  FILES="$FILES data/chain-volume.json"
else
  echo "chain-volume refresh skipped or invalid; not staging a new file" >&2
  if [ -f data/chain-volume.json ] && python3 -c "import json;d=json.load(open('data/chain-volume.json'));assert d.get('days') and d.get('volume')"; then
    FILES="$FILES data/chain-volume.json"
  fi
fi
# Big Buys list (tools/big_buy_alert.py). Committed so it survives box resets;
# entries are never pruned automatically. Only staged when it parses.
if [ -f data/big-buys.json ] && python3 -c "import json;assert isinstance(json.load(open('data/big-buys.json')).get('buys'), list)"; then
  FILES="$FILES data/big-buys.json"
fi
# Token-age registry (written by capture/write_snapshot.py): mint -> creation time,
# for Big Buys mints. Only staged when it parses.
if [ -f data/token-ages.json ] && python3 -c "import json;assert isinstance(json.load(open('data/token-ages.json')).get('tokens'), dict)"; then
  FILES="$FILES data/token-ages.json"
fi
# Whale Flow history (tools/whale_collect.py): public GeckoTerminal large trades
# ($1k+) on Solana trending pools, merged into data/whale-buys.json and pruned to
# the last 24h. Best-effort with a time budget; a failure keeps the last good file
# and never blocks the snapshot push.
if timeout 75 python3 tools/whale_collect.py; then :; else
  echo "whale-buys refresh failed; keeping the last good file" >&2
fi
if [ -f data/whale-buys.json ] && python3 -c "import json;assert isinstance(json.load(open('data/whale-buys.json')).get('trades'), list)"; then
  FILES="$FILES data/whale-buys.json"
fi
# Call log (tools/build_calls.py -> data/calls.json) and smart-money chart data
# (tools/build_smart_chart.py -> data/smart-chart.json). Best-effort with time
# budgets; a failure keeps the last good file and never blocks the snapshot push.
if timeout 240 python3 tools/build_calls.py && python3 -c "import json;assert isinstance(json.load(open('data/calls.json')).get('calls'), list)"; then
  FILES="$FILES data/calls.json"
else
  echo "calls refresh failed; keeping the last good file" >&2
  if [ -f data/calls.json ] && python3 -c "import json;assert isinstance(json.load(open('data/calls.json')).get('calls'), list)"; then
    FILES="$FILES data/calls.json"
  fi
fi
if timeout 120 python3 tools/build_smart_chart.py && python3 -c "import json;assert isinstance(json.load(open('data/smart-chart.json')).get('tokens'), dict)"; then
  FILES="$FILES data/smart-chart.json"
else
  echo "smart-chart refresh failed; keeping the last good file" >&2
  if [ -f data/smart-chart.json ] && python3 -c "import json;assert isinstance(json.load(open('data/smart-chart.json')).get('tokens'), dict)"; then
    FILES="$FILES data/smart-chart.json"
  fi
fi
# Options Flow (tools/build_options_flow.py -> data/options-flow.json, plus the
# rolling baseline in data/options-flow-history.json). Free Yahoo Finance chains
# via yfinance for the Mag 7 + Webull "Options" watchlist. Best-effort with a
# time budget; a failure keeps the last good file and never blocks the push.
if [ -f tools/build_options_flow.py ]; then
  if timeout 280 python3 tools/build_options_flow.py && python3 - <<'PYOF'
import json
d = json.load(open("data/options-flow.json"))
assert d.get("asOfET") and isinstance(d.get("tickers"), list) and d["tickers"]
PYOF
  then
    :
  else
    echo "options-flow refresh failed; keeping the last good file" >&2
  fi
  if [ -f data/options-flow.json ] && python3 -c "import json;assert json.load(open('data/options-flow.json')).get('tickers')"; then
    FILES="$FILES data/options-flow.json"
    [ -f data/options-flow-history.json ] && FILES="$FILES data/options-flow-history.json"
    [ -f data/options-flow-universe.json ] && FILES="$FILES data/options-flow-universe.json"
  fi
fi
AS_OF=$(python3 - <<'PYASOF'
import json
from pathlib import Path
s = json.load(open("data/smart-money.json")).get("asOfET", "unknown")
s = s.strip() if isinstance(s, str) else "unknown"
if "ET" not in s.split() and not s.endswith(" ET") and " ET," not in s:
    s = s + " ET"
hl = Path("data/hl-smart.json")
if hl.exists():
    try:
        h = json.load(open(hl)).get("asOfET") or ""
        if h:
            s = h if "ET" in h else h + " ET"
    except Exception:
        pass
print(s)
PYASOF
)
git config user.name >/dev/null || git config user.name "Randec123"
git config user.email >/dev/null || git config user.email "350354584+Randec123@users.noreply.github.com"
git add $FILES
if git diff --cached --quiet; then echo "No changes to data files"; exit 0; fi
git commit -q -m "Refresh Terminal snapshots (as of ${AS_OF})"
AUTH=$(printf 'x-access-token:%s' "$GH_TOKEN" | base64 -w0)
git -c http.extraheader="AUTHORIZATION: basic ${AUTH}" pull -q --rebase --autostash origin main
git -c http.extraheader="AUTHORIZATION: basic ${AUTH}" push -q origin HEAD:main
echo "Pushed snapshot as of ${AS_OF}"
