#!/usr/bin/env python3
"""Big single-wallet buys ($1,000+) on Solana tokens under $1M market cap.

Reads the newest captures/*/inflow-api.json (GMGN Monitor > Smart > 1h Smart
Inflow cards; the same input as smart_cluster_alert.py) and, when present, an
overnight board file inflow-api-24h.json captured once by the 8 AM run.
Does not call GMGN. One DexScreener lookup per NEW buy fills in the meta line.

What counts as a big buy
  Each wallet row on a card carries net_inflow (USD, signed, net of sells over
  the window), amount_total (USD, buys + sells) and net_amount (tokens, net).
  Gross USD bought = (amount_total + net_inflow) / 2. That per-wallet gross buy
  amount is what is compared to $1,000 (basis: "gross buys in window"). A row is
  kept only when the wallet is still a net buyer holding at least half of it
  (net_inflow >= 0.5 x gross buys), so a buy that was flipped is skipped.
  Tokens bought = net_amount. Market cap at buy = average net price x supply,
  falling back to the card's current market cap.
  Skipped: sell-only rows, and wallets tagged sandwich_bot, wash_trader,
  arbitrager, or any tag containing bot/snip/bundl.

Dedupe: against data/big-buys.json (plus recently removed keys). A candidate
  is the same buy when that wallet+token already has entries inside the board
  window; only the extra USD beyond what is already listed counts, and it must
  itself be >= $1,000 to be listed again.

Persistent list: data/big-buys.json is COMMITTED and entries are never pruned
  automatically. Clear on request only:
    python3 tools/big_buy_alert.py --clear
    python3 tools/big_buy_alert.py --remove <mint|wallet>

Output: one plain message listing only buys new this run, or exactly NO_ALERTS.
Quiet hours: nothing is processed or written from midnight to 8:00 AM ET.

Usage (repo root):
  python3 tools/big_buy_alert.py                 # normal run
  python3 tools/big_buy_alert.py --dry-run       # nothing written
  python3 tools/big_buy_alert.py --push          # also commit+push data/big-buys.json
  python3 tools/big_buy_alert.py --replay        # backtest all captures, no writes
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from smart_cluster_alert import (  # noqa: E402
    ET, REPO, capture_time, discover_latest, fetch_dex, fmt_usd, fnum,
    folder_time, load_cards, log, parse_iso, twitter_url,
)

DATA = REPO / "data" / "big-buys.json"
MIN_USD = 1000.0
MC_HI = 1_000_000.0
KEEP_FRAC = 0.5          # net inflow must be >= this share of gross buys
EXCLUDED_TAGS = {"sandwich_bot", "wash_trader", "arbitrager"}
EXCLUDED_SUBSTR = ("bot", "snip", "bundl")
QUIET_UNTIL_HOUR = 8
OVERNIGHT_HOURS = 12     # 24h board: only wallets whose last trade is this recent
FILE_1H = "inflow-api.json"
FILE_24H = "inflow-api-24h.json"
MAX_LISTED = 15
REMOVED_KEEP_DAYS = 3
GMGN_WALLET = "https://gmgn.ai/sol/address/{w}"
GMGN_TOKEN = "https://gmgn.ai/sol/token/{m}"
DEX_TOKEN = "https://dexscreener.com/solana/{m}"


def bad_tags(tags) -> bool:
    for t in tags or []:
        t = str(t).lower()
        if t in EXCLUDED_TAGS or any(s in t for s in EXCLUDED_SUBSTR):
            return True
    return False


def short(addr: str) -> str:
    return addr if len(addr) <= 10 else addr[:4] + "…" + addr[-4:]


def et_label(ts: float) -> str:
    d = datetime.fromtimestamp(ts, ET)
    return d.strftime("%-I:%M %p ET, %b %-d")


def is_quiet(now: datetime) -> bool:
    return now.astimezone(ET).hour < QUIET_UNTIL_HOUR


# ---------- persistent list ----------
def empty_db() -> dict:
    return {"version": 1, "updatedISO": None, "buys": [], "removed": []}


def load_db(path: Path) -> dict:
    if not path.is_file():
        return empty_db()
    try:
        d = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        raise SystemExit(f"big-buys file unreadable ({exc}); refusing to overwrite {path}")
    if not isinstance(d, dict) or not isinstance(d.get("buys"), list):
        raise SystemExit(f"unexpected structure in {path}")
    d.setdefault("removed", [])
    d.setdefault("version", 1)
    return d


def save_db(path: Path, db: dict, now: datetime) -> None:
    cutoff = now.timestamp() - REMOVED_KEEP_DAYS * 86400
    db["removed"] = [r for r in db.get("removed", []) if fnum(r.get("removedTs")) >= cutoff]
    db["buys"].sort(key=lambda b: b["ts"], reverse=True)
    db["updatedISO"] = now.isoformat(timespec="seconds")
    db["updatedET"] = now.strftime("%-I:%M %p ET, %b %-d, %Y")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(db, indent=1, ensure_ascii=False) + "\n")
    tmp.replace(path)


# ---------- detection ----------
def extract(cards: list[dict], cap_ts: float, window_h: float, board: str,
            min_usd: float, extra_excl: set[str], recent_only_h: float | None) -> list[dict]:
    out = []
    for card in cards:
        if not isinstance(card, dict) or not card.get("address"):
            continue
        mc_now = fnum(card.get("market_cap"))
        supply = fnum(card.get("total_supply"))
        for w in card.get("wallets") or []:
            if not isinstance(w, dict):
                continue
            addr = w.get("wallet_address") or ""
            tags = list(w.get("tags") or [])
            if not addr or bad_tags(tags) or (set(tags) & extra_excl):
                continue
            net = fnum(w.get("net_inflow"))
            total = fnum(w.get("amount_total"))
            gross = (total + net) / 2.0
            if (w.get("buys") or 0) <= 0 or gross < min_usd or net < KEEP_FRAC * gross:
                continue
            ts = fnum(w.get("timestamp"))
            if not ts:
                continue
            if recent_only_h is not None and ts < cap_ts - recent_only_h * 3600:
                continue
            tokens = fnum(w.get("net_amount"))
            mc_buy = (net / tokens) * supply if tokens > 0 and supply > 0 and net > 0 else mc_now
            if not mc_buy or mc_buy > MC_HI:
                continue
            links = card.get("token_links") or {}
            out.append({
                "wallet": addr, "tags": tags, "name": card.get("name") or "",
                "symbol": card.get("symbol") or "", "mint": card["address"],
                "usd": gross, "tokens": tokens, "ts": int(ts),
                "mcAtBuy": mc_buy, "mcNow": mc_now, "board": board,
                "window_h": window_h, "buys": int(w.get("buys") or 0),
                "liq": fnum(card.get("liquidity")),
                "desc": (links.get("description") or "").strip(),
                "website": links.get("website") or "",
                "twitter": links.get("twitter_username") or "",
                "launchpad": card.get("launchpad_platform") or card.get("launchpad") or "",
                "opened": fnum(card.get("open_timestamp") or card.get("create_timestamp")),
            })
    return out


def dedupe(cands: list[dict], db: dict, cap_ts: float, min_usd: float) -> list[dict]:
    """Return candidates whose incremental USD beyond known entries is >= min_usd."""
    known = list(db["buys"]) + list(db.get("removed", []))
    new = []
    for c in sorted(cands, key=lambda c: -c["usd"]):
        floor = cap_ts - c["window_h"] * 3600 - 900
        seen = sum(
            fnum(k.get("usd")) for k in known
            if k.get("wallet") == c["wallet"] and k.get("mint") == c["mint"]
            and fnum(k.get("ts")) >= floor
        )
        inc = c["usd"] - seen
        if inc < min_usd:
            continue
        c = dict(c)
        c["gross_usd"] = c["usd"]
        c["usd"] = inc
        new.append(c)
        # Count it as known so a second board in the same run cannot re-add it.
        known.append({"wallet": c["wallet"], "mint": c["mint"], "ts": c["ts"], "usd": inc})
    return new


# ---------- enrichment / formatting ----------
def enrich(c: dict) -> dict:
    c = dict(c)
    pair = fetch_dex(c["mint"])
    website, twitter = c.get("website") or "", c.get("twitter") or ""
    if pair:
        info = pair.get("info") or {}
        if not website:
            sites = info.get("websites") or []
            if sites:
                website = sites[0].get("url", "") if isinstance(sites[0], dict) else str(sites[0])
        if not twitter:
            for s in info.get("socials") or []:
                if isinstance(s, dict) and (s.get("type") or "").lower() in {"twitter", "x"}:
                    twitter = s.get("url") or ""
                    break
        mc = fnum(pair.get("marketCap") or pair.get("fdv"))
        if mc > 0:
            c["mcNow"] = mc
    c["website"], c["twitter"] = website, twitter_url(twitter) if twitter else ""
    c["meta"] = meta_line(c)
    return c


def meta_line(c: dict) -> str:
    name = c.get("name") or c.get("symbol") or "Token"
    if c.get("desc"):
        d = " ".join(c["desc"].split())
        base = d if len(d) <= 140 else d[:137] + "…"
    else:
        lp = c.get("launchpad") or ""
        lp = "Pump.fun" if str(lp).lower() in {"pump", "pump.fun", "pumpfun"} else lp
        age = ""
        if c.get("opened"):
            hrs = max(0.0, (c["ts"] - c["opened"]) / 3600)
            age = f", {hrs:.0f}h old at the buy" if hrs < 48 else f", {hrs / 24:.0f}d old at the buy"
        base = f"{name} is a Solana memecoin" + (f" on {lp}" if lp else "") + age + "; no description published."
    extra = [x for x in (c.get("twitter"), c.get("website")) if x]
    return base + ((" " + " · ".join(extra)) if extra else "")


def to_entry(c: dict, cap_name: str, now: datetime) -> dict:
    overnight = c["board"] == "24h"
    return {
        "wallet": c["wallet"], "walletShort": short(c["wallet"]), "tags": c["tags"],
        "name": c["name"], "symbol": c["symbol"], "mint": c["mint"],
        "usd": round(c["usd"], 2), "tokens": round(c["tokens"], 4),
        "ts": c["ts"], "timeET": et_label(c["ts"]),
        "timeISO": datetime.fromtimestamp(c["ts"], ET).isoformat(timespec="seconds"),
        "mcAtBuy": round(c["mcAtBuy"]), "mcNow": round(c["mcNow"]),
        "board": c["board"], "overnight": overnight,
        "basis": "gross buys in window (amount_total+net_inflow)/2",
        "meta": c.get("meta", ""),
        "capture": cap_name, "detectedISO": now.isoformat(timespec="seconds"),
    }


def format_message(entries: list[dict]) -> str:
    entries = sorted(entries, key=lambda e: -e["usd"])
    n = len(entries)
    lines = [f"Big smart-wallet buys ($1k+): {n} new", ""]
    for i, e in enumerate(entries[:MAX_LISTED], 1):
        tag = " [OVERNIGHT]" if e["overnight"] else ""
        lines += [
            f"{i}. {e['name']} (${e['symbol']}) · {fmt_usd(e['usd'])} buy{tag}",
            f"   Mint: {e['mint']}",
            f"   Wallet: {e['walletShort']} {GMGN_WALLET.format(w=e['wallet'])}",
            f"   Tags: {', '.join(e['tags']) or 'none'}",
            f"   Market cap: ~{fmt_usd(e['mcAtBuy'])} at buy (now {fmt_usd(e['mcNow'])}) · {e['timeET']}",
            f"   Meta: {e['meta']}",
            f"   {GMGN_TOKEN.format(m=e['mint'])} · {DEX_TOKEN.format(m=e['mint'])}",
            "",
        ]
    if n > MAX_LISTED:
        lines.append(f"+{n - MAX_LISTED} more on the Big Buys tab.")
    lines.append(
        "Amounts are each wallet's gross buys in GMGN's 1h Smart Inflow window "
        "(24h board for OVERNIGHT rows), still net-long at capture. "
        "Kept on the Big Buys tab until you ask me to clear them: "
        "https://randec123.github.io/smart-money-terminal/#bigbuys"
    )
    return "\n".join(lines).rstrip()


# ---------- locating inputs ----------
def find_24h(folder: Path, repo: Path, cap_ts: float, explicit: str | None) -> Path | None:
    cands = [Path(explicit)] if explicit else [folder / FILE_24H, repo / "capture" / FILE_24H]
    for p in cands:
        if p.is_file():
            if explicit or abs(p.stat().st_mtime - cap_ts) <= 3 * 3600:
                return p
            log(f"ignoring stale {p} (mtime far from capture time)")
    return None


def load_cards_any(path: Path) -> list[dict]:
    return load_cards(path)


def process_capture(folder: Path, repo: Path, db: dict, args, cap_ts: float):
    """Return (new candidates, notes)."""
    min_usd = args.min_usd
    extra = {t.strip() for t in (args.exclude_tags or "").split(",") if t.strip()}
    notes = []
    cands: list[dict] = []
    p1 = folder / FILE_1H
    if args.inflow:
        p1 = Path(args.inflow)
    if p1.is_file():
        cands = extract(load_cards_any(p1), cap_ts, 1, "1h", min_usd, extra, None)
        new1 = dedupe(cands, db, cap_ts, min_usd)
    else:
        notes.append(f"missing {p1}")
        new1 = []
    new24: list[dict] = []
    p24 = find_24h(folder, repo, cap_ts, args.inflow_24h)
    if p24:
        c24 = extract(load_cards_any(p24), cap_ts, 24, "24h", min_usd, extra, OVERNIGHT_HOURS)
        known = db["buys"] + [{"wallet": n["wallet"], "mint": n["mint"], "ts": n["ts"], "usd": n["usd"]} for n in new1]
        tmp = {"buys": known, "removed": db.get("removed", [])}
        new24 = dedupe(c24, tmp, cap_ts, min_usd)
        notes.append(f"24h board used: {p24}")
    else:
        notes.append("no inflow-api-24h.json (overnight board) for this capture")
    return new1 + new24, notes


def run_once(args) -> int:
    repo = Path(args.repo).resolve() if args.repo else REPO
    now = parse_iso(args.now) or datetime.now(ET)
    db_path = Path(args.data) if args.data else repo / "data" / "big-buys.json"
    if is_quiet(now):
        log(f"quiet hours ({now.strftime('%H:%M %Z')}); nothing processed")
        print("NO_ALERTS")
        return 0
    if args.capture:
        folder = Path(args.capture)
        folder = folder if folder.is_absolute() else repo / folder
    else:
        try:
            folder = discover_latest(repo)
        except FileNotFoundError as exc:
            log(str(exc))
            return 1
    cap = folder_time(folder.name) or capture_time(folder)
    db = load_db(db_path)
    try:
        new, notes = process_capture(folder, repo, db, args, cap.timestamp())
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        log(f"failed to read capture {folder}: {exc}")
        return 1
    for n in notes:
        log(n)
    if not new:
        log(f"no new big buys in {folder.name}")
        print("NO_ALERTS")
        return 0
    entries = [to_entry(enrich(c), folder.name, now) for c in new]
    if args.dry_run:
        log(f"dry-run: {len(entries)} new big buy(s); {db_path.name} not written")
    else:
        db["buys"].extend(entries)
        save_db(db_path, db, now)
        if args.push:
            push(repo, db_path)
    print(format_message(entries))
    return 0


# ---------- clear / remove / push ----------
def cmd_clear(args, remove: str | None) -> int:
    repo = Path(args.repo).resolve() if args.repo else REPO
    db_path = Path(args.data) if args.data else repo / "data" / "big-buys.json"
    db = load_db(db_path)
    now = datetime.now(ET)
    if remove is None:
        gone = list(db["buys"])
    else:
        gone = [b for b in db["buys"]
                if remove in (b.get("mint"), b.get("wallet"))
                or (len(remove) >= 6 and (b.get("wallet", "").startswith(remove) or b.get("mint", "").startswith(remove)))]
    keep = [b for b in db["buys"] if b not in gone]
    for b in gone:  # remember removed keys so the same buy is not re-listed from a later capture
        db["removed"].append({"wallet": b["wallet"], "mint": b["mint"], "ts": b["ts"], "usd": b["usd"], "removedTs": now.timestamp()})
    db["buys"] = keep
    save_db(db_path, db, now)
    print(f"removed {len(gone)} big buy(s); {len(keep)} remain")
    if args.push:
        push(repo, db_path)
    return 0


def push(repo: Path, db_path: Path) -> None:
    token = os.environ.get("GH_TOKEN")
    if not token:
        log("GH_TOKEN not set; not pushing (push-snapshot.sh will still pick the file up)")
        return
    rel = os.path.relpath(db_path, repo)
    auth = "AUTHORIZATION: basic " + base64.b64encode(f"x-access-token:{token}".encode()).decode()

    def git(*a, auth_hdr=False):
        cmd = ["git", "-C", str(repo)]
        if auth_hdr:
            cmd += ["-c", f"http.extraheader={auth}"]
        return subprocess.run(cmd + list(a), capture_output=True, text=True)

    git("add", rel)
    if git("diff", "--cached", "--quiet", "--", rel).returncode == 0:
        return
    r = git("commit", "-q", "-m", "Update Big Buys list", "--", rel)
    if r.returncode:
        log("commit failed: " + r.stderr.strip())
        return
    for step in (("pull", "-q", "--rebase", "--autostash", "origin", "main"), ("push", "-q", "origin", "HEAD:main")):
        r = git(*step, auth_hdr=True)
        if r.returncode:
            log(f"git {step[0]} failed: {r.stderr.strip()[:200]}")
            return
    log("pushed data/big-buys.json")


# ---------- backtest ----------
def replay(args) -> int:
    repo = Path(args.repo).resolve() if args.repo else REPO
    folders = sorted(p for p in (repo / "captures").iterdir() if p.is_dir() and (p / FILE_1H).is_file())
    db = empty_db()
    extra = {t.strip() for t in (args.exclude_tags or "").split(",") if t.strip()}
    perday: dict[str, list[dict]] = {}
    firsts, last = None, None
    for f in folders:
        t = folder_time(f.name) or capture_time(f)
        try:
            cards = load_cards(f / FILE_1H)
        except Exception as exc:
            log(f"skip {f.name}: {exc}")
            continue
        cands = extract(cards, t.timestamp(), 1, "1h", args.min_usd, extra, None)
        for c in dedupe(cands, db, t.timestamp(), args.min_usd):
            e = to_entry(c, f.name, t)
            e["capDay"] = t.date().isoformat()
            db["buys"].append(e)
            perday.setdefault(e["capDay"], []).append(e)
        firsts = firsts or f.name
        last = f.name
    print(f"BIG BUY REPLAY {firsts} .. {last}  (min ${args.min_usd:,.0f}, mc<=${MC_HI:,.0f}, 1h board only)")
    total = 0
    for d in sorted(perday):
        es = perday[d]
        total += len(es)
        top = sorted(es, key=lambda e: -e["usd"])[:3]
        print(f"{d}: {len(es):3d} buys, ${sum(e['usd'] for e in es):>9,.0f} total; top: "
              + ", ".join(f"{e['symbol']} ${e['usd']:,.0f}" for e in top))
    days = max(1, len(perday))
    print(f"TOTAL {total} over {days} days with captures = {total / days:.1f}/day; max day {max((len(v) for v in perday.values()), default=0)}")
    for probe in (args.probe or []):
        hits = [e for e in db["buys"] if probe in (e["wallet"], e["mint"]) or e["wallet"].startswith(probe)]
        print(f"probe {probe}: {len(hits)} match(es)" + "".join(
            f"\n   {e['timeET']} {e['symbol']} ${e['usd']:,.0f} mc~{fmt_usd(e['mcAtBuy'])} {e['walletShort']} {e['tags']}" for e in hits))
    return 0


def main() -> int:
    p = argparse.ArgumentParser(description="Big single-wallet buys ($1k+) alert")
    p.add_argument("--dry-run", action="store_true", help="evaluate; write nothing")
    p.add_argument("--push", action="store_true", help="commit+push data/big-buys.json afterwards (needs GH_TOKEN)")
    p.add_argument("--replay", action="store_true", help="backtest over captures/, no writes")
    p.add_argument("--clear", action="store_true", help="remove ALL listed big buys")
    p.add_argument("--remove", metavar="MINT_OR_WALLET", help="remove listed big buys for this mint or wallet")
    p.add_argument("--capture", help="capture folder (default: newest)")
    p.add_argument("--inflow", help="explicit 1h inflow-api.json")
    p.add_argument("--inflow-24h", help="explicit overnight (24h) board json")
    p.add_argument("--data", help="big-buys json path (default data/big-buys.json)")
    p.add_argument("--repo", help="repo root")
    p.add_argument("--now", help="override wall clock (ISO-8601)")
    p.add_argument("--min-usd", type=float, default=MIN_USD)
    p.add_argument("--exclude-tags", help="extra comma-separated tags to skip")
    p.add_argument("--probe", action="append", help="(replay) print matches for a wallet/mint")
    args = p.parse_args()
    try:
        if args.clear:
            return cmd_clear(args, None)
        if args.remove:
            return cmd_clear(args, args.remove)
        if args.replay:
            return replay(args)
        return run_once(args)
    except SystemExit:
        raise
    except Exception as exc:
        log(f"big_buy_alert failed: {exc}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
