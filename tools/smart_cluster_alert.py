#!/usr/bin/env python3
"""Smart cluster under $1M — early-entry alert from a GMGN inflow capture.

Reads the latest hourly capture's inflow-api.json (already produced by the
Smart Money Terminal refresh). Does not call GMGN. One optional DexScreener
lookup per alert fills in website / X links for the message.

Rule (both setups required):
  1. Cluster: >= 4 distinct non-bot wallets (tags sandwich_bot and wash_trader
     ignored) net-bought the token in the 1h window, totaling at least $500.
  2. Health: $30k <= market cap <= $1M, liquidity >= $15k, age <= 96 hours,
     net flow of those non-bot wallets > 0, card buys >= sells, top-10
     holders <= 40%.

State (data/smart-cluster-state.json): 6-hour cooldown per token and a cap
of 3 alerts per America/New_York day. Within a run, qualifiers are ranked
by dollars bought and only the remaining daily budget is sent.

Quiet hours: prints NO_ALERTS and sends nothing from midnight to 8:00 AM ET.
This script is a separate routine step. Do not call it from push-snapshot.sh
or publish.sh.

Usage (from the repo root):

  python3 tools/smart_cluster_alert.py
  python3 tools/smart_cluster_alert.py --dry-run
  python3 tools/smart_cluster_alert.py --capture captures/2026-12-06-1614 --dry-run
  python3 tools/smart_cluster_alert.py --replay
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
REPO = Path(__file__).resolve().parents[1]
DEFAULT_STATE = REPO / "data" / "smart-cluster-state.json"
EXCLUDED_TAGS = {"sandwich_bot", "wash_trader"}
MIN_WALLETS = 4
MIN_BUY_USD = 500
MC_LO = 30_000
MC_HI = 1_000_000
MIN_LIQ = 15_000
MAX_AGE_H = 96
MAX_TOP10 = 0.40
COOLDOWN = timedelta(hours=6)
DAILY_CAP = 3
QUIET_UNTIL_HOUR = 8
DEX_URL = "https://api.dexscreener.com/latest/dex/tokens/{mint}"
UA = "WickHound-smart-cluster/1.0"
EXIT_LINE = (
    "This is an early-entry signal with an exit plan: in the backtest, "
    "47% hit 1.5x within 24h, but the median alert closed at 0.33x 24h later."
)


def log(msg: str) -> None:
    print(msg, file=sys.stderr)


def parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    text = value.strip().replace("Z", "+00:00")
    try:
        ts = datetime.fromisoformat(text)
    except ValueError:
        return None
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    return ts.astimezone(ET)


def folder_time(name: str) -> datetime | None:
    try:
        return datetime.strptime(name, "%Y-%m-%d-%H%M").replace(tzinfo=ET)
    except ValueError:
        return None


def capture_time(folder: Path) -> datetime:
    asof = folder / "asof.json"
    if asof.is_file():
        try:
            ts = parse_iso(json.loads(asof.read_text()).get("asOfISO"))
            if ts:
                return ts
        except (OSError, json.JSONDecodeError, TypeError):
            pass
    meta = folder / "inflow-api-meta.json"
    if meta.is_file():
        try:
            started = json.loads(meta.read_text()).get("started")
            ts = parse_iso(started if isinstance(started, str) else None)
            if ts:
                return ts
        except (OSError, json.JSONDecodeError, TypeError):
            pass
    named = folder_time(folder.name)
    if named:
        return named
    try:
        return datetime.fromtimestamp(folder.stat().st_mtime, ET)
    except OSError:
        return datetime.now(ET)


def inflow_path(folder: Path) -> Path:
    return folder / "inflow-api.json"


def discover_latest(repo: Path) -> Path:
    candidates: list[Path] = []
    captures = repo / "captures"
    if captures.is_dir():
        for child in captures.iterdir():
            if child.is_dir() and inflow_path(child).is_file():
                candidates.append(child)
    live = repo / "capture"
    if inflow_path(live).is_file():
        candidates.append(live)
    if not candidates:
        raise FileNotFoundError(
            f"No inflow-api.json under {captures} or {live}"
        )
    return max(candidates, key=capture_time)


def load_cards(path: Path) -> list[dict]:
    data = json.loads(path.read_text())
    if isinstance(data, dict):
        cards = (data.get("data") or {}).get("cards")
        if isinstance(cards, list):
            return cards
    raise ValueError(f"No data.cards array in {path}")


def fnum(value, default: float = 0.0) -> float:
    try:
        if value is None or value == "":
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


def evaluate(card: dict, when: datetime) -> dict | None:
    mc = fnum(card.get("market_cap"))
    liq = fnum(card.get("liquidity"))
    if not (MC_LO <= mc <= MC_HI) or liq < MIN_LIQ:
        return None
    wallets = [
        w
        for w in (card.get("wallets") or [])
        if isinstance(w, dict) and not (set(w.get("tags") or []) & EXCLUDED_TAGS)
    ]
    bought: dict[str, float] = {}
    details: list[dict] = []
    for w in wallets:
        addr = w.get("wallet_address") or ""
        net = fnum(w.get("net_inflow"))
        if (w.get("buys") or 0) > 0 and net > 0 and addr:
            bought[addr] = bought.get(addr, 0.0) + net
            details.append(
                {
                    "wallet": addr,
                    "usd": net,
                    "tokens": fnum(w.get("net_amount")),
                    "tags": list(w.get("tags") or []),
                }
            )
    buy_usd = sum(bought.values())
    net_flow = sum(fnum(w.get("net_inflow")) for w in wallets)
    opened = fnum(card.get("open_timestamp") or card.get("create_timestamp"))
    age_h = (when.timestamp() - opened) / 3600 if opened else 1e9
    buys = int(card.get("buys") or 0)
    sells = int(card.get("sells") or 0)
    top10 = fnum((card.get("security") or {}).get("top_10_holder_rate"))
    if (
        len(bought) >= MIN_WALLETS
        and buy_usd >= MIN_BUY_USD
        and age_h <= MAX_AGE_H
        and net_flow > 0
        and buys >= sells
        and top10 <= MAX_TOP10
    ):
        links = card.get("token_links") or {}
        return {
            "address": card.get("address") or "",
            "symbol": card.get("symbol") or "",
            "name": card.get("name") or "",
            "mc": mc,
            "liq": liq,
            "age_h": age_h,
            "wallets": len(bought),
            "buy_usd": buy_usd,
            "net_usd": net_flow,
            "buys": buys,
            "sells": sells,
            "top10": top10,
            "launchpad": card.get("launchpad_platform") or card.get("launchpad") or "",
            "website": links.get("website") or "",
            "twitter": links.get("twitter_username") or "",
            "description": (links.get("description") or "").strip(),
            "buyers": sorted(details, key=lambda x: -x["usd"]),
        }
    return None


def in_cooldown(state: dict, address: str, when: datetime) -> bool:
    last = parse_iso((state.get("cooldowns") or {}).get(address))
    return bool(last and when - last < COOLDOWN)


def day_key(when: datetime) -> str:
    return when.astimezone(ET).date().isoformat()


def sent_today(state: dict, when: datetime) -> list[dict]:
    day = day_key(when)
    return [a for a in state.get("alerts") or [] if a.get("day") == day]


def remaining_budget(state: dict, when: datetime) -> int:
    return max(0, DAILY_CAP - len(sent_today(state, when)))


def empty_state() -> dict:
    return {"version": 1, "alerts": [], "cooldowns": {}}


def load_state(path: Path) -> dict:
    if not path.is_file():
        return empty_state()
    try:
        data = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        log(f"warning: could not read state {path}: {exc}; starting empty")
        return empty_state()
    if not isinstance(data, dict):
        return empty_state()
    data.setdefault("version", 1)
    data.setdefault("alerts", [])
    data.setdefault("cooldowns", {})
    return data


def save_state(path: Path, state: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(state, indent=2) + "\n")
    tmp.replace(path)


def record_alert(state: dict, hit: dict, when: datetime, capture: str) -> None:
    iso = when.isoformat()
    state.setdefault("cooldowns", {})[hit["address"]] = iso
    state.setdefault("alerts", []).append(
        {
            "address": hit["address"],
            "symbol": hit["symbol"],
            "et": when.strftime("%Y-%m-%d %H:%M"),
            "iso": iso,
            "day": day_key(when),
            "buy_usd": round(hit["buy_usd"], 2),
            "wallets": hit["wallets"],
            "mc": round(hit["mc"]),
            "capture": capture,
        }
    )
    # Keep the file from growing without bound: last 90 days of alerts.
    cutoff = (when.date() - timedelta(days=90)).isoformat()
    state["alerts"] = [a for a in state["alerts"] if (a.get("day") or "") >= cutoff]


def fetch_dex(mint: str) -> dict | None:
    req = urllib.request.Request(
        DEX_URL.format(mint=mint),
        headers={"User-Agent": UA, "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = json.loads(resp.read().decode())
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
        log(f"DexScreener lookup failed for {mint[:8]}…: {exc}")
        return None
    pairs = data.get("pairs") if isinstance(data, dict) else None
    if not pairs:
        return None
    return max(pairs, key=lambda p: fnum((p.get("liquidity") or {}).get("usd")))


def twitter_url(raw: str) -> str:
    if not raw:
        return ""
    if raw.startswith("http"):
        if "/status/" in raw:
            # GMGN sometimes stores a tweet path as twitter_username.
            return raw
        return raw
    return "https://x.com/" + raw.lstrip("@")


def enrich(hit: dict) -> dict:
    pair = fetch_dex(hit["address"])
    website = hit.get("website") or ""
    twitter = hit.get("twitter") or ""
    if pair:
        info = pair.get("info") or {}
        if not website:
            sites = info.get("websites") or []
            if sites and isinstance(sites[0], dict):
                website = sites[0].get("url") or ""
            elif sites and isinstance(sites[0], str):
                website = sites[0]
        if not twitter:
            for social in info.get("socials") or []:
                if not isinstance(social, dict):
                    continue
                url = social.get("url") or ""
                typ = (social.get("type") or "").lower()
                if typ in {"twitter", "x"} or "x.com" in url or "twitter.com" in url:
                    twitter = url
                    break
    hit = dict(hit)
    hit["website"] = website
    hit["twitter"] = twitter_url(twitter)
    return hit


def fmt_usd(value: float) -> str:
    sign = "-" if value < 0 else ""
    value = abs(value)
    if value >= 1_000_000:
        body = f"${value / 1_000_000:.2f}M"
    elif value >= 10_000:
        body = f"${value / 1_000:.0f}k"
    elif value >= 1000:
        body = f"${value / 1_000:.2f}k".replace(".00k", "k")
        if body.endswith("0k") and "." in body:
            body = f"${value / 1_000:.1f}k"
    else:
        body = f"${value:,.0f}" if value >= 100 else f"${value:,.2f}"
    return sign + body


def fmt_age(hours: float) -> str:
    if hours < 1:
        return f"{max(1, int(round(hours * 60)))} minutes"
    if hours < 24:
        h = int(hours)
        m = int(round((hours - h) * 60))
        if m and h < 6:
            return f"{h}h {m}m"
        return f"{hours:.1f} hours" if hours < 10 else f"{int(round(hours))} hours"
    days = hours / 24
    return f"{days:.1f} days" if days < 3 else f"{days:.0f} days"


def narrative(hit: dict) -> str:
    name = hit["name"] or hit["symbol"]
    launch = hit.get("launchpad") or ""
    platform = "Pump.fun" if str(launch).lower() in {"pump", "pump.fun", "pumpfun"} else launch
    bits = []
    if name == "หมูชาซู" or "หมูชาซู" in (hit.get("name") or ""):
        bits.append("The name หมูชาซู is Thai for moo cha su (char siu, or Chinese BBQ pork).")
    elif hit.get("description"):
        desc = hit["description"].replace("\n", " ").strip()
        bits.append(desc if len(desc) <= 180 else desc[:177] + "…")
    else:
        if platform:
            bits.append(f"{name} is a Solana memecoin launched on {platform}.")
        else:
            bits.append(f"{name} is a Solana memecoin.")
    return " ".join(bits)


def format_alert(hit: dict, when: datetime, used: int, cap: int = DAILY_CAP) -> str:
    mint = hit["address"]
    lines = [
        f"Smart cluster under $1M: {hit['name']} ({hit['symbol']})"
        + (f"  [{used} of {cap} today]" if cap else ""),
        "",
        f"Mint: {mint}",
        f"Market cap: {fmt_usd(hit['mc'])} · Liquidity: {fmt_usd(hit['liq'])} · Age: {fmt_age(hit['age_h'])}",
        f"{hit['wallets']} non-bot wallets net-bought {fmt_usd(hit['buy_usd'])} in the last hour",
        f"Buys vs sells (1h): {hit['buys']:,} / {hit['sells']:,}",
        f"Top 10 holders: {hit['top10'] * 100:.0f}%",
        "",
        f"Meta: {narrative(hit)}",
    ]
    extras = []
    if hit.get("website"):
        extras.append(f"Website: {hit['website']}")
    if hit.get("twitter"):
        extras.append(f"X: {hit['twitter']}")
    if extras:
        lines.append(" · ".join(extras))
    lines.extend(
        [
            "",
            f"GMGN: https://gmgn.ai/sol/token/{mint}",
            f"DexScreener: https://dexscreener.com/solana/{mint}",
            "",
            EXIT_LINE,
        ]
    )
    return "\n".join(lines)


def qualify(cards: list[dict], when: datetime, state: dict) -> list[dict]:
    hits = []
    for card in cards:
        if not isinstance(card, dict) or not card.get("address"):
            continue
        hit = evaluate(card, when)
        if not hit:
            continue
        if in_cooldown(state, hit["address"], when):
            continue
        hits.append(hit)
    hits.sort(key=lambda h: (-h["buy_usd"], -h["wallets"]))
    budget = remaining_budget(state, when)
    return hits[:budget]


def is_quiet(when: datetime) -> bool:
    return when.astimezone(ET).hour < QUIET_UNTIL_HOUR


def list_capture_dirs(repo: Path) -> list[Path]:
    captures = repo / "captures"
    if not captures.is_dir():
        return []
    dirs = [
        p
        for p in captures.iterdir()
        if p.is_dir() and folder_time(p.name) and inflow_path(p).is_file()
    ]
    return sorted(dirs, key=lambda p: folder_time(p.name) or datetime.min.replace(tzinfo=ET))


def replay(repo: Path, enrich_lore: bool = False) -> int:
    state = empty_state()
    by_day: dict[str, list[dict]] = {}
    suzy = []
    skipped_quiet = 0
    missing = 0
    for folder in list_capture_dirs(repo):
        when = capture_time(folder)
        # Prefer the folder name for a stable historical clock (meta/asof can drift).
        named = folder_time(folder.name)
        if named:
            when = named
        try:
            cards = load_cards(inflow_path(folder))
        except (OSError, ValueError, json.JSONDecodeError):
            missing += 1
            continue
        if is_quiet(when):
            skipped_quiet += 1
            continue
        hits = qualify(cards, when, state)
        for hit in hits:
            if enrich_lore:
                hit = enrich(hit)
            record_alert(state, hit, when, folder.name)
            rec = {
                "day": day_key(when),
                "et": when.strftime("%Y-%m-%d %H:%M"),
                "symbol": hit["symbol"],
                "address": hit["address"],
                "buy_usd": round(hit["buy_usd"], 2),
                "wallets": hit["wallets"],
                "mc": round(hit["mc"]),
                "capture": folder.name,
            }
            by_day.setdefault(rec["day"], []).append(rec)
            if hit["address"].startswith("HLXa8Tg"):
                suzy.append(rec)
    print("SMART CLUSTER REPLAY (dry, in-memory state, cap 3/day, 6h cooldown)")
    print(f"captures={len(list_capture_dirs(repo))} quiet_skipped={skipped_quiet} unreadable={missing}")
    total = 0
    for day, recs in by_day.items():
        total += len(recs)
        over = " ERROR over cap" if len(recs) > DAILY_CAP else ""
        names = ", ".join(
            f"{r['symbol']} ${r['buy_usd']:.0f}/{r['wallets']}w @{r['et'][11:]} mc={fmt_usd(r['mc'])}"
            for r in recs
        )
        print(f"{day}: {len(recs)} alert{'s' if len(recs) != 1 else ''}{over} — {names}")
    print(f"total alerts={total} days={len(by_day)} max_per_day={max((len(v) for v in by_day.values()), default=0)}")
    if suzy:
        print("Suzy under the cap:")
        for r in suzy:
            print(f"  {r['et']} mc={fmt_usd(r['mc'])} wallets={r['wallets']} bought={fmt_usd(r['buy_usd'])} capture={r['capture']}")
    else:
        print("Suzy under the cap: not in the top 3 on any day")
    return 0


def run_once(args: argparse.Namespace) -> int:
    repo = Path(args.repo).resolve() if args.repo else REPO
    now = parse_iso(args.now) or datetime.now(ET)
    if args.capture:
        folder = Path(args.capture)
        if not folder.is_absolute():
            folder = repo / folder
    elif args.inflow:
        inflow = Path(args.inflow)
        if not inflow.is_absolute():
            inflow = repo / inflow
        folder = inflow.parent
    else:
        try:
            folder = discover_latest(repo)
        except FileNotFoundError as exc:
            log(str(exc))
            return 1
    path = inflow_path(folder) if not args.inflow else (
        Path(args.inflow) if Path(args.inflow).is_absolute() else repo / args.inflow
    )
    if not path.is_file():
        log(f"missing inflow file: {path}")
        return 1
    when = capture_time(folder)
    named = folder_time(folder.name)
    if named:
        when = named
    # Quiet hours follow the wall clock so a late rerun at 1 AM cannot send.
    clock = now
    if is_quiet(clock):
        log(f"quiet hours ({clock.strftime('%Y-%m-%d %H:%M %Z')}); no send")
        print("NO_ALERTS")
        return 0
    try:
        cards = load_cards(path)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        log(f"failed to read {path}: {exc}")
        return 1
    state_path = Path(args.state) if args.state else repo / "data" / "smart-cluster-state.json"
    if args.state and not Path(args.state).is_absolute():
        state_path = repo / args.state
    state = load_state(state_path)
    hits = qualify(cards, when, state)
    if not hits:
        log(f"no qualifying clusters in {folder.name} as of {when.strftime('%Y-%m-%d %H:%M %Z')}")
        print("NO_ALERTS")
        return 0
    messages = []
    already = len(sent_today(state, when))
    for i, hit in enumerate(hits, start=1):
        hit = enrich(hit)
        messages.append(format_alert(hit, when, already + i))
        if not args.dry_run:
            record_alert(state, hit, when, folder.name)
    if not args.dry_run:
        save_state(state_path, state)
    else:
        log(f"dry-run: would send {len(hits)} alert(s) from {folder.name}; state not written")
    print("\n\n---\n\n".join(messages))
    return 0


def main() -> int:
    p = argparse.ArgumentParser(description="Smart cluster under $1M alert")
    p.add_argument("--dry-run", action="store_true", help="evaluate but do not write state")
    p.add_argument("--replay", action="store_true", help="walk historical captures; never writes state")
    p.add_argument("--capture", help="capture folder (e.g. captures/2026-12-06-1614)")
    p.add_argument("--inflow", help="path to inflow-api.json")
    p.add_argument("--state", help="state JSON path (default data/smart-cluster-state.json)")
    p.add_argument("--repo", help="repo root (default: parent of tools/)")
    p.add_argument("--now", help="override wall clock, ISO-8601, for quiet-hours tests")
    args = p.parse_args()
    try:
        if args.replay:
            repo = Path(args.repo).resolve() if args.repo else REPO
            return replay(repo)
        return run_once(args)
    except Exception as exc:
        log(f"smart_cluster_alert failed: {exc}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
