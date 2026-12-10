#!/usr/bin/env python3
"""Server-side Whale Flow collector for WickHound Terminal.

Pulls the same public GeckoTerminal data the Whale Flow tab uses in the browser:
  pools  = Solana trending pools, 5m list first, then the 24h list (the tab's
           default Solana scope), top WHALE_MAX_POOLS, plus pools that were in
           that top list on earlier runs in the last 24h (a pool that trended
           and dropped between hourly runs is still checked).
  trades = /networks/solana/pools/<pool>/trades?trade_volume_in_usd_greater_than=1000
           (the tab's default min size). With the $1k floor, GeckoTerminal's
           300-trade response usually reaches back many hours, so an hourly run
           does not miss large trades.

Keeps buys and sells >= $1,000 from the last 24h, de-duplicated by
net:tx_hash:kind:pool (the same key app.js uses), newest first, merged into
data/whale-buys.json. Written atomically (temp file in the same folder).
Best-effort: source failures keep the previous file; always exits 0.

Usage: python3 tools/whale_collect.py [--dry-run] [--budget 50]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "data" / "whale-buys.json"
GT = "https://api.geckoterminal.com/api/v2"
ET = ZoneInfo("America/New_York")
WHALE_MAX_POOLS = 10          # same as app.js
MIN_USD = 1000.0              # default min size on the Whale Flow tab
WINDOW_S = 24 * 3600
MAX_POOLS_PER_RUN = 30
KEEP = 5000
GAP_S = 1.1                   # spacing between GeckoTerminal calls


def log(msg: str) -> None:
    print(f"[whale_collect] {msg}", file=sys.stderr)


class Client:
    def __init__(self, budget_s: float):
        self.deadline = time.monotonic() + budget_s
        self.last = 0.0
        self.calls = 0
        self.errors: list[str] = []

    def time_left(self) -> float:
        return self.deadline - time.monotonic()

    def get(self, url: str):
        for attempt in range(3):
            if self.time_left() < 5:
                self.errors.append("time budget exhausted")
                return None
            wait = GAP_S - (time.monotonic() - self.last)
            if wait > 0:
                time.sleep(wait)
            self.last = time.monotonic()
            self.calls += 1
            req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "wickhound-whale-collect/1"})
            try:
                with urllib.request.urlopen(req, timeout=15) as r:
                    return json.load(r)
            except urllib.error.HTTPError as e:
                if e.code == 429:
                    time.sleep(4 * (attempt + 1))
                    continue
                self.errors.append(f"HTTP {e.code} {url.split('?')[0][-60:]}")
                return None
            except Exception as e:  # network, timeout, bad json
                self.errors.append(f"{type(e).__name__} {url.split('?')[0][-60:]}")
                time.sleep(1)
        self.errors.append(f"gave up {url.split('?')[0][-60:]}")
        return None


def fnum(v):
    try:
        n = float(v)
        return n if n == n else None
    except (TypeError, ValueError):
        return None


def iso_ms(s) -> float:
    if not s:
        return 0.0
    try:
        return datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


def chain_label(network: str) -> str:
    if network == "solana":
        return "Solana"
    if network in ("ethereum", "eth"):
        return "Ethereum"
    if network == "bsc":
        return "BSC"
    return network[:1].upper() + network[1:]


def parse_pools(data: dict) -> list[dict]:
    inc = {x.get("id"): x for x in (data.get("included") or [])}
    out = []
    for p in data.get("data") or []:
        a = p.get("attributes") or {}
        rel = p.get("relationships") or {}
        base_id = ((rel.get("base_token") or {}).get("data") or {}).get("id")
        base = (inc.get(base_id) or {}).get("attributes") or {}
        network = str(p.get("id") or "solana").split("_")[0] or "solana"
        address = base.get("address") or ""
        name = base.get("name") or str(a.get("name") or "").split(" / ")[0]
        symbol = (base.get("symbol") or str(a.get("name") or "").split(" / ")[0]).upper()
        if not a.get("address") or not address:
            continue
        out.append({
            "net": network, "pool": a["address"], "address": address, "symbol": symbol, "name": name,
            "createdAt": a.get("pool_created_at"), "mc": fnum(a.get("market_cap_usd")), "fdv": fnum(a.get("fdv_usd")),
        })
    return out


def load_db() -> dict:
    if not OUT.is_file():
        return {"version": 1, "trades": [], "pools": []}
    try:
        d = json.loads(OUT.read_text())
        if isinstance(d, dict) and isinstance(d.get("trades"), list):
            d.setdefault("pools", [])
            return d
    except (OSError, json.JSONDecodeError) as e:
        log(f"existing {OUT.name} unreadable ({e}); keeping it untouched")
        raise SystemExit(0)
    return {"version": 1, "trades": [], "pools": []}


def atomic_write(path: Path, payload: dict) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(payload, indent=1, ensure_ascii=False) + "\n")
    json.loads(tmp.read_text())
    os.replace(tmp, path)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--budget", type=float, default=50.0, help="seconds before no new requests are started")
    args = ap.parse_args()

    now = time.time()
    cutoff = now - WINDOW_S
    db = load_db()
    old_trades = [t for t in db.get("trades", []) if isinstance(t, dict) and t.get("key")]
    client = Client(args.budget)

    q = "include=base_token,quote_token,dex"
    five = parse_pools(client.get(f"{GT}/networks/solana/trending_pools?duration=5m&{q}") or {})
    day = parse_pools(client.get(f"{GT}/networks/solana/trending_pools?{q}") or {})

    # Same ordering as whalePools() in app.js: 5m top list first, then 24h list.
    current: list[dict] = []
    seen = set()
    for p in five[:WHALE_MAX_POOLS] + day + five:
        if p["pool"] in seen:
            continue
        seen.add(p["pool"])
        current.append(p)
        if len(current) >= WHALE_MAX_POOLS:
            break
    for p in current:
        p["lastTopTs"] = now

    # Pools that were in the top list on earlier runs (last 24h), most recent first.
    remembered = [p for p in db.get("pools", []) if isinstance(p, dict) and p.get("pool")
                  and float(p.get("lastTopTs") or 0) >= cutoff and p["pool"] not in seen]
    remembered.sort(key=lambda p: -float(p.get("lastTopTs") or 0))
    scan = (current + remembered)[:MAX_POOLS_PER_RUN]

    by_key = {t["key"]: t for t in old_trades}
    added = 0
    scanned = 0
    for p in scan:
        if client.time_left() < 5:
            log("time budget reached; stopping pool scan")
            break
        data = client.get(f"{GT}/networks/solana/pools/{p['pool']}/trades?trade_volume_in_usd_greater_than={int(MIN_USD)}")
        if data is None:
            continue
        scanned += 1
        for t in data.get("data") or []:
            a = t.get("attributes") or {}
            usd = fnum(a.get("volume_in_usd"))
            if usd is None or usd < MIN_USD or not a.get("tx_hash"):
                continue
            ts = iso_ms(a.get("block_timestamp"))
            if ts < cutoff:
                continue
            kind = "sell" if a.get("kind") == "sell" else "buy"
            net = p["net"]
            key = f"{net}:{a['tx_hash']}:{a.get('kind')}:{p['pool']}"
            if key in by_key:
                continue
            by_key[key] = {
                "key": key, "t": a.get("block_timestamp"), "side": kind, "usd": usd,
                "wallet": a.get("tx_from_address") or "", "tx": a["tx_hash"], "net": net, "network": net,
                "symbol": p.get("symbol"), "name": p.get("name"), "address": p.get("address"), "pool": p["pool"],
                "chainLabel": chain_label(net),
                "price": fnum(a.get("price_from_in_usd") if kind == "sell" else a.get("price_to_in_usd")),
                "mc": p.get("mc"), "fdv": p.get("fdv"), "smart": None, "smartTag": None,
                "src": "hourly",
                # Pool creation time (GeckoTerminal pool_created_at), for the token-age label.
                "createdAt": p.get("createdAt"),
            }
            added += 1

    trades = [t for t in by_key.values() if iso_ms(t.get("t")) >= cutoff]
    pool_created = {}
    for p in list(db.get("pools", [])) + list(current):
        if isinstance(p, dict) and p.get("pool") and p.get("createdAt"):
            pool_created[p["pool"]] = p["createdAt"]
    for t in trades:
        if not t.get("createdAt") and pool_created.get(t.get("pool")):
            t["createdAt"] = pool_created[t.get("pool")]
    trades.sort(key=lambda t: -iso_ms(t.get("t")))
    trades = trades[:KEEP]

    pools_keep = {p["pool"]: p for p in current}
    for p in remembered:
        pools_keep.setdefault(p["pool"], p)
    pool_rows = sorted(pools_keep.values(), key=lambda p: -float(p.get("lastTopTs") or 0))

    nowdt = datetime.now(ET)
    out = {
        "version": 1,
        "updatedISO": nowdt.isoformat(timespec="seconds"),
        "updatedET": nowdt.strftime("%-I:%M %p ET, %b %-d, %Y"),
        "source": "GeckoTerminal public pool trades (Solana trending pools, same feed as the Whale Flow tab)",
        "minUsd": MIN_USD,
        "windowHours": 24,
        "poolsScanned": scanned,
        "poolsInTopList": len(current),
        "sourceErrors": client.errors[:10],
        "trades": trades,
        "pools": pool_rows,
    }
    buys = sum(1 for t in trades if t.get("side") == "buy")
    log(f"scanned {scanned}/{len(scan)} pools in {client.calls} calls; {added} new; "
        f"{len(trades)} trades in last 24h ({buys} buys); errors={len(client.errors)}")
    if args.dry_run:
        return 0
    if scanned == 0 and not old_trades:
        log("nothing scanned and no previous data; not writing")
        return 0
    if scanned == 0:
        # All sources failed: keep the previous file exactly as it was.
        log("no pool scanned successfully; previous whale-buys.json kept")
        return 0
    atomic_write(OUT, out)
    log(f"wrote {OUT.relative_to(REPO)}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except SystemExit:
        raise
    except Exception as e:  # never break the hourly push
        log(f"unexpected error: {type(e).__name__}: {e}")
        sys.exit(0)
