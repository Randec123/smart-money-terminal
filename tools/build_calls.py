#!/usr/bin/env python3
"""Call log builder for the WickHound Terminal "Calls" tab -> data/calls.json.

Every alert we keep a record of becomes a "call": its time, the token's market
cap at the call, and how it did afterwards (since-call multiple, peak multiple,
hit 2x).

Sources (all already on disk; nothing here sends alerts):
  * Smart-cluster alerts   data/smart-cluster-state.json  (alerts[].iso / mc)
  * Big Buys               data/big-buys.json             (buys[]; one call per
                           token per detection; several wallets in the same
                           detection are merged)
  * Browser alerts logged by the Terminal itself (whale buys, tracked-wallet
    buys, Early Runner, Fib pullback, price alerts) are kept in the browser's
    localStorage, not here, because they only exist while the site is open.

Market cap at the call:
  * cluster: the alert's recorded mc.
  * big buy: the token's market cap on the GMGN card in the capture that
    detected it (the wallet's own average entry MC is kept as walletEntryMc).
  * if neither exists, the market cap is left null (never estimated).

Afterwards (peak / since call), from free public GeckoTerminal candles of the
token's pools (hourly, plus 5-minute for the last ~3 days), scaled to the
market cap at the call:
  peak multiple  = highest candle high after the call / price at the call
  since multiple = latest candle close / price at the call
  A token that no longer trades has no recent candles; its last close is used
  and the row is marked stale.
  Fallback when candles do not cover the call (e.g. still on the Pump.fun
  bonding curve): hourly GMGN capture market caps (captures/*), labeled so.
  Peak from hourly candles/snapshots can miss wicks inside the hour.

Every entry built from history is marked backfilled=true.

Usage (repo root):
  python3 tools/build_calls.py            # rebuild data/calls.json
  python3 tools/build_calls.py --no-fetch # captures only, no network
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
REPO = Path(__file__).resolve().parents[1]
DATA = REPO / "data"
CAPTURES = REPO / "captures"
OUT = DATA / "calls.json"
CACHE = DATA / "calls-cache.json"  # gitignored: pools + candles per mint
GT = "https://api.geckoterminal.com/api/v2"
GT_GAP = 2.3
LAUNCH_AT = datetime(2026, 12, 11, 0, 0, tzinfo=ET).timestamp()  # calls at/after this are not "backfilled"
TRACK_DAYS = 14  # refresh candles for calls younger than this; older results are kept
_last_gt = [0.0]


def log(msg: str) -> None:
    print(msg, file=sys.stderr)


def fnum(v):
    try:
        f = float(v)
        return f if f == f else None
    except (TypeError, ValueError):
        return None


def iso_ts(s):
    if not s:
        return None
    try:
        d = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except ValueError:
        return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=ET)
    return d.timestamp()


def et_label(ts: float) -> str:
    d = datetime.fromtimestamp(ts, ET)
    return d.strftime("%-I:%M %p ET, %b %-d")


def folder_ts(name: str):
    try:
        return datetime.strptime(name, "%Y-%m-%d-%H%M").replace(tzinfo=ET).timestamp()
    except ValueError:
        return None


def gt_get(url: str):
    wait = _last_gt[0] + GT_GAP - time.time()
    if wait > 0:
        time.sleep(wait)
    for attempt in range(3):
        _last_gt[0] = time.time()
        try:
            req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "WickHound-calls/1.0"})
            with urllib.request.urlopen(req, timeout=20) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code == 429:
                time.sleep(15 * (attempt + 1))
                continue
            return None
        except Exception:
            time.sleep(3)
    return None


# ---------------------------------------------------------------- captures
def load_capture_obs():
    """mint -> sorted [(ts, mc, price)] from hourly GMGN captures."""
    obs: dict[str, list] = {}
    if not CAPTURES.is_dir():
        return obs
    for folder in sorted(p for p in CAPTURES.iterdir() if p.is_dir()):
        t = folder_ts(folder.name)
        if t is None:
            continue
        for fn in ("inflow-api.json", "inflow-api-24h.json"):
            p = folder / fn
            if not p.exists():
                continue
            try:
                d = json.loads(p.read_text())
                cards = d["data"]["cards"]
            except Exception:
                continue
            for c in cards:
                mc = fnum(c.get("market_cap"))
                if mc and mc > 0 and c.get("address"):
                    obs.setdefault(c["address"], []).append((t, mc, fnum(c.get("price"))))
        p = folder / "trending-api.json"
        if p.exists():
            try:
                d = json.loads(p.read_text())
                blocks = d["data"] if isinstance(d, dict) else d
            except Exception:
                blocks = []
            for blk in blocks or []:
                if not isinstance(blk, dict):
                    continue
                for c in blk.get("tokens") or []:
                    mc = fnum(c.get("mc"))
                    if mc and mc > 0 and c.get("a"):
                        obs.setdefault(c["a"], []).append((t, mc, fnum(c.get("p"))))
    for m in obs:
        obs[m].sort()
    return obs


def card_mc_in_capture(capture: str, mint: str):
    for fn in ("inflow-api.json", "inflow-api-24h.json"):
        p = CAPTURES / capture / fn
        if not p.exists():
            continue
        try:
            d = json.loads(p.read_text())
        except Exception:
            continue
        for c in d.get("data", {}).get("cards", []):
            if c.get("address") == mint:
                mc = fnum(c.get("market_cap"))
                if mc and mc > 0:
                    return mc
    return None


# ---------------------------------------------------------------- sources
def collect_calls():
    calls = []
    st_path = DATA / "smart-cluster-state.json"
    if st_path.exists():
        try:
            st = json.loads(st_path.read_text())
        except Exception:
            st = {}
        for a in st.get("alerts") or []:
            ts = iso_ts(a.get("iso"))
            if ts is None or not a.get("address"):
                continue
            mc = fnum(a.get("mc"))
            calls.append({
                "id": f"cluster:{a['address']}:{int(ts)}",
                "type": "cluster",
                "typeLabel": "Smart cluster",
                "mint": a["address"],
                "symbol": a.get("symbol") or "",
                "calledTs": int(ts),
                "mcAtCall": round(mc) if mc else None,
                "mcBasis": "market cap recorded with the smart-cluster alert" if mc else None,
                "wallets": a.get("wallets"),
                "usd": a.get("buy_usd"),
                "capture": a.get("capture"),
                "reason": f"{a.get('wallets')} smart wallets net-bought about ${fnum(a.get('buy_usd')) or 0:,.0f} within an hour, and the token passed the health checks (market cap $30K-$1M, liquidity, age, top-10 holders).",
            })
    bb_path = DATA / "big-buys.json"
    if bb_path.exists():
        try:
            bb = json.loads(bb_path.read_text())
        except Exception:
            bb = {}
        groups: dict[tuple, list] = {}
        for b in bb.get("buys") or []:
            if not b.get("mint"):
                continue
            ts = iso_ts(b.get("detectedISO")) or iso_ts(b.get("timeISO")) or fnum(b.get("ts"))
            if ts is None:
                continue
            groups.setdefault((b["mint"], b.get("detectedISO") or b.get("timeISO")), []).append((ts, b))
        for (mint, _), rows in groups.items():
            ts = rows[0][0]
            b0 = rows[0][1]
            cap = b0.get("capture") or ""
            mc = card_mc_in_capture(cap, mint) if cap and cap != "manual" else None
            basis = "token market cap on the GMGN card when the buy was detected" if mc else None
            entries = [fnum(b.get("mcAtBuy")) for _, b in rows if fnum(b.get("mcAtBuy"))]
            wallet_entry = round(sum(entries) / len(entries)) if entries else None
            if not mc and wallet_entry and len(rows) == 1 and b0.get("board") != "manual":
                # keep null rather than substituting the wallet's entry MC; shown separately
                pass
            usd = sum(fnum(b.get("usd")) or 0 for _, b in rows)
            wallets = len({b.get("wallet") for _, b in rows})
            manual = b0.get("board") == "manual"
            buy_ts = fnum(b0.get("ts"))
            reason = (
                f"{wallets} wallet{'s' if wallets != 1 else ''} bought about ${usd:,.0f} of this token"
                + (f" (buy at {et_label(buy_ts)})" if buy_ts else "")
                + ("." if not manual else "; added by hand from the GMGN wallet page.")
            )
            calls.append({
                "id": f"bigbuy:{mint}:{int(ts)}",
                "type": "bigbuy",
                "typeLabel": "Big Buy",
                "mint": mint,
                "symbol": b0.get("symbol") or "",
                "name": b0.get("name") or "",
                "calledTs": int(ts),
                "mcAtCall": round(mc) if mc else None,
                "mcBasis": basis,
                "walletEntryMc": wallet_entry,
                "wallets": wallets,
                "usd": round(usd, 2),
                "capture": cap,
                "reason": reason,
            })
    calls.sort(key=lambda c: c["calledTs"])
    return calls


# ---------------------------------------------------------------- candles
def load_cache():
    try:
        d = json.loads(CACHE.read_text())
        if isinstance(d, dict):
            d.setdefault("mints", {})
            return d
    except Exception:
        pass
    return {"mints": {}}


def refresh_mint_candles(cache, mint: str, need_5m: bool):
    ent = cache["mints"].setdefault(mint, {})
    pools = ent.get("pools")
    if not pools or time.time() - ent.get("poolsAt", 0) > 24 * 3600:
        d = gt_get(f"{GT}/networks/solana/tokens/{mint}/pools?page=1")
        if d and isinstance(d.get("data"), list):
            rows = []
            for p in d["data"]:
                a = p.get("attributes") or {}
                base = (((p.get("relationships") or {}).get("base_token") or {}).get("data") or {}).get("id", "")
                if base and not base.endswith(mint):
                    continue  # token is the quote side; prices would be inverted
                rows.append([a.get("address"), fnum(a.get("reserve_in_usd")) or 0])
            rows.sort(key=lambda r: -r[1])
            pools = [r[0] for r in rows[:2] if r[0]]
            ent["pools"] = pools
            ent["poolsAt"] = time.time()
    pools = ent.get("pools") or []
    series = ent.setdefault("series", {})
    for pool in pools:
        d = gt_get(f"{GT}/networks/solana/pools/{pool}/ohlcv/hour?aggregate=1&limit=1000&currency=usd&token={mint}")
        if d:
            lst = sorted((d.get("data") or {}).get("attributes", {}).get("ohlcv_list") or [])
            if lst:
                series[pool + ":h"] = lst
        if need_5m:
            d = gt_get(f"{GT}/networks/solana/pools/{pool}/ohlcv/minute?aggregate=5&limit=1000&currency=usd&token={mint}")
            if d:
                lst = sorted((d.get("data") or {}).get("attributes", {}).get("ohlcv_list") or [])
                if lst:
                    series[pool + ":m5"] = lst
    ent["at"] = time.time()


def series_for(ent, tf):
    """Candle series per pool for one timeframe: {pool: [candles]}"""
    out = {}
    for key, lst in (ent.get("series") or {}).items():
        pool, t = key.rsplit(":", 1)
        if t == tf and lst:
            out[pool] = sorted(lst, key=lambda c: c[0])
    return out


def pick_pool(ent, tf, called):
    """Pool whose candles cover the call: the token's main pool first, else the
    one with the most candles after the call. Pools are never mixed, because a
    thin side pool can print off-market wicks."""
    ser = series_for(ent, tf)
    if not ser:
        return None
    step = 300 if tf == "m5" else 3600
    order = list(ent.get("pools") or []) + [p for p in ser if p not in (ent.get("pools") or [])]
    for pool in order:
        cs = ser.get(pool)
        if cs and any(c[0] <= called < c[0] + step for c in cs):
            return pool
    return None


def ref_from_capture(obs, mint, called, mc_at_call):
    """Price at the call from the GMGN capture taken at (or nearest) the call.
    Returns (price, captureTs, supply) or None."""
    rows = [r for r in (obs.get(mint) or []) if r[2] and r[2] > 0]
    if not rows:
        return None
    # prefer the snapshot at the call itself (same folder), else nearest within 45 min
    near = [r for r in rows if abs(r[0] - called) <= 45 * 60]
    if not near:
        return None
    r = min(near, key=lambda r: (abs(r[0] - called), -r[1]))
    supply = r[1] / r[2]
    price = (mc_at_call / supply) if mc_at_call else r[2]
    return price, r[0], supply


def pick_series(ent, called):
    """Finest series that covers the call: 5m if available, else hourly. Main pool first."""
    for tf, step in (("m5", 300), ("h", 3600)):
        pool = pick_pool(ent, tf, called)
        if pool:
            return tf, step, pool, series_for(ent, tf)[pool]
    # series that start after the call (e.g. pool migrated later) are still useful for peak
    for tf, step in (("m5", 300), ("h", 3600)):
        ser = series_for(ent, tf)
        order = list(ent.get("pools") or []) + [p for p in ser if p not in (ent.get("pools") or [])]
        for pool in order:
            if pool in ser and ser[pool][-1][0] > called:
                return tf, step, pool, ser[pool]
    return None


def candle_result(ent, called: float, mc_at_call=None, obs=None, mint=None):
    """Multiples from candles.

    Reference price = the GMGN capture price at the call (scaled to the recorded
    market cap at the call), because an hourly candle close can be up to an hour
    away from the call. Fallback: close of the 5m candle containing the call.
    Peak = highest high of candles that start after the call (the candle that
    contains the call is skipped because its high may predate the call), plus
    the reference. Hourly peaks can miss nothing above, but the part of the call
    hour after the call is not counted, so hourly peaks are a floor.
    """
    picked = pick_series(ent, called)
    if not picked:
        return None
    tf, step, pool, cs = picked
    ref = None
    ref_src = None
    rc = ref_from_capture(obs or {}, mint, called, mc_at_call) if mint else None
    if rc:
        ref, ref_src = rc[0], "capture"
    if ref is None and tf == "m5":
        at = [c for c in cs if c[0] <= called < c[0] + step]
        if at and fnum(at[0][4]):
            ref, ref_src = fnum(at[0][4]), "candle-5m"
    if not ref or ref <= 0:
        return None
    after = [c for c in cs if c[0] > called and c[0] >= (rc[1] if rc else called) - 60]
    if not after:
        return None
    peak_c = max(after, key=lambda c: fnum(c[2]) or 0)
    peak = max(ref, fnum(peak_c[2]) or 0)
    last = cs[-1]
    return {
        "method": "candles-" + tf,
        "refSource": ref_src,
        "pool": pool,
        "refPrice": ref,
        "peakPrice": peak,
        "peakTs": int(peak_c[0]) if (fnum(peak_c[2]) or 0) > ref else int(called),
        "lastPrice": fnum(last[4]),
        "lastTs": int(last[0]) + step,
        "peakMult": peak / ref,
        "sinceMult": (fnum(last[4]) or 0) / ref,
    }


def capture_result(obs, mint, called: float, mc_at_call):
    rows = obs.get(mint) or []
    if not rows:
        return None
    ref_mc = mc_at_call
    if not ref_mc:
        near = [r for r in rows if abs(r[0] - called) <= 3600]
        if near:
            ref_mc = min(near, key=lambda r: abs(r[0] - called))[1]
    if not ref_mc:
        return None
    after = [r for r in rows if r[0] >= called - 60]
    if not after:
        return None
    pk = max(after, key=lambda r: r[1])
    last = after[-1]
    return {
        "method": "captures-hourly",
        "peakMult": max(pk[1], ref_mc) / ref_mc,
        "peakTs": int(pk[0]),
        "sinceMult": last[1] / ref_mc,
        "lastTs": int(last[0]),
        "lastMcObs": last[1],
        "refMcUsed": ref_mc,
    }


def supply_near(obs, mint, ts):
    rows = [r for r in obs.get(mint) or [] if r[2] and r[2] > 0 and abs(r[0] - ts) <= 3 * 3600]
    if not rows:
        return None
    r = min(rows, key=lambda r: abs(r[0] - ts))
    return r[1] / r[2]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-fetch", action="store_true")
    args = ap.parse_args()

    prev = {}
    if OUT.exists():
        try:
            prev = {c["id"]: c for c in json.loads(OUT.read_text()).get("calls", [])}
        except Exception:
            prev = {}
    obs = load_capture_obs()
    calls = collect_calls()
    cache = load_cache()
    now = time.time()

    # keep previously logged calls that the source files no longer hold (e.g. state pruned)
    ids = {c["id"] for c in calls}
    for cid, c in prev.items():
        if cid not in ids:
            calls.append({k: v for k, v in c.items() if k not in ("result",)})
    calls.sort(key=lambda c: c["calledTs"])

    by_mint: dict[str, list] = {}
    for c in calls:
        by_mint.setdefault(c["mint"], []).append(c)

    for mint, group in by_mint.items():
        youngest = max(c["calledTs"] for c in group)
        have_prev = all(prev.get(c["id"], {}).get("result") for c in group)
        refresh = (not args.no_fetch) and (now - youngest < TRACK_DAYS * 86400 or not have_prev)
        if refresh:
            need_5m = any(now - c["calledTs"] < 3.2 * 86400 for c in group)
            try:
                refresh_mint_candles(cache, mint, need_5m)
            except Exception as e:
                log(f"candle refresh failed for {mint[:6]}: {e}")
        ent = cache["mints"].get(mint, {})
        pools = ent.get("pools") or []
        for c in group:
            old = prev.get(c["id"], {})
            c["pool"] = (None)
            c["backfilled"] = c["calledTs"] < LAUNCH_AT
            c["calledET"] = et_label(c["calledTs"])
            res = candle_result(ent, c["calledTs"], c.get("mcAtCall"), obs, mint) if ent else None
            if res is None:
                res = capture_result(obs, mint, c["calledTs"], c.get("mcAtCall"))
            if res is None and old.get("result"):
                res = old["result"]
            cap = capture_result(obs, mint, c["calledTs"], c.get("mcAtCall"))
            if res and cap and cap["peakMult"] > res["peakMult"]:
                res = dict(res)
                res["peakMult"] = cap["peakMult"]
                res["peakTs"] = cap["peakTs"]
                res["peakFrom"] = "captures-hourly"
            if res is None and old.get("result") and not cap:
                res = old["result"]
            if res:
                res = dict(res)
            c["pool"] = (res or {}).get("pool") or (pools[0] if pools else old.get("pool"))
            if res:
                base_mc = c.get("mcAtCall")
                if base_mc:
                    res["peakMc"] = round(base_mc * res["peakMult"])
                    res["lastMc"] = round(base_mc * res["sinceMult"])
                    res["mcScaled"] = True
                elif res["method"].startswith("candles"):
                    sup = supply_near(obs, mint, c["calledTs"])
                    if sup:
                        res["peakMc"] = round(sup * res["peakPrice"])
                        res["lastMc"] = round(sup * res["lastPrice"])
                        res["mcScaled"] = False
                for k in ("peakMult", "sinceMult", "refPrice", "peakPrice", "lastPrice"):
                    if k in res and res[k] is not None:
                        res[k] = float(f"{res[k]:.6g}")
                stale_after = 6 * 3600 if res["method"] == "candles-m5" else 30 * 3600
                res["stale"] = bool(res.get("lastTs") and now - res["lastTs"] > stale_after)
                res["hit2x"] = res["peakMult"] >= 2.0
                c["result"] = res
            else:
                c["result"] = None

    out = {
        "version": 1,
        "updatedISO": datetime.now(ET).isoformat(timespec="seconds"),
        "updatedET": et_label(now),
        "note": "Call log. backfilled=true means the call was rebuilt from alert history recorded before the Calls tab existed. "
                "mcAtCall is the token market cap recorded at the call; null means it was not recorded. "
                "result.peakMult / sinceMult come from GeckoTerminal candles (candles-m5 / candles-h) or, failing that, hourly GMGN capture market caps (captures-hourly). "
                "The browser refreshes current market caps live from DexScreener while the site is open.",
        "sources": {
            "cluster": "data/smart-cluster-state.json",
            "bigbuy": "data/big-buys.json",
        },
        "calls": calls,
    }
    tmp = OUT.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
    tmp.replace(OUT)
    CACHE.write_text(json.dumps(cache))
    n2 = sum(1 for c in calls if (c.get("result") or {}).get("hit2x"))
    log(f"wrote {OUT.relative_to(REPO)}: {len(calls)} calls, {n2} hit 2x")


if __name__ == "__main__":
    main()
