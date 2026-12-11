#!/usr/bin/env python3
"""Smart-money chart data for the WickHound Terminal -> data/smart-chart.json.

Built only from the hourly GMGN Smart Inflow captures already on disk
(captures/*/inflow-api.json and inflow-api-24h.json). No network calls.

A wallet counts as "smart" when GMGN tagged it smart_degen, app_smart_money,
launchpad_smart or pump_smart, and it is not tagged sandwich_bot, wash_trader,
arbitrager or any bot/sniper/bundler tag. Wallets on our tracked lists
(data/gmgn-top-wallets.json, data/smart-wallets.json walletFull) also count.

Each wallet row on a card is that wallet's activity in the board window
(1h, or 24h on the overnight board):
  buy USD  = (amount_total + net_inflow) / 2
  sell USD = (amount_total - net_inflow) / 2
  balance  = tokens the wallet held when the board was captured
  timestamp = time of the wallet's last trade in the window

Per token:
  markers  one per smart-wallet row per capture: [ts, side, walletIdx, usd, mc]
           side 1 = bought only, -1 = sold only, 2 = bought and sold in window
  wallets  latest known state of each smart wallet seen on the token:
           [walletIdx, balanceTokens, balanceUsd, avgEntryPrice, entryBasis,
            boughtUsd, soldUsd, firstSeenTs, lastSeenTs, holding(0/1), tags]
           avgEntryPrice: from windows where the wallet only bought
           (buy USD / tokens received); otherwise, if it is a net buyer,
           net USD in / net tokens (approx). Null when neither is known.

Included tokens: smart-wallet rows seen in the last KEEP_DAYS days, plus every
token in data/calls.json. Older tokens drop out to keep the file small.

Usage (repo root):  python3 tools/build_smart_chart.py
"""
from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
REPO = Path(__file__).resolve().parents[1]
DATA = REPO / "data"
CAPTURES = REPO / "captures"
OUT = DATA / "smart-chart.json"
KEEP_DAYS = 7
SMART = {"smart_degen", "app_smart_money", "launchpad_smart", "pump_smart"}
BAD = {"sandwich_bot", "wash_trader", "arbitrager"}
MAX_MARKERS = 80


def fnum(v):
    try:
        f = float(v)
        return f if f == f else 0.0
    except (TypeError, ValueError):
        return 0.0


def folder_ts(name):
    try:
        return datetime.strptime(name, "%Y-%m-%d-%H%M").replace(tzinfo=ET).timestamp()
    except ValueError:
        return None


def tracked_set():
    out = set()
    for fn, key in (("gmgn-top-wallets.json", "wallets"), ("smart-wallets.json", "wallets")):
        p = DATA / fn
        if not p.exists():
            continue
        try:
            for w in json.loads(p.read_text()).get(key) or []:
                if w.get("walletFull"):
                    out.add(w["walletFull"])
        except Exception:
            pass
    return out


def is_smart(w, tracked):
    tags = set(w.get("tags") or [])
    if tags & BAD or any(k in t for t in tags for k in ("bot", "snip", "bundl")):
        return False
    return bool(tags & SMART) or w.get("wallet_address") in tracked


def main():
    tracked = tracked_set()
    folders = sorted(p for p in CAPTURES.iterdir() if p.is_dir() and folder_ts(p.name)) if CAPTURES.is_dir() else []
    if not folders:
        print("no captures; leaving existing file", file=sys.stderr)
        return
    newest = folder_ts(folders[-1].name)
    call_mints = set()
    try:
        call_mints = {c["mint"] for c in json.loads((DATA / "calls.json").read_text()).get("calls", [])}
    except Exception:
        pass

    tokens: dict[str, dict] = {}
    seen_rows: set = set()
    for folder in folders:
        fts = folder_ts(folder.name)
        for fn, window in (("inflow-api.json", "1h"), ("inflow-api-24h.json", "24h")):
            p = folder / fn
            if not p.exists():
                continue
            try:
                cards = json.loads(p.read_text())["data"]["cards"]
            except Exception:
                continue
            for c in cards:
                mint = c.get("address")
                if not mint:
                    continue
                px = fnum(c.get("price"))
                mc = fnum(c.get("market_cap"))
                supply = fnum(c.get("total_supply"))
                for w in c.get("wallets") or []:
                    if not is_smart(w, tracked):
                        continue
                    addr = w.get("wallet_address")
                    if not addr:
                        continue
                    ts = int(fnum(w.get("timestamp")) or fts)
                    buys = int(w.get("buys") or 0)
                    sells = int(w.get("sells") or 0)
                    key = (mint, addr, ts, buys, sells)
                    if key in seen_rows:
                        continue
                    seen_rows.add(key)
                    tot = fnum(w.get("amount_total"))
                    net = fnum(w.get("net_inflow"))
                    buy_usd = max(0.0, (tot + net) / 2)
                    sell_usd = max(0.0, (tot - net) / 2)
                    bal = fnum(w.get("balance"))
                    net_amt = fnum(w.get("net_amount"))
                    t = tokens.setdefault(mint, {"symbol": c.get("symbol") or "", "rows": [], "last": None})
                    if c.get("symbol"):
                        t["symbol"] = c["symbol"]
                    t["rows"].append({
                        "w": addr, "ts": ts, "fts": fts, "buys": buys, "sells": sells,
                        "buyUsd": buy_usd, "sellUsd": sell_usd, "bal": bal, "netAmt": net_amt,
                        "net": net, "px": px, "mc": mc, "tags": sorted(set(w.get("tags") or []) & SMART),
                        "tracked": addr in tracked,
                    })
                if mint in tokens and px > 0:
                    t = tokens[mint]
                    if t["last"] is None or fts >= t["last"]["fts"]:
                        t["last"] = {"fts": fts, "px": px, "mc": mc, "supply": supply}

    out_tokens = {}
    wallets_index: dict[str, int] = {}
    wallets_list: list[str] = []

    def widx(a):
        if a not in wallets_index:
            wallets_index[a] = len(wallets_list)
            wallets_list.append(a)
        return wallets_index[a]

    for mint, t in tokens.items():
        rows = sorted(t["rows"], key=lambda r: r["ts"])
        if not rows:
            continue
        last_seen = max(r["fts"] for r in rows)
        if mint not in call_mints and newest - last_seen > KEEP_DAYS * 86400:
            continue
        last = t["last"] or {}
        px_now = last.get("px") or rows[-1]["px"]
        supply = last.get("supply") or 0
        by_wallet: dict[str, list] = {}
        for r in rows:
            by_wallet.setdefault(r["w"], []).append(r)
        markers = []
        wrows = []
        for addr, rs in by_wallet.items():
            wi = widx(addr)
            for r in rs:
                if r["buys"] > 0 and r["sells"] == 0:
                    side, usd = 1, r["buyUsd"]
                elif r["sells"] > 0 and r["buys"] == 0:
                    side, usd = -1, r["sellUsd"]
                else:
                    side, usd = 2, r["buyUsd"] + r["sellUsd"]
                markers.append([int(r["ts"]), side, wi, round(usd), round(r["mc"]) if r["mc"] else None])
            last_r = max(rs, key=lambda r: r["fts"])
            bal = last_r["bal"]
            buy_only = [r for r in rs if r["buys"] > 0 and r["sells"] == 0 and r["netAmt"] > 0 and r["buyUsd"] > 0]
            entry = None
            basis = None
            if buy_only:
                tok_amt = sum(r["netAmt"] for r in buy_only)
                usd = sum(r["buyUsd"] for r in buy_only)
                if tok_amt > 0:
                    entry, basis = usd / tok_amt, "buy-only windows"
            if entry is None:
                net_usd = sum(r["net"] for r in rs)
                net_tok = sum(r["netAmt"] for r in rs if r["net"] > 0)
                if net_usd > 0 and net_tok > 0 and bal > 0:
                    entry, basis = net_usd / net_tok, "approx: net USD / net tokens"
            holding = bal > 0 and (bal * (px_now or 0)) >= 1.0
            tags = sorted({tg for r in rs for tg in r["tags"]})
            if any(r["tracked"] for r in rs):
                tags.append("tracked")
            wrows.append([
                wi, float(f"{bal:.6g}"), round(bal * (px_now or 0), 2),
                float(f"{entry:.6g}") if entry else None, basis,
                round(sum(r["buyUsd"] for r in rs)), round(sum(r["sellUsd"] for r in rs)),
                int(min(r["ts"] for r in rs)), int(max(r["ts"] for r in rs)),
                1 if holding else 0, tags,
            ])
        markers.sort(key=lambda m: m[0])
        markers = markers[-MAX_MARKERS:]
        wrows.sort(key=lambda r: (-r[9], -(r[2] or 0)))
        # smart-money average entry: holding wallets weighted by current position USD
        held = [r for r in wrows if r[9] and r[3]]
        avg = None
        if held:
            wsum = sum(r[2] or 0 for r in held)
            avg = (sum(r[3] * (r[2] or 0) for r in held) / wsum) if wsum > 0 else sum(r[3] for r in held) / len(held)
        out_tokens[mint] = {
            "s": t["symbol"],
            "asOfTs": int(last.get("fts") or last_seen),
            "px": px_now,
            "mc": last.get("mc"),
            "supply": supply or None,
            "avgEntryPx": float(f"{avg:.6g}") if avg else None,
            "avgEntryMc": round(avg * supply) if avg and supply else None,
            "holdingCount": sum(1 for r in wrows if r[9]),
            "walletCount": len(wrows),
            "w": wrows,
            "m": markers,
        }

    out = {
        "version": 1,
        "updatedISO": datetime.now(ET).isoformat(timespec="seconds"),
        "updatedET": datetime.fromtimestamp(newest, ET).strftime("%-I:%M %p ET, %b %-d, %Y"),
        "source": "Hourly GMGN Smart Inflow captures (1h board, plus the 24h overnight board). Snapshot, not live.",
        "smartRule": "GMGN tags smart_degen / app_smart_money / launchpad_smart / pump_smart, excluding sandwich_bot, wash_trader, arbitrager and bot/sniper/bundler tags; plus wallets on the tracked lists.",
        "keepDays": KEEP_DAYS,
        "walletFields": ["walletIdx", "balanceTokens", "balanceUsd", "avgEntryPrice", "entryBasis", "boughtUsd", "soldUsd", "firstSeenTs", "lastSeenTs", "holding", "tags"],
        "markerFields": ["ts", "side (1 buy, -1 sell, 2 both)", "walletIdx", "usd", "mc"],
        "wallets": wallets_list,
        "tokens": out_tokens,
    }
    tmp = OUT.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False) + "\n")
    tmp.replace(OUT)
    print(f"wrote {OUT.relative_to(REPO)}: {len(out_tokens)} tokens, {len(wallets_list)} smart wallets, {OUT.stat().st_size // 1024} KB", file=sys.stderr)


if __name__ == "__main__":
    main()
