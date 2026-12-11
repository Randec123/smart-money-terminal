/* WickHound Terminal — live public-market data + GMGN snapshot tabs. */
"use strict";

const GT = "https://api.geckoterminal.com/api/v2";
const DS = "https://api.dexscreener.com";
const CG = "https://api.coingecko.com/api/v3";
const SMART_JSON = "data/smart-money.json";
const HL_SMART_JSON = "data/hl-smart.json";
const CHAIN_VOL_JSON = "data/chain-volume.json";
const BIG_BUYS_JSON = "data/big-buys.json";
const LS_BIG_BUYS = "smt-big-buys-v1";
const LS_HL_TICKER = "smt-hl-ticker-v1";
const CANDLE_UP = "#26c6da";
const CANDLE_DOWN = "#e8eef5";

const INTERVAL = {
  majors: 60_000,
  trending: 60_000,
  newPools: 60_000,
  boosts: 60_000,
  trades: 60_000,
  candles: 60_000,
  smartMoney: 5 * 60_000,
  watchlist: 60_000,
};

const MAJORS_SPEC = [
  { id: "bitcoin", symbol: "BTC" },
  { id: "ethereum", symbol: "ETH" },
  { id: "solana", symbol: "SOL" },
  { id: "hyperliquid", symbol: "HYPE" },
  { id: "binancecoin", symbol: "BNB" },
  { id: "ripple", symbol: "XRP" },
  { id: "dogecoin", symbol: "DOGE" },
  { id: "zcash", symbol: "ZEC" },
  { id: "sui", symbol: "SUI" },
  { id: "chainlink", symbol: "LINK" },
];

const NAV = [
  { id: "alerts", label: "Live Alerts", kind: "snap" },
  { id: "bigbuys", label: "Big Buys", kind: "snap" },
  { id: "terminal", label: "Terminal", kind: "live" },
  { id: "chains", label: "Chain Volume", kind: "snap" },
  { id: "early", label: "Early Runner", kind: "live" },
  { id: "accumulation", label: "Accumulation", kind: "snap" },
  { id: "flow", label: "Flow", kind: "live" },
  { id: "watchlist", label: "Watchlist", kind: "live" },
  { id: "hl-smart", label: "HL Stock Perps", kind: "snap" },
  { id: "kol", label: "KOL Signals", kind: "snap" },
  { id: "nansen", label: "Nansen Scan", kind: "snap" },
  { id: "fib", label: "Fib Pullback", kind: "live" },
  { id: "custom", label: "Custom Alerts", kind: "live" },
  { id: "whales", label: "Whale Flow", kind: "live" },
  { id: "tracked", label: "Tracked Wallets", kind: "live" },
];

const MOBILE_TABS = [
  { id: "trending", label: "Trending" },
  { id: "early", label: "Early" },
  { id: "alerts", label: "Alerts" },
  { id: "bigbuys", label: "Big Buys" },
  { id: "accumulation", label: "Accum." },
  { id: "charts", label: "Charts" },
  { id: "watchlist", label: "Watch" },
  { id: "hl-smart", label: "HL" },
  { id: "chains", label: "Chains" },
  { id: "fib", label: "Fib" },
  { id: "whales", label: "Whales" },
  { id: "wallets", label: "Wallets" },
];

const TF = {
  m1: { label: "1m", path: "minute", aggregate: 1 },
  m5: { label: "5m", path: "minute", aggregate: 5 },
  m15: { label: "15m", path: "minute", aggregate: 15 },
  h1: { label: "1H", path: "hour", aggregate: 1 },
  h4: { label: "4H", path: "hour", aggregate: 4 },
};

const GT_NET = {
  solana: "solana", ethereum: "eth", eth: "eth", bsc: "bsc",
  base: "base", arbitrum: "arbitrum", polygon: "polygon_pos",
  avalanche: "avax", optimism: "optimism",
};
const GMGN_CHAIN = { solana: "sol", ethereum: "eth", eth: "eth", bsc: "bsc", base: "base" };
const LS_WATCH = "smt-watchlist-v1";
const LS_ALERTS = "smt-alerts-v1";
const LS_TREND_WIN = "smt-trend-win-v1";
const LS_EARLY_FIRED = "smt-early-fired-v1";

const state = {
  nav: "terminal",
  mobileTab: "trending",
  listTab: "trending",
  trendWin: (function () { const v = loadJson(LS_TREND_WIN, "5m"); return v === "1h" || v === "24h" ? v : "5m"; })(),
  majors: [], majorsAt: null, majorsErr: null,
  trending: [], trendingAt: null, trendingErr: null,
  trendingByWin: { "5m": [], "1h": [], "24h": [] },
  trendingAtByWin: { "5m": null, "1h": null, "24h": null },
  trendingErrByWin: { "5m": null, "1h": null, "24h": null },
  newPools: [], newPoolsAt: null, newPoolsErr: null,
  boosts: [], boostsAt: null, boostsErr: null, boostPrices: {},
  selected: null,
  candles: [], candlesAt: null, candlesErr: null,
  trades: [], tradesAt: null, tradesErr: null,
  tf: "m15",
  smart: null, smartAt: null, smartFetchedAt: null, smartErr: null,
  watchlist: loadJson(LS_WATCH, []),
  watchData: {}, watchAt: null,
  customAlerts: loadJson(LS_ALERTS, []),
  firedAlerts: {},
  searchQ: "", searchResults: [], searchErr: null, searchAt: null,
  expanded: {},
  rateLimitedUntil: 0,
  caInput: "",
  alertDraft: { condition: "above", price: "" },
  hlSmart: null, hlSmartAt: null, hlSmartErr: null,
  hlTicker: loadJson(LS_HL_TICKER, "AAPL"),
  hlTf: "1d",
  bigBuys: null, bigBuysErr: null, bigBuysAt: null,
  chainVol: null, chainVolErr: null, chainDay: null, chainRange: 30,
};

let chart = null, candleSeries = null, volSeries = null, chartHost = null;
let hlChart = null, hlCandleSeries = null, hlVolSeries = null, hlChartHost = null;
let chartFittedFor = "";
let mq = window.matchMedia("(max-width: 768px)");
let pollers = [];
let tokenAbort = null;
let searchTimer = null;

function isMobile() { return mq.matches; }

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const v = JSON.parse(raw);
    return v ?? fallback;
  } catch { return fallback; }
}
function saveJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ }
}

const GT_HOST = "api.geckoterminal.com";
const GT_GAP_MS = 2200;
const HOST_LABEL = {
  "api.geckoterminal.com": "GeckoTerminal",
  "api.dexscreener.com": "DexScreener",
  "api.coingecko.com": "CoinGecko",
  "solana-rpc.publicnode.com": "Solana RPC",
  "api.rugcheck.xyz": "RugCheck",
  "api.gopluslabs.io": "GoPlus",
};

const hostState = {}; // host -> { until, backoffMs, netBackoffMs }
let gtNextAt = 0;
let gtLock = Promise.resolve();

function hostOf(url) { try { return new URL(url, location.href).host; } catch { return ""; } }
function hostStateFor(host) {
  if (!hostState[host]) hostState[host] = { until: 0, backoffMs: 2000, netBackoffMs: 0 };
  return hostState[host];
}
function hostBlocked(url) { return Date.now() < (hostStateFor(hostOf(url)).until || 0); }
function gtBlocked() { return Date.now() < (hostStateFor(GT_HOST).until || 0); }
function refreshRateLimitedUntil() {
  const now = Date.now();
  let max = 0;
  for (const st of Object.values(hostState)) {
    if (st.until - now > 5000) max = Math.max(max, st.until);
  }
  state.rateLimitedUntil = max;
}
function noteBackoff(url, ms) {
  hostStateFor(hostOf(url)).until = Date.now() + ms;
  refreshRateLimitedUntil();
}
function clearHostBackoff(url) {
  const st = hostStateFor(hostOf(url));
  st.until = 0;
  st.backoffMs = 2000;
  st.netBackoffMs = 0;
  refreshRateLimitedUntil();
}
function activeBackoffs(minMs = 5000) {
  const now = Date.now();
  return Object.entries(hostState)
    .filter(([, st]) => st.until - now > minMs)
    .sort((a, b) => b[1].until - a[1].until)
    .map(([host, st]) => ({
      host,
      label: HOST_LABEL[host] || host,
      until: st.until,
    }));
}
function backoffStatusText(style) {
  const list = activeBackoffs(5000);
  if (!list.length) return null;
  if (style === "stamp") {
    return list.map((b) => b.label + " until " + formatEtClock(new Date(b.until))).join(", ").replace(/^/, "backing off ");
  }
  if (list.length === 1) {
    return list[0].label + " backoff until " + formatEtClock(new Date(list[0].until));
  }
  return "Backoff: " + list.map((b) => b.label + " until " + formatEtClock(new Date(b.until))).join(", ");
}
async function spaceGtCall() {
  let release;
  const prev = gtLock;
  gtLock = new Promise((r) => { release = r; });
  try {
    await prev;
    const wait = gtNextAt - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    gtNextAt = Date.now() + GT_GAP_MS;
  } finally {
    release();
  }
}
async function fetchJson(url, { signal, timeout = 20000, cacheBust = false } = {}) {
  if (hostBlocked(url)) {
    const err = new Error("Backing off after a 429");
    err.code = "BACKOFF";
    throw err;
  }
  if (hostOf(url) === GT_HOST) await spaceGtCall();
  if (hostBlocked(url)) {
    const err = new Error("Backing off after a 429");
    err.code = "BACKOFF";
    throw err;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  const onAbort = () => ctrl.abort();
  if (signal) signal.addEventListener("abort", onAbort);
  const finalUrl = cacheBust ? url + (url.includes("?") ? "&" : "?") + "_=" + Date.now() : url;
  try {
    let res;
    try {
      res = await fetch(finalUrl, { signal: ctrl.signal, headers: { Accept: "application/json" } });
    } catch (netErr) {
      // A 429 from GeckoTerminal arrives without CORS headers, so the browser reports a network/CORS error.
      if (netErr.name !== "AbortError" && hostOf(url) !== location.host) {
        const host = hostOf(url);
        const st = hostStateFor(host);
        let wait;
        if (host === GT_HOST) {
          // GeckoTerminal's free limit is ~30 req/min, so a short pause is enough.
          st.netBackoffMs = st.netBackoffMs ? Math.min(Math.round(st.netBackoffMs * 1.5), 30000) : 15000;
          wait = st.netBackoffMs;
        } else {
          wait = 8000;
        }
        noteBackoff(url, wait);
        const err = new Error("Request blocked or rate limited; backing off");
        err.code = "429";
        throw err;
      }
      throw netErr;
    }
    if (res.status === 429) {
      const st = hostStateFor(hostOf(url));
      const ra = res.headers.get("Retry-After");
      const isGt = hostOf(url) === GT_HOST;
      let wait;
      if (ra && /^\d+$/.test(ra)) wait = Math.min(Math.max(Number(ra) * 1000, 5000), isGt ? 60000 : 120000);
      else if (isGt) wait = Math.min(Math.max(st.backoffMs * 1.5, 15000), 30000);
      else wait = Math.min(Math.max(st.backoffMs * 2, 15000), 120000);
      st.backoffMs = wait;
      noteBackoff(url, wait);
      const err = new Error("Rate limited (429); backing off");
      err.code = "429";
      throw err;
    }
    if (!res.ok) {
      const err = new Error("HTTP " + res.status);
      err.code = res.status;
      throw err;
    }
    clearHostBackoff(url);
    return await res.json();
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

function num(v) {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}
function trimNum(v) {
  if (v >= 100) return v.toFixed(0);
  if (v >= 10) return v.toFixed(1);
  const s = v.toFixed(2);
  return s.replace(/\.?0+$/, "") || s;
}
function subNum(n) {
  const map = ["₀","₁","₂","₃","₄","₅","₆","₇","₈","₉"];
  return String(n).split("").map((ch) => map[Number(ch)] ?? ch).join("");
}
// Right-side big number in token rows: market cap (else FDV), else price.
function rowCapParts(obj) {
  const cap = capParts(obj);
  if (cap.value != null && cap.value > 0) {
    return { text: formatUsd(cap.value, "size"), kind: cap.kind || "MC" };
  }
  return { text: formatUsd(obj?.price), kind: null };
}
function rowCapDisplay(obj) {
  const r = rowCapParts(obj);
  if (!r.kind) return h("div", { class: "mono row-cap", text: r.text });
  return h("div", { class: "mono row-cap" }, r.text, h("span", { class: "row-cap-kind", text: " " + r.kind }));
}
// Left-side inline slot next to the ticker: price (the cap now sits on the right).
function priceInline(obj) {
  return h("span", { class: "cap-inline mono price-inline" }, "· ", h("span", { class: "cap-val", text: formatUsd(obj?.price) }));
}

/* Token age (Dec 9, 2026). Timestamps come from the data files (GMGN createdAt /
   poolOpenedAt in data/smart-money.json, GeckoTerminal pool createdAt in
   data/whale-buys.json) or from live GeckoTerminal / DexScreener pools. The age is
   computed here from the timestamp, so it stays current between refreshes.
   Earliest known time wins per token address. Rows with no known time show nothing. */
const tokenAgeIndex = new Map();
function ageToMs(v) {
  if (v == null || v === "" || v === 0) return null;
  if (typeof v === "number" || /^\d+(\.\d+)?$/.test(String(v))) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n < 1e12 ? n * 1000 : n;
  }
  const t = new Date(v).getTime();
  return Number.isFinite(t) && t > 0 ? t : null;
}
function noteTokenAge(net, addr, ...times) {
  if (!addr) return;
  const k = capCacheKey(net, addr);
  for (const v of times) {
    const ms = ageToMs(v);
    if (ms == null) continue;
    const prev = tokenAgeIndex.get(k);
    if (prev == null || ms < prev) tokenAgeIndex.set(k, ms);
  }
}
function noteTokenAges(list) {
  for (const t of list || []) {
    if (!t) continue;
    noteTokenAge(t.network || t.net || t.chain, t.address || t.mint, t.createdAt, t.createdTs, t.poolOpenedAt);
  }
}
function tokenAgeMs(obj) {
  if (!obj) return null;
  let best = null;
  const consider = (v) => { const ms = ageToMs(v); if (ms != null && (best == null || ms < best)) best = ms; };
  consider(obj.createdAt);
  consider(obj.createdTs);
  const addr = obj.address || obj.mint;
  if (addr) {
    const hit = tokenAgeIndex.get(capCacheKey(obj.network || obj.net || obj.chain, addr));
    if (hit != null && (best == null || hit < best)) best = hit;
  }
  return best;
}
// Compact age like "12m", "5h", "3d"; null when unknown.
function tokenAgeText(obj) {
  const ms = tokenAgeMs(obj);
  if (ms == null) return null;
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return s + "s";
  if (s < 3600) return Math.floor(s / 60) + "m";
  if (s < 86400) return Math.floor(s / 3600) + "h";
  return Math.floor(s / 86400) + "d";
}
// Inline "· 5h" next to the price, same muted style as the inline price / MC.
function ageInline(obj) {
  const a = tokenAgeText(obj);
  if (!a) return null;
  return h("span", { class: "cap-inline mono age-inline", title: "Token age" }, "· ", h("span", { class: "cap-val", text: a }));
}
function formatUsd(n, kind) {
  if (n == null || !Number.isFinite(n)) return "—";
  const sign = n < 0 ? "−" : "";
  const v = Math.abs(n);
  if (kind === "size" || v >= 1000) {
    if (v >= 1e9) return sign + "$" + trimNum(v / 1e9) + "B";
    if (v >= 1e6) return sign + "$" + trimNum(v / 1e6) + "M";
    if (v >= 1e3) return sign + "$" + trimNum(v / 1e3) + "K";
    return sign + "$" + v.toFixed(2);
  }
  if (v >= 100) return sign + "$" + v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (v >= 1) return sign + "$" + v.toFixed(v >= 10 ? 2 : 4);
  if (v >= 0.01) return sign + "$" + v.toFixed(5);
  if (v === 0) return "$0";
  const exp = Math.floor(Math.log10(v));
  if (exp <= -5) {
    const zeros = -exp - 1;
    const lead = Math.round(v * Math.pow(10, -exp) * 100) / 100;
    if (zeros >= 2 && zeros <= 12) {
      const tail = String(lead).replace(".", "").replace(/^0+/, "") || "0";
      return sign + "$0.0" + subNum(zeros) + tail;
    }
  }
  return sign + "$" + v.toPrecision(4).replace(/e-/, "e−");
}
const CAP_TTL_MS = 60_000;
const CAP_BATCH = 30;
const capCache = new Map();
const capPending = new Set();
let capFlushTimer = null;
let capFlushBusy = false;

function capDsChain(net) {
  const map = { eth: "ethereum", polygon_pos: "polygon", avax: "avalanche" };
  return map[net] || net || "solana";
}
function capCacheKey(net, addr) { return capDsChain(net) + ":" + addr; }
function shortAsOf(s) {
  if (!s) return "snapshot";
  const m = String(s).match(/^(.+? ET)/);
  return m ? m[1] : String(s);
}
function rememberCap(net, addr, mc, fdv) {
  if (!addr) return;
  capCache.set(capCacheKey(net, addr), { mc: num(mc), fdv: num(fdv), at: Date.now(), checked: true });
}
function capFromCache(net, addr) {
  if (!addr) return null;
  const hit = capCache.get(capCacheKey(net, addr));
  if (!hit || Date.now() - hit.at > CAP_TTL_MS) return null;
  if (hit.mc != null && hit.mc > 0) return { value: hit.mc, kind: "MC" };
  if (hit.fdv != null && hit.fdv > 0) return { value: hit.fdv, kind: "FDV" };
  return { value: null, kind: null, checked: true };
}
function findLiveToken(net, addr) {
  if (!addr) return null;
  const wantNet = capDsChain(net);
  const lists = [state.trending, state.newPools];
  if (state.trendingByWin) {
    lists.push(state.trendingByWin["5m"], state.trendingByWin["1h"], state.trendingByWin["24h"]);
  }
  if (typeof whale !== "undefined") lists.push(whale.globalPools);
  if (typeof fib !== "undefined") lists.push(fib.candidates);
  if (state.selected) lists.push([state.selected]);
  if (state.watchData) lists.push(Object.values(state.watchData));
  for (const list of lists) {
    for (const t of list || []) {
      if (t && t.address === addr && capDsChain(t.network || t.chain) === wantNet) return t;
    }
  }
  return null;
}
function capParts(obj) {
  if (!obj) return { value: null, kind: null, own: false };
  const ownMc = num(obj.mc);
  if (ownMc != null && ownMc > 0) return { value: ownMc, kind: "MC", own: true };
  const ownFdv = num(obj.fdv);
  if (ownFdv != null && ownFdv > 0) return { value: ownFdv, kind: "FDV", own: true };
  const net = obj.network || obj.chain || "solana";
  const addr = obj.address || obj.mint;
  const live = findLiveToken(net, addr);
  if (live && live !== obj) {
    const fromLive = capParts(live);
    if (fromLive.value != null) return fromLive;
  }
  const info = addr && typeof tracked !== "undefined" && tracked.mintInfo ? tracked.mintInfo[addr] : null;
  if (info) {
    if (num(info.mc) > 0) return { value: num(info.mc), kind: "MC", own: false };
    if (num(info.fdv) > 0) return { value: num(info.fdv), kind: "FDV", own: false };
  }
  const cached = capFromCache(net, addr);
  if (cached && cached.value != null) return { value: cached.value, kind: cached.kind, own: false };
  return { value: null, kind: null, own: false, checked: !!(cached && cached.checked) };
}
function formatCap(obj, opts) {
  const cap = capParts(obj);
  if (cap.value == null) return "—";
  let s = formatUsd(cap.value, "size") + " " + cap.kind;
  const isSnap = (opts?.snapshot || obj?.source === "snapshot") && cap.own;
  if (isSnap) s += " as of " + shortAsOf(opts?.asOf || state.smart?.asOfET);
  return s;
}
function capSuffix(obj, opts) {
  const s = formatCap(obj, opts);
  return s && s !== "—" ? " · " + s : "";
}
function capInline(obj, opts) {
  const cap = capParts(obj);
  const main = cap.value == null ? "—" : formatUsd(cap.value, "size") + " " + cap.kind;
  const kids = ["· ", h("span", { class: "cap-val", text: main })];
  const isSnap = (opts?.snapshot || obj?.source === "snapshot") && cap.own;
  if (isSnap) kids.push(" ", h("span", { class: "cap-asof", text: "as of " + shortAsOf(opts?.asOf || state.smart?.asOfET) }));
  return h("span", { class: "cap-inline mono" }, ...kids);
}
function requestCaps(items) {
  if (!items || !items.length) return;
  let added = false;
  for (const it of items) {
    if (!it) continue;
    const addr = it.address || it.mint;
    if (!addr) continue;
    if ((num(it.mc) > 0) || (num(it.fdv) > 0)) continue;
    const net = it.network || it.chain || "solana";
    const live = findLiveToken(net, addr);
    if (live && ((num(live.mc) > 0) || (num(live.fdv) > 0))) continue;
    const cached = capFromCache(net, addr);
    if (cached) continue;
    const k = capCacheKey(net, addr);
    if (!capPending.has(k)) { capPending.add(k); added = true; }
  }
  if (added) scheduleCapFlush();
}
function scheduleCapFlush() {
  if (capFlushTimer || capFlushBusy) return;
  capFlushTimer = setTimeout(flushCapQueue, 80);
}
function refreshVisibleCaps() {
  if (document.hidden) return;
  if (softRefreshLiveLists()) { /* list + chart stats */ }
  if (typeof onWhaleView === "function" && onWhaleView()) refreshWhaleBody();
  if (typeof onTrackedView === "function" && onTrackedView()) refreshTrackedBody();
  const views = ["watchlist", "fib", "alerts", "accumulation", "flow", "kol", "early"];
  if (views.includes(state.nav) || (isMobile() && ["watchlist", "fib", "alerts", "accumulation", "early"].includes(state.mobileTab))) {
    renderWorkspace();
  }
}
async function flushCapQueue() {
  capFlushTimer = null;
  if (!capPending.size || capFlushBusy) return;
  capFlushBusy = true;
  const grouped = {};
  for (const k of capPending) {
    const i = k.indexOf(":");
    const chain = k.slice(0, i);
    const addr = k.slice(i + 1);
    (grouped[chain] || (grouped[chain] = [])).push(addr);
  }
  let filled = false;
  try {
    for (const [chain, addrs] of Object.entries(grouped)) {
      const unique = [...new Set(addrs)];
      for (let i = 0; i < unique.length; i += CAP_BATCH) {
        const batch = unique.slice(i, i + CAP_BATCH);
        for (const a of batch) capPending.delete(chain + ":" + a);
        try {
          const pairs = await fetchJson(DS + "/tokens/v1/" + chain + "/" + batch.join(","));
          const best = {};
          for (const p of Array.isArray(pairs) ? pairs : []) {
            const a = p.baseToken?.address;
            if (!a) continue;
            const cur = best[a];
            if (!cur || (num(p.liquidity?.usd) || 0) > (num(cur.liquidity?.usd) || 0)) best[a] = p;
          }
          const now = Date.now();
          for (const a of batch) {
            const p = best[a];
            capCache.set(chain + ":" + a, {
              mc: num(p?.marketCap), fdv: num(p?.fdv), at: now, checked: true,
              chgM5: num(p?.priceChange?.m5), chgH1: num(p?.priceChange?.h1),
              volM5: num(p?.volume?.m5), liq: num(p?.liquidity?.usd),
              buysM5: num(p?.txns?.m5?.buys), sellsM5: num(p?.txns?.m5?.sells),
              createdAt: p?.pairCreatedAt || null,
            });
            noteTokenAge(chain, a, p?.pairCreatedAt);
            if (p) filled = true;
            if (tracked.mintInfo && tracked.mintInfo[a]) {
              tracked.mintInfo[a].mc = num(p?.marketCap);
              tracked.mintInfo[a].fdv = num(p?.fdv);
              if (!tracked.mintInfo[a].symbol && p?.baseToken?.symbol) tracked.mintInfo[a].symbol = p.baseToken.symbol;
            }
          }
        } catch {
          const now = Date.now();
          for (const a of batch) {
            const k = chain + ":" + a;
            if (!capCache.has(k)) capCache.set(k, { mc: null, fdv: null, at: now, checked: true });
          }
        }
      }
    }
  } finally {
    capFlushBusy = false;
  }
  if (capPending.size) scheduleCapFlush();
  if (filled) refreshVisibleCaps();
}
function formatPct(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  const sign = n > 0 ? "+" : n < 0 ? "−" : "";
  const abs = Math.abs(n);
  if (abs >= 1000) {
    const k = abs / 1000;
    const body = k >= 10 ? k.toFixed(0) : k.toFixed(1).replace(/\.0$/, "");
    return sign + body + "K%";
  }
  return sign + abs.toFixed(abs >= 100 ? 0 : abs >= 10 ? 1 : 2) + "%";
}
function formatHolders(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n >= 1000) {
    const k = n / 1000;
    return k.toFixed(k >= 10 ? 0 : 1).replace(/\.0$/, "") + "K";
  }
  return n.toLocaleString("en-US");
}
function formatSignedUsd(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  const sign = n > 0 ? "+" : n < 0 ? "−" : "";
  return sign + formatUsd(Math.abs(n), "size");
}
function pctClass(n) {
  if (n == null || !Number.isFinite(n) || n === 0) return "";
  return n > 0 ? "up" : "down";
}
function shortCa(address) {
  if (!address) return "—";
  if (address.length <= 10) return address;
  return address.slice(0, 4) + "…" + address.slice(-4);
}
function formatET(date, withSeconds) {
  if (!date) return "—";
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "—";
  const opts = { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true };
  if (withSeconds) opts.second = "2-digit";
  return new Intl.DateTimeFormat("en-US", opts).format(d) + " ET";
}
function formatEtDayClock(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "—";
  const day = (x) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }).format(x);
  const clock = formatEtClock(d);
  return day(d) === day(new Date()) ? clock : day(d) + ", " + clock;
}
function formatEtClock(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true,
  }).format(d) + " ET";
}
function formatAge(iso) {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return s + "s";
  if (s < 3600) return Math.floor(s / 60) + "m";
  if (s < 86400) return Math.floor(s / 3600) + "h";
  return Math.floor(s / 86400) + "d";
}
function ratio(buys, sells) {
  if (buys == null || sells == null) return null;
  if (sells === 0) return buys > 0 ? Infinity : null;
  return buys / sells;
}
function formatRatio(buys, sells) {
  const r = ratio(buys, sells);
  if (r == null) return "—";
  if (!Number.isFinite(r)) return "∞";
  return r.toFixed(r >= 10 ? 1 : 2) + "×";
}
function chainLabel(network) {
  if (!network) return "";
  if (network === "solana") return "Solana";
  if (network === "ethereum" || network === "eth") return "Ethereum";
  if (network === "bsc") return "BSC";
  return network.charAt(0).toUpperCase() + network.slice(1);
}
function dsUrl(network, address) {
  const c = network === "eth" ? "ethereum" : network;
  return "https://dexscreener.com/" + c + "/" + address;
}
function gmgnUrl(network, address) {
  const c = GMGN_CHAIN[network] || (network === "solana" ? "sol" : network);
  return c && address ? "https://gmgn.ai/" + c + "/token/" + address : "";
}
function gtUrl(network, pool) {
  const net = GT_NET[network] || network;
  return pool ? "https://www.geckoterminal.com/" + net + "/pools/" + pool : "";
}

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
      else el.setAttribute(k, v === true ? "" : String(v));
    }
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
function toast(msg) {
  const el = document.getElementById("toast");
  el.hidden = false;
  el.textContent = msg;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, 2200);
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast("Copied " + shortCa(text)); }
  catch { toast("Could not copy"); }
}

function mapTx(tx) {
  const out = {};
  if (!tx) return out;
  for (const k of Object.keys(tx)) {
    const w = tx[k] || {};
    out[k] = { buys: num(w.buys) ?? 0, sells: num(w.sells) ?? 0, buyers: num(w.buyers) ?? 0, sellers: num(w.sellers) ?? 0 };
  }
  return out;
}
function mapInc(included) {
  const m = {};
  for (const x of included || []) m[x.id] = x;
  return m;
}
function poolToToken(pool, included) {
  const a = pool.attributes || {};
  const inc = mapInc(included);
  const baseRel = pool.relationships?.base_token?.data;
  const quoteRel = pool.relationships?.quote_token?.data;
  const base = baseRel && inc[baseRel.id];
  const quote = quoteRel && inc[quoteRel.id];
  const network = String(pool.id || "solana").split("_")[0] || "solana";
  const address = base?.attributes?.address || "";
  const chg = a.price_change_percentage || {};
  const vol = a.volume_usd || {};
  const name = base?.attributes?.name || String(a.name || "").split(" / ")[0] || "";
  const symbol = (base?.attributes?.symbol || String(a.name || "").split(" / ")[0] || "").toUpperCase();
  const tok = {
    id: network + ":" + (address || a.address),
    network, chainLabel: chainLabel(network), pool: a.address,
    dex: pool.relationships?.dex?.data?.id || "",
    createdAt: a.pool_created_at || null,
    address, name, symbol,
    quoteSymbol: (quote?.attributes?.symbol || "").toUpperCase(),
    price: num(a.base_token_price_usd),
    mc: num(a.market_cap_usd), fdv: num(a.fdv_usd), liquidity: num(a.reserve_in_usd),
    chg: { m5: num(chg.m5), m15: num(chg.m15), h1: num(chg.h1), h6: num(chg.h6), h24: num(chg.h24) },
    tx: mapTx(a.transactions),
    vol: { m5: num(vol.m5), m15: num(vol.m15), h1: num(vol.h1), h6: num(vol.h6), h24: num(vol.h24) },
    image: base?.attributes?.image_url || null,
    source: "live",
  };
  rememberCap(network, address, tok.mc, tok.fdv);
  noteTokenAge(network, address, tok.createdAt);
  return tok;
}
function dsPairToToken(p) {
  if (!p) return null;
  const network = p.chainId || "solana";
  const address = p.baseToken?.address || "";
  const tx = p.txns || {};
  const mappedTx = {};
  for (const k of Object.keys(tx)) {
    mappedTx[k] = { buys: num(tx[k]?.buys) ?? 0, sells: num(tx[k]?.sells) ?? 0, buyers: null, sellers: null };
  }
  const chg = p.priceChange || {};
  const vol = p.volume || {};
  const tok = {
    id: network + ":" + address, network, chainLabel: chainLabel(network),
    pool: p.pairAddress, dex: p.dexId || "",
    createdAt: p.pairCreatedAt ? new Date(p.pairCreatedAt).toISOString() : null,
    address, name: p.baseToken?.name || "", symbol: (p.baseToken?.symbol || "").toUpperCase(),
    quoteSymbol: (p.quoteToken?.symbol || "").toUpperCase(),
    price: num(p.priceUsd), mc: num(p.marketCap), fdv: num(p.fdv), liquidity: num(p.liquidity?.usd),
    chg: { m5: num(chg.m5), h1: num(chg.h1), h6: num(chg.h6), h24: num(chg.h24) },
    tx: mappedTx, vol: { m5: num(vol.m5), h1: num(vol.h1), h6: num(vol.h6), h24: num(vol.h24) },
    image: p.info?.imageUrl || null, source: "live",
  };
  rememberCap(network, address, tok.mc, tok.fdv);
  noteTokenAge(network, address, tok.createdAt);
  return tok;
}
function pickBestPair(pairs) {
  if (!pairs || !pairs.length) return null;
  return pairs.slice().sort((a, b) => (num(b.liquidity?.usd) || num(b.volume?.h24) || 0) - (num(a.liquidity?.usd) || num(a.volume?.h24) || 0))[0];
}
function gmgnToToken(row) {
  return {
    id: (row.chain || "solana") + ":" + row.address,
    network: row.chain || "solana", chainLabel: chainLabel(row.chain || "solana"),
    pool: "", dex: "", createdAt: row.createdAt || (row.createdTs ? new Date(row.createdTs * 1000).toISOString() : null), address: row.address, name: row.name, symbol: row.symbol,
    quoteSymbol: "SOL", price: num(row.price), mc: num(row.mc), fdv: num(row.mc), liquidity: null,
    chg: { h1: num(row.chg1h) }, tx: {}, vol: { h1: num(row.vol1h) }, image: null,
    holders: row.holders == null ? null : num(row.holders),
    insiderPct: row.insiderPct == null ? null : num(row.insiderPct),
    top10Pct: row.top10Pct == null ? null : num(row.top10Pct),
    sniperPct: row.sniperPct == null ? null : num(row.sniperPct),
    smartWalletCount: row.smartWalletCount == null ? null : num(row.smartWalletCount),
    kolCount: row.kolCount == null ? null : num(row.kolCount),
    source: "snapshot",
  };
}

function riskNotes(coin) {
  const notes = [];
  if (coin.insiderPct != null && coin.insiderPct >= 10) notes.push("Insider " + trimNum(coin.insiderPct) + "%");
  if (coin.top10Pct != null && coin.top10Pct >= 30) notes.push("Top 10 " + trimNum(coin.top10Pct) + "%");
  if (coin.sniperPct != null && coin.sniperPct >= 10) notes.push("Snipers " + trimNum(coin.sniperPct) + "%");
  return notes;
}
function snapshotCoins() { return (state.smart?.trending || []).map(gmgnToToken); }
function isDuplicateTicker(coin, list) {
  const src = list || snapshotCoins();
  return src.filter((c) => c.symbol === coin.symbol).length > 1;
}
function flowTokenKeys(coin) { return [coin.symbol, coin.name].filter(Boolean).map((s) => s.toLowerCase()); }
function smartFlows() { return state.smart?.smartFlows || []; }
function flowsFor(coin) {
  const keys = flowTokenKeys(coin);
  return smartFlows().filter((f) => {
    const token = String(f.token || "").toLowerCase();
    if (keys.includes(token)) return true;
    if (token === "maxcoin" && (keys.includes("max") || keys.includes("maxcoin"))) return true;
    return false;
  });
}
function coinsForFlowToken(token) {
  const key = String(token || "").toLowerCase();
  return snapshotCoins().filter((c) => {
    const keys = flowTokenKeys(c);
    return keys.includes(key) || (key === "maxcoin" && (keys.includes("max") || keys.includes("maxcoin")));
  });
}
function earlyAccFor(coin) {
  const flows = flowsFor(coin);
  const firstBuys = flows.filter((f) => f.action === "First Buy");
  const buyMore = flows.filter((f) => f.action === "Buy More");
  if (firstBuys.length === 0 && buyMore.length === 0) {
    return { value: "—", detail: "No smart First Buy or Buy More for this token in the GMGN Smart Net Inflow snapshot." };
  }
  const bits = [];
  if (firstBuys.length) bits.push(firstBuys.length + " First Buy" + (firstBuys.length === 1 ? "" : "s") + " (" + firstBuys.map((f) => formatSignedUsd(f.usd)).join(", ") + ")");
  if (buyMore.length) bits.push(buyMore.map((f) => formatSignedUsd(f.usd) + " Buy More").join(", "));
  let detail = bits.join("; ") + " in the GMGN Smart Net Inflow snapshot.";
  if (coin.symbol === "Sakura" || coin.name === "Sakura") {
    detail += " The feed did not include a contract address; two Sakura tickers are on the 1h trending list.";
  }
  const headline = firstBuys.length >= 2 ? firstBuys.length + " First Buys"
    : firstBuys.length === 1 ? "First Buy"
    : buyMore.length ? "Buy More " + formatSignedUsd(buyMore[0].usd) : "—";
  return { value: headline, detail };
}
function accumulationFromFlows() {
  const byToken = new Map();
  for (const f of smartFlows()) {
    if (f.action !== "First Buy" && f.action !== "Buy More") continue;
    const list = byToken.get(f.token) || [];
    list.push(f);
    byToken.set(f.token, list);
  }
  const preferred = ["Sakura", "Maxcoin"];
  const tokens = [...preferred.filter((t) => byToken.has(t)), ...[...byToken.keys()].filter((t) => !preferred.includes(t))];
  return tokens.map((token) => {
    const flows = byToken.get(token) || [];
    const first = flows.filter((f) => f.action === "First Buy");
    const more = flows.filter((f) => f.action === "Buy More");
    const parts = [];
    if (first.length) parts.push(first.length + " First Buy" + (first.length === 1 ? "" : "s") + " (" + first.map((f) => formatSignedUsd(f.usd)).join(", ") + ")");
    if (more.length) parts.push(more.map((f) => formatSignedUsd(f.usd) + " Buy More").join(", "));
    let summary = parts.join("; ");
    if (token === "Sakura") summary += ". Feed had no CA; two Sakura tickers are on the trending list.";
    return { token, summary, coins: coinsForFlowToken(token) };
  });
}
function countOrDash(v) { return v == null || !Number.isFinite(v) ? "—" : String(v); }
async function loadMajors() {
  const ids = MAJORS_SPEC.map((m) => m.id).join(",");
  try {
    const data = await fetchJson(CG + "/simple/price?ids=" + ids + "&vs_currencies=usd&include_24hr_change=true");
    state.majors = MAJORS_SPEC.map((m) => ({
      symbol: m.symbol, price: num(data?.[m.id]?.usd), chg24: num(data?.[m.id]?.usd_24h_change),
    }));
    state.majorsAt = new Date();
    state.majorsErr = null;
    renderTicker(); renderStatus();
  } catch (e) {
    if (e.name === "AbortError") return;
    state.majorsErr = e.message;
    renderTicker(); renderStatus();
  }
}

function trendingList(win) { return state.trendingByWin[win] || []; }
function trendUrl(win) {
  const q = "include=base_token,quote_token,dex";
  if (win === "5m" || win === "1h") return GT + "/networks/solana/trending_pools?duration=" + win + "&" + q;
  return GT + "/networks/solana/trending_pools?" + q;
}
function setTrendWinList(win, list, at, err) {
  state.trendingByWin[win] = list || [];
  state.trendingAtByWin[win] = at || null;
  state.trendingErrByWin[win] = err || null;
  if (win === state.trendWin) {
    state.trending = state.trendingByWin[win];
    state.trendingAt = at || null;
    state.trendingErr = err || null;
  }
}
function setTrendWin(win) {
  if (win !== "5m" && win !== "1h" && win !== "24h") return;
  state.trendWin = win;
  saveJson(LS_TREND_WIN, win);
  state.trending = trendingList(win);
  state.trendingAt = state.trendingAtByWin[win];
  state.trendingErr = state.trendingErrByWin[win];
  renderWorkspace(); renderStatus();
  if (!trendingList(win).length) loadTrendingWindow(win);
}
function mapTrendPools(data, win) {
  return (data.data || []).map((p, i) => {
    const t = poolToToken(p, data.included);
    if (!t || !t.address) return null;
    t.trendRank = Object.assign({}, t.trendRank, { [win]: i + 1 });
    return t;
  }).filter(Boolean);
}
async function loadTrendingWindow(win) {
  try {
    const data = await fetchJson(trendUrl(win));
    setTrendWinList(win, mapTrendPools(data, win), new Date(), null);
    const vis = trendingList(state.trendWin);
    const firstPick = !state.selected && win === state.trendWin && vis[0];
    if (firstPick) {
      await selectToken(vis[0]);
    } else {
      maybeRefreshSelectedFromList(vis);
      if (!softRefreshLiveLists()) {
        if (["alerts", "accumulation", "flow", "early"].includes(state.nav) || (isMobile() && (state.mobileTab === "alerts" || state.mobileTab === "early"))) renderWorkspace();
      } else if (onEarlyView()) renderWorkspace();
    }
    renderStatus();
    const union = [];
    const seen = new Set();
    for (const w of ["5m", "1h", "24h"]) {
      for (const t of trendingList(w)) {
        if (!seen.has(t.id)) { seen.add(t.id); union.push(t); }
      }
    }
    checkCustomAlerts(union.length ? union : vis);
    if (typeof rebuildEarly === "function") rebuildEarly();
  } catch (e) {
    if (e.name === "AbortError") return;
    setTrendWinList(win, trendingList(win), state.trendingAtByWin[win], e.message);
    renderWorkspace(); renderStatus();
  }
}
async function loadTrending() { return loadTrendingWindow(state.trendWin || "5m"); }
async function loadTrendingCycle() {
  const primary = (state.listTab === "trending" && (state.nav === "terminal" || state.mobileTab === "trending")) ? (state.trendWin || "5m") : "5m";
  const rest = ["5m", "1h", "24h"].filter((w) => w !== primary);
  if (onEarlyView() && (!state.newPoolsAt || Date.now() - state.newPoolsAt.getTime() > 90000)) rest.push("new");
  const secondary = rest[(state._trendRot = (state._trendRot || 0) + 1) % rest.length];
  await loadTrendingWindow(primary);
  if (gtBlocked()) return;
  // While the live chart is on screen, keep GeckoTerminal's budget for candles/trades.
  if (chartVisible() && trendingList(secondary === "new" ? state.trendWin : secondary).length) return;
  if (secondary === "new") await loadNewPools();
  else await loadTrendingWindow(secondary);
}

async function loadNewPools() {
  try {
    const data = await fetchJson(GT + "/networks/solana/new_pools?include=base_token,quote_token,dex");
    state.newPools = (data.data || []).map((p) => poolToToken(p, data.included)).filter((t) => t.address);
    state.newPoolsAt = new Date();
    state.newPoolsErr = null;
    if (state.listTab === "new" && !softRefreshLiveLists() && onLiveTerminal()) renderWorkspace();
    if (typeof rebuildEarly === "function") rebuildEarly();
  } catch (e) {
    if (e.name === "AbortError") return;
    state.newPoolsErr = e.message;
    if (state.listTab === "new" && onLiveTerminal()) renderWorkspace();
  }
}

async function loadBoosts() {
  try {
    const data = await fetchJson(DS + "/token-boosts/latest/v1");
    const list = Array.isArray(data) ? data : [];
    state.boosts = list;
    state.boostsAt = new Date();
    state.boostsErr = null;
    const sol = list.filter((b) => b.chainId === "solana").slice(0, 20);
    if (sol.length) {
      const addrs = sol.map((b) => b.tokenAddress).join(",");
      try {
        const pairs = await fetchJson(DS + "/tokens/v1/solana/" + addrs);
        const arr = Array.isArray(pairs) ? pairs : [];
        const byAddr = {};
        for (const p of arr) {
          const a = p.baseToken?.address;
          if (!a) continue;
          const cur = byAddr[a];
          if (!cur || (num(p.liquidity?.usd) || 0) > (num(cur.liquidity?.usd) || 0)) byAddr[a] = p;
        }
        state.boostPrices = byAddr;
      } catch { /* prices optional */ }
    }
    if (state.listTab === "boosted" && !softRefreshLiveLists() && onLiveTerminal()) renderWorkspace();
  } catch (e) {
    if (e.name === "AbortError") return;
    state.boostsErr = e.message;
    if (state.listTab === "boosted" && onLiveTerminal()) renderWorkspace();
  }
}

// Token-age registry (data/token-ages.json, written by capture/write_snapshot.py).
async function loadTokenAges() {
  try {
    const data = await fetchJson("data/token-ages.json", { cacheBust: true });
    const toks = data && data.tokens;
    if (!toks || typeof toks !== "object") return;
    const before = tokenAgeIndex.size;
    for (const [mint, ts] of Object.entries(toks)) noteTokenAge("solana", mint, ts);
    if (tokenAgeIndex.size > before && (state.nav === "bigbuys" || (isMobile() && state.mobileTab === "bigbuys"))) renderWorkspace();
  } catch { /* optional */ }
}

async function loadSmartMoney() {
  try {
    const data = await fetchJson(SMART_JSON, { cacheBust: true });
    if (!data || typeof data !== "object") throw new Error("Invalid smart-money.json");
    state.smart = data;
    noteTokenAges(data.trending);
    state.smartAt = data.asOfET || data.asOfISO || null;
    state.smartFetchedAt = new Date();
    state.smartErr = null;
    renderStatus();
    if (state.listTab === "smart" && softRefreshLiveLists()) { /* list only */ }
    else if (["alerts", "accumulation", "kol", "nansen"].includes(state.nav) || (isMobile() && ["alerts", "accumulation"].includes(state.mobileTab))) {
      renderWorkspace();
    }
  } catch (e) {
    if (e.name === "AbortError") return;
    state.smartErr = e.message;
    renderStatus(); renderWorkspace();
  }
}

async function loadWatchlist() {
  if (!state.watchlist.length) {
    state.watchData = {};
    state.watchAt = new Date();
    if (state.nav === "watchlist" || state.mobileTab === "watchlist") renderWorkspace();
    return;
  }
  const byChain = {};
  for (const w of state.watchlist) {
    const c = w.chain || "solana";
    (byChain[c] || (byChain[c] = [])).push(w.address);
  }
  const next = { ...state.watchData };
  try {
    for (const [chain, addrs] of Object.entries(byChain)) {
      const pairs = await fetchJson(DS + "/tokens/v1/" + chain + "/" + addrs.join(","));
      const arr = Array.isArray(pairs) ? pairs : [];
      const grouped = {};
      for (const p of arr) {
        const a = p.baseToken?.address;
        if (!a) continue;
        (grouped[a] || (grouped[a] = [])).push(p);
      }
      for (const [addr, ps] of Object.entries(grouped)) {
        const tok = dsPairToToken(pickBestPair(ps));
        if (tok) next[chain + ":" + addr] = tok;
      }
    }
    state.watchData = next;
    state.watchAt = new Date();
    checkCustomAlerts(Object.values(next));
    if (state.nav === "watchlist" || state.mobileTab === "watchlist" || state.nav === "custom") renderWorkspace();
  } catch (e) {
    if (e.name === "AbortError") return;
  }
}

function maybeRefreshSelectedFromList(list) {
  if (!state.selected) return;
  const found = list.find((t) => t.id === state.selected.id);
  if (found) state.selected = { ...state.selected, ...found, source: found.source || state.selected.source };
}

function onLiveTerminal() {
  if (isMobile()) return state.mobileTab === "trending" || state.mobileTab === "charts";
  return state.nav === "terminal";
}

function softRefreshLiveLists() {
  const list = document.getElementById("token-list");
  if (!list || !onLiveTerminal()) return false;
  const updated = document.getElementById("list-updated");
  if (updated) updated.textContent = listUpdated();
  clear(list);
  list.append(tokenListBody());
  const stats = document.getElementById("chart-stats");
  if (stats && state.selected) { clear(stats); stats.append(chartStats(state.selected)); }
  return true;
}

async function selectToken(token, { skipRender } = {}) {
  if (!token) return;
  const same = state.selected && state.selected.id === token.id && state.selected.pool === token.pool;
  state.selected = token;
  if (!same) {
    state.candles = []; state.trades = [];
    state.candlesAt = null; state.tradesAt = null;
    state.candlesErr = null; state.tradesErr = null;
    state.candlesNote = null; state.tradesNote = null;
    restoreCachedCandles(token, state.tf);
    restoreCachedTrades(token);
    chartFittedFor = "";
    if (tokenAbort) tokenAbort.abort();
    tokenAbort = new AbortController();
  }
  if (!skipRender) renderWorkspace();
  // Candles first so they get GeckoTerminal's budget before the trades list.
  await loadCandles(tokenAbort?.signal);
  await loadTrades(tokenAbort?.signal);
}

async function resolveAndSelect(chain, address) {
  try {
    const pairs = await fetchJson(DS + "/tokens/v1/" + chain + "/" + address);
    const arr = Array.isArray(pairs) ? pairs : [];
    const tok = dsPairToToken(pickBestPair(arr));
    if (!tok) { toast("No pool found for that contract"); return; }
    await selectToken(tok);
    if (isMobile()) { state.mobileTab = "charts"; state.nav = "terminal"; }
    else { state.nav = "terminal"; }
    renderNav(); renderMobileTabs(); renderWorkspace();
  } catch (e) {
    toast("Lookup failed: " + (e.message || e));
  }
}

/* ======================================================================
   Candle / trade cache: keep GeckoTerminal (~30 req/min free) for fresh
   OHLCV only. Recently loaded candles are reused from memory and
   localStorage, so switching tokens or timeframes does not re-hit the API,
   and a 429 keeps showing the last candles instead of an error screen.
   ====================================================================== */
const LS_CANDLE_CACHE = "smt-candle-cache-v1";
const CANDLE_TTL = { m1: 60_000, m5: 150_000, m15: 180_000, h1: 300_000, h4: 600_000 };
const TRADES_TTL = 45_000;
const CANDLE_STORE_MAX_AGE = 24 * 3600_000;
const candleMem = new Map(); // key -> { at, rows }
const tradesMem = new Map();
let candleStore = null;
let candleStoreTimer = null;

function candleTtl(tf) { return CANDLE_TTL[tf] || 120_000; }
function poolNet(tok) { return GT_NET[tok.network] || tok.network || "solana"; }
function candleKey(tok, tf) { return poolNet(tok) + ":" + tok.pool + ":" + (tf || "m15"); }
function tradesKey(tok) { return poolNet(tok) + ":" + tok.pool; }

function loadCandleStore() {
  if (candleStore) return candleStore;
  candleStore = loadJson(LS_CANDLE_CACHE, {}) || {};
  const now = Date.now();
  for (const [k, v] of Object.entries(candleStore)) {
    if (!v || !Array.isArray(v.rows) || now - (v.at || 0) > CANDLE_STORE_MAX_AGE) delete candleStore[k];
  }
  return candleStore;
}
function persistCandleStoreSoon() {
  if (candleStoreTimer) return;
  candleStoreTimer = setTimeout(() => {
    candleStoreTimer = null;
    const store = loadCandleStore();
    const keys = Object.keys(store).sort((a, b) => (store[b].at || 0) - (store[a].at || 0));
    for (const k of keys.slice(40)) delete store[k];
    saveJson(LS_CANDLE_CACHE, store);
  }, 1500);
}
function getCachedCandles(tok, tf) {
  if (!tok || !tok.pool) return null;
  const key = candleKey(tok, tf);
  let hit = candleMem.get(key);
  if (!hit) {
    const stored = loadCandleStore()[key];
    if (stored && Array.isArray(stored.rows) && stored.rows.length) {
      hit = { at: stored.at, rows: stored.rows };
      candleMem.set(key, hit);
    }
  }
  return hit && hit.rows.length ? hit : null;
}
function putCachedCandles(tok, tf, rows) {
  if (!tok || !tok.pool || !rows.length) return;
  const key = candleKey(tok, tf);
  const entry = { at: Date.now(), rows };
  candleMem.set(key, entry);
  loadCandleStore()[key] = entry;
  persistCandleStoreSoon();
}
function restoreCachedCandles(tok, tf) {
  const hit = getCachedCandles(tok, tf);
  if (!hit) return false;
  state.candles = hit.rows;
  state.candlesAt = new Date(hit.at);
  state.candlesKey = candleKey(tok, tf);
  return true;
}
function restoreCachedTrades(tok) {
  if (!tok || !tok.pool) return false;
  const hit = tradesMem.get(tradesKey(tok));
  if (!hit || !hit.rows.length) return false;
  state.trades = hit.rows;
  state.tradesAt = new Date(hit.at);
  return true;
}
function sameSelection(tok, tf) {
  return state.selected && tok && state.selected.pool === tok.pool && (tf == null || state.tf === tf);
}
function gtRetryText() {
  const until = hostStateFor(GT_HOST).until || 0;
  const secs = Math.max(1, Math.ceil((until - Date.now()) / 1000));
  return gtBlocked() ? "retrying in " + secs + "s" : "retrying shortly";
}
function cachedNote(at) {
  const age = at ? Math.round((Date.now() - at.getTime()) / 1000) : null;
  return "GeckoTerminal is busy (rate limited) · showing cached candles" +
    (age != null ? " from " + (age < 90 ? age + "s" : Math.round(age / 60) + "m") + " ago" : "") +
    " · " + gtRetryText();
}

// After a GT cooldown, reload the chart automatically.
let gtRetryTimer = null;
let candlesInFlight = false;
function scheduleGtRetry() {
  if (gtRetryTimer) return;
  const wait = Math.max(1000, (hostStateFor(GT_HOST).until || 0) - Date.now() + 500);
  gtRetryTimer = setTimeout(() => {
    gtRetryTimer = null;
    if (gtBlocked()) { scheduleGtRetry(); return; }
    if (document.hidden || !state.selected || !chartVisible()) return;
    loadCandles(tokenAbort?.signal);
    loadTrades(tokenAbort?.signal);
  }, wait);
}

async function loadCandles(signal, { force } = {}) {
  const tok = state.selected;
  const tf = state.tf;
  if (!tok || !tok.pool) {
    state.candlesErr = tok ? "No pool address for this token yet." : null;
    updateChartPanel();
    return;
  }
  const key = candleKey(tok, tf);
  const cached = getCachedCandles(tok, tf);
  // Show cached candles for this token/timeframe immediately.
  if (cached && (state.candlesKey !== key || !state.candles.length)) {
    restoreCachedCandles(tok, tf);
    updateChartPanel();
  }
  // Fresh enough: skip the network call entirely.
  if (cached && !force && Date.now() - cached.at < candleTtl(tf)) {
    if (state.candlesKey === key) {
      state.candlesErr = null;
      state.candlesNote = gtBlocked() ? cachedNote(state.candlesAt) : null;
    }
    updateChartPanel();
    return;
  }
  if (gtBlocked()) {
    gtCandleUnavailable(tok, tf, cached, "Backing off after a 429");
    return;
  }
  const spec = TF[tf] || TF.m15;
  const url = GT + "/networks/" + poolNet(tok) + "/pools/" + tok.pool + "/ohlcv/" + spec.path +
    "?aggregate=" + spec.aggregate + "&limit=100&currency=usd";
  candlesInFlight = true;
  try {
    const data = await fetchJson(url, { signal });
    const raw = data?.data?.attributes?.ohlcv_list || [];
    const rows = raw
      .map((r) => ({ time: Number(r[0]), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]) }))
      .filter((r) => Number.isFinite(r.time) && Number.isFinite(r.open) && Number.isFinite(r.close))
      .sort((a, b) => a.time - b.time);
    const dedup = [];
    for (const r of rows) {
      if (dedup.length && dedup[dedup.length - 1].time === r.time) dedup[dedup.length - 1] = r;
      else dedup.push(r);
    }
    putCachedCandles(tok, tf, dedup);
    if (!sameSelection(tok, tf)) return; // user moved on while this was loading
    if (dedup.length) {
      state.candles = dedup;
      state.candlesAt = new Date();
      state.candlesKey = key;
    }
    state.candlesErr = null;
    state.candlesNote = null;
    updateChartPanel();
  } catch (e) {
    if (e.name === "AbortError") return;
    if (!sameSelection(tok, tf)) return;
    if (e.code === "429" || e.code === "BACKOFF") {
      gtCandleUnavailable(tok, tf, getCachedCandles(tok, tf), e.message);
      return;
    }
    if (state.candles.length && state.candlesKey === key) {
      state.candlesNote = "Refresh failed (" + e.message + ") · showing last loaded candles";
    } else {
      state.candlesErr = e.message;
    }
    updateChartPanel();
  } finally {
    candlesInFlight = false;
  }
}

function gtCandleUnavailable(tok, tf, cached, msg) {
  const key = candleKey(tok, tf);
  const tfLabel = (TF[tf] || {}).label || tf;
  if (cached && cached.rows.length) {
    state.candles = cached.rows;
    state.candlesAt = new Date(cached.at);
    state.candlesKey = key;
    state.candlesErr = null;
    state.candlesNote = cachedNote(state.candlesAt);
  } else if (state.candles.length) {
    // Keep whatever candles are on screen (same chart, or the previous timeframe).
    const prevTf = String(state.candlesKey || "").split(":").pop();
    state.candlesErr = null;
    state.candlesNote = state.candlesKey === key ? cachedNote(state.candlesAt)
      : "GeckoTerminal is busy (rate limited) · " + tfLabel + " candles not loaded yet, still showing " +
        ((TF[prevTf] || {}).label || prevTf) + " · " + gtRetryText();
  } else {
    // Nothing cached: offer the free DexScreener chart embed instead of a blank error.
    state.candlesErr = "GeckoTerminal is rate limited · " + gtRetryText() + ". You can use the DexScreener chart meanwhile.";
    state.candlesNote = null;
  }
  scheduleGtRetry();
  updateChartPanel();
}

async function loadTrades(signal) {
  const tok = state.selected;
  if (!tok || !tok.pool) {
    state.tradesErr = tok ? "No pool address for this token yet." : null;
    updateTradesPanel();
    return;
  }
  const tkey = tradesKey(tok);
  const cached = tradesMem.get(tkey);
  if (cached && Date.now() - cached.at < TRADES_TTL) {
    if (!state.trades.length) restoreCachedTrades(tok);
    state.tradesErr = null;
    updateTradesPanel();
    return;
  }
  // Trades are secondary: leave GeckoTerminal's budget to candles while it is cooling down
  // or the chart itself still needs a fresh load.
  if (gtBlocked() || (chartVisible() && candlesInFlight)) {
    if (!state.trades.length) restoreCachedTrades(tok);
    if (cached || state.trades.length) state.tradesNote = "paused while GeckoTerminal cools down";
    updateTradesPanel();
    return;
  }
  const url = GT + "/networks/" + poolNet(tok) + "/pools/" + tok.pool + "/trades?trade_volume_in_usd_greater_than=1";
  try {
    const data = await fetchJson(url, { signal });
    const rows = (data.data || []).map((t) => {
      const a = t.attributes || {};
      return {
        t: a.block_timestamp,
        side: a.kind === "buy" || a.kind === "sell" ? a.kind : "buy",
        usd: num(a.volume_in_usd),
        price: num(a.price_to_in_usd) || num(a.price_from_in_usd),
        tx: a.tx_hash,
      };
    }).slice(0, 50);
    tradesMem.set(tkey, { at: Date.now(), rows });
    if (!sameSelection(tok)) return;
    state.trades = rows;
    state.tradesAt = new Date();
    state.tradesErr = null;
    state.tradesNote = null;
    updateTradesPanel();
  } catch (e) {
    if (e.name === "AbortError") return;
    if (!sameSelection(tok)) return;
    if ((e.code === "429" || e.code === "BACKOFF") && (state.trades.length || restoreCachedTrades(tok))) {
      state.tradesErr = null;
      state.tradesNote = "paused while GeckoTerminal cools down";
    } else {
      state.tradesErr = e.message;
    }
    updateTradesPanel();
  }
}

async function runSearch(q) {
  const query = q.trim();
  if (query.length < 2) {
    state.searchResults = []; state.searchErr = null;
    renderWorkspace();
    return;
  }
  try {
    const data = await fetchJson(DS + "/latest/dex/search?q=" + encodeURIComponent(query));
    state.searchResults = (data.pairs || []).slice(0, 20).map(dsPairToToken).filter(Boolean);
    state.searchAt = new Date();
    state.searchErr = null;
    renderWorkspace();
  } catch (e) {
    state.searchErr = e.message;
    renderWorkspace();
  }
}

function destroyChart() {
  if (chart) { try { chart.remove(); } catch { /* gone */ } }
  chart = null; candleSeries = null; volSeries = null; chartHost = null;
  destroyHlChart();
}
function destroyHlChart() {
  if (hlChart) { try { hlChart.remove(); } catch { /* gone */ } }
  hlChart = null; hlCandleSeries = null; hlVolSeries = null; hlChartHost = null;
}
function ensureChart(el) {
  if (!el || !window.LightweightCharts) return false;
  if (chart && chartHost === el && el.isConnected) {
    try { chart.resize(el.clientWidth, Math.max(el.clientHeight, 200)); } catch { /* */ }
    return true;
  }
  destroyChart();
  if (el.clientWidth < 20) return false;
  const L = window.LightweightCharts;
  chartHost = el;
  chart = L.createChart(el, {
    width: el.clientWidth, height: Math.max(el.clientHeight, 280),
    layout: { background: { color: "#0e1218" }, textColor: "#8b97a8", fontFamily: "IBM Plex Mono, monospace" },
    grid: { vertLines: { color: "#1a222d" }, horzLines: { color: "#1a222d" } },
    rightPriceScale: { borderColor: "#232c38" },
    timeScale: { borderColor: "#232c38", timeVisible: true, secondsVisible: false },
    crosshair: { mode: 0 },
  });
  candleSeries = chart.addCandlestickSeries({
    upColor: "#22c55e", downColor: "#f43f5e",
    borderUpColor: "#22c55e", borderDownColor: "#f43f5e",
    wickUpColor: "#22c55e", wickDownColor: "#f43f5e",
  });
  volSeries = chart.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol" });
  chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
  if (!el._ro) {
    el._ro = new ResizeObserver(() => {
      if (chart && el.isConnected) chart.resize(el.clientWidth, Math.max(el.clientHeight, 200));
    });
    el._ro.observe(el);
  }
  return true;
}
function dsEmbedUrl(tok) {
  if (!tok || !tok.pool) return "";
  const chain = tok.network === "eth" ? "ethereum" : (tok.network || "solana");
  return "https://dexscreener.com/" + chain + "/" + tok.pool + "?embed=1&theme=dark&trades=0&info=0";
}
function fillChartEmpty(empty) {
  if (!empty) return;
  clear(empty);
  const msg = state.candlesErr || (state.selected ? "Loading candles…" : "Select a token to load its live chart.");
  empty.append(h("div", { text: msg }));
  const embed = dsEmbedUrl(state.selected);
  if (embed && state.candlesErr && /rate limited|Backing off|429/i.test(state.candlesErr)) {
    empty.style.flexDirection = "column";
    empty.style.gap = "8px";
    empty.append(h("iframe", {
      class: "ds-embed", src: embed, title: "DexScreener chart", loading: "lazy",
      style: "width:100%;height:360px;border:0;border-radius:8px;",
    }));
  }
}
function paintChart() {
  const el = document.getElementById("chart-el");
  const empty = document.getElementById("chart-empty");
  const note = document.getElementById("chart-note");
  if (note) { note.hidden = !state.candlesNote; note.textContent = state.candlesNote || ""; }
  if (!el) return;
  if (!state.candles.length) {
    if (empty) {
      empty.hidden = false;
      fillChartEmpty(empty);
    }
    return;
  }
  if (empty) empty.hidden = true;
  if (!ensureChart(el)) {
    if (empty) {
      empty.hidden = false;
      empty.textContent = "Chart library did not load. Candle data is still in the fib panel.";
    }
    return;
  }
  candleSeries.setData(state.candles.map((c) => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close })));
  volSeries.setData(state.candles.map((c) => ({
    time: c.time, value: c.volume || 0,
    color: c.close >= c.open ? "rgba(34,197,94,0.4)" : "rgba(244,63,94,0.4)",
  })));
  const fitKey = (state.selected?.id || "") + ":" + state.tf;
  if (chartFittedFor !== fitKey) {
    chart.timeScale().fitContent();
    chartFittedFor = fitKey;
  }
}
function updateChartPanel() {
  const updated = document.getElementById("chart-updated");
  if (updated) updated.textContent = state.candlesNote ? "CACHED · " + (state.candlesAt ? formatEtClock(state.candlesAt) : "") : stamp("LIVE", state.candlesAt, state.candlesErr);
  if (document.getElementById("chart-el")) paintChart();
  const stats = document.getElementById("chart-stats");
  if (stats && state.selected) { clear(stats); stats.append(chartStats(state.selected)); }
}
function updateTradesPanel() {
  const body = document.getElementById("trades-body");
  const updated = document.getElementById("trades-updated");
  if (updated) updated.textContent = state.tradesNote ? "CACHED · " + state.tradesNote : stamp("LIVE", state.tradesAt, state.tradesErr);
  if (!body) return;
  clear(body);
  body.append(tradesTable());
}
function stamp(kind, at, err) {
  const bits = [];
  if (kind) bits.push(kind);
  if (at) bits.push("updated " + formatEtClock(at));
  if (err) bits.push("error: " + err);
  const backoffBit = backoffStatusText("stamp");
  if (backoffBit) bits.push(backoffBit);
  return bits.join(" · ");
}

function renderAll() {
  renderNav(); renderMobileTabs(); renderTicker(); renderStatus(); renderWorkspace();
}

function goNav(id) {
  state.nav = id;
  if (id === "terminal") state.mobileTab = "trending";
  else if (id === "early") state.mobileTab = "early";
  else if (id === "alerts") state.mobileTab = "alerts";
  else if (id === "accumulation") state.mobileTab = "accumulation";
  else if (id === "watchlist") state.mobileTab = "watchlist";
  else if (id === "fib") state.mobileTab = "fib";
  else if (id === "whales") state.mobileTab = "whales";
  else if (id === "tracked") state.mobileTab = "wallets";
  else if (id === "hl-smart") state.mobileTab = "hl-smart";
  else if (id === "chains") state.mobileTab = "chains";
  else if (id === "bigbuys") state.mobileTab = "bigbuys";
  syncHlHash(id);
  renderAll();
  if (id === "fib") maybeKickFib();
  if (id === "early") {
    if (!state.newPools.length) loadNewPools();
    rebuildEarly();
  }
}

function renderNav() {
  const nav = document.getElementById("side-nav");
  clear(nav);
  for (const item of NAV) {
    nav.append(h("button", {
      class: "nav-btn" + (state.nav === item.id ? " active" : ""),
      type: "button",
      onclick: () => goNav(item.id),
    }, item.label, h("span", { class: "tag" + (item.kind === "live" ? " live" : "") }, item.kind === "live" ? "Live" : "Snapshot")));
  }
}

function renderMobileTabs() {
  const nav = document.getElementById("mobile-tabs");
  clear(nav);
  for (const item of MOBILE_TABS) {
    nav.append(h("button", {
      class: state.mobileTab === item.id ? "active" : "",
      type: "button",
      onclick: () => {
        state.mobileTab = item.id;
        if (item.id === "trending") { state.nav = "terminal"; state.listTab = "trending"; }
        else if (item.id === "early") state.nav = "early";
        else if (item.id === "alerts") state.nav = "alerts";
        else if (item.id === "accumulation") state.nav = "accumulation";
        else if (item.id === "charts") state.nav = "terminal";
        else if (item.id === "watchlist") state.nav = "watchlist";
        else if (item.id === "hl-smart") state.nav = "hl-smart";
        else if (item.id === "chains") state.nav = "chains";
        else if (item.id === "bigbuys") state.nav = "bigbuys";
        else if (item.id === "fib") state.nav = "fib";
        else if (item.id === "whales") state.nav = "whales";
        else if (item.id === "wallets") state.nav = "tracked";
        syncHlHash(state.nav);
        renderAll();
        if (item.id === "fib") maybeKickFib();
        if (item.id === "early") { if (!state.newPools.length) loadNewPools(); rebuildEarly(); }
      },
    }, item.label));
  }
}

function renderTicker() {
  const el = document.getElementById("ticker");
  clear(el);
  if (!state.majors.length && state.majorsErr) {
    el.append(h("div", { class: "ticker-item" }, "Majors unavailable: " + state.majorsErr));
  }
  for (const m of state.majors) {
    el.append(h("div", { class: "ticker-item" },
      h("span", { class: "sym", text: m.symbol }),
      h("span", { class: "px mono", text: formatUsd(m.price) }),
      h("span", { class: "chg mono " + pctClass(m.chg24), text: formatPct(m.chg24) })
    ));
  }
  el.append(h("div", { class: "ticker-meta" },
    h("span", { class: "live-pill" }, h("span", { class: "pulse" }), " LIVE"),
    h("span", { text: state.majorsAt ? "CoinGecko · " + formatEtClock(state.majorsAt) : "CoinGecko · loading…" })
  ));
  const ml = document.getElementById("mobile-live");
  if (ml) ml.hidden = false;
}

function renderStatus() {
  const el = document.getElementById("status-bar");
  clear(el);
  el.append(h("span", { class: "pill live" }, h("span", { class: "pulse" }), "LIVE prices, charts & trades"));
  const asOf = state.smart?.asOfET || state.smartAt;
  el.append(h("span", { class: "pill snap", text: asOf ? "GMGN smart-money snapshot as of " + asOf : (state.smartErr ? "Smart-money file: " + state.smartErr : "Loading smart-money snapshot…") }));
  const nansenOn = state.smart?.nansenConnected === true;
  el.append(h("span", { class: "pill " + (nansenOn ? "live" : "warn"), text: nansenOn ? "Nansen connected" : "Nansen Scan not connected" }));
  const hlAsOf = state.hlSmart?.asOfET;
  el.append(h("span", { class: "pill snap", text: hlAsOf ? "HL stock perps as of " + hlAsOf : (state.hlSmartErr ? "HL stock perps: " + state.hlSmartErr : "Loading HL stock perps…") }));
  const cvAsOf = state.chainVol?.asOfET;
  el.append(h("span", { class: "pill snap", text: cvAsOf ? "Chain volume as of " + cvAsOf : (state.chainVolErr ? "Chain volume: " + state.chainVolErr : "Loading chain volume…") }));
  el.append(muteButton());
  const backoffPill = backoffStatusText("pill");
  if (backoffPill) {
    el.append(h("span", { class: "pill danger", text: backoffPill }));
  }
}

function currentList() {
  if (state.listTab === "new") return state.newPools;
  if (state.listTab === "boosted") {
    return state.boosts.filter((b) => b.chainId === "solana").slice(0, 25).map((b) => {
      const p = state.boostPrices[b.tokenAddress];
      const tok = p ? dsPairToToken(p) : {
        id: (b.chainId || "solana") + ":" + b.tokenAddress,
        network: b.chainId || "solana", chainLabel: chainLabel(b.chainId || "solana"),
        pool: "", address: b.tokenAddress, name: "", symbol: shortCa(b.tokenAddress),
        price: null, mc: null, fdv: null, liquidity: null, chg: {}, tx: {}, vol: {}, source: "live",
      };
      tok.boostAmount = b.amount;
      tok.description = b.description || "";
      return tok;
    });
  }
  if (state.listTab === "smart") return snapshotCoins();
  return trendingList(state.trendWin);
}
function listUpdated() {
  if (state.listTab === "new") return stamp("LIVE", state.newPoolsAt, state.newPoolsErr);
  if (state.listTab === "boosted") return stamp("LIVE", state.boostsAt, state.boostsErr);
  if (state.listTab === "smart") return "SNAPSHOT as of " + (state.smart?.asOfET || "—");
  return stamp("LIVE", state.trendingAtByWin[state.trendWin] || state.trendingAt, state.trendingErrByWin[state.trendWin] || state.trendingErr);
}
function listNote() {
  if (state.listTab === "trending") return "GeckoTerminal Solana trending pools for the " + state.trendWin + " window, refreshed about every 60s (other windows on a slower stagger). Click a row to load its live chart and trades.";
  if (state.listTab === "new") return "GeckoTerminal Solana new pools, refreshed about every 60s. These are freshly created pools, not a smart-money signal.";
  if (state.listTab === "boosted") return "DexScreener latest token boosts (Solana). Boost amount is paid promotion, not organic flow. Prices from DexScreener when available.";
  return "GMGN Solana Trending 1h captured at " + (state.smart?.asOfET || "—") + ". Prices and holder-risk figures are from that snapshot, not live. Duplicate tickers (SolanaOS, Sakura) have different CAs and are likely copycats. Smart-wallet and KOL counts: — (not shown in the capture).";
}

function renderWorkspace() {
  const ws = document.getElementById("workspace");
  const mobile = isMobile();
  const tab = state.mobileTab;
  let view = state.nav;
  if (mobile) {
    if (tab === "trending") view = "m-trending";
    else if (tab === "charts") view = "charts";
    else view = tab === "watchlist" ? "watchlist" : tab;
  }
  const scrollTop = ws.scrollTop;
  clear(ws);
  destroyChart();

  if (view === "terminal" || view === "charts" || view === "m-trending") ws.append(renderTerminal(view));
  else if (view === "early") ws.append(renderEarly());
  else if (view === "alerts") ws.append(renderAlerts());
  else if (view === "accumulation") ws.append(renderAccumulation());
  else if (view === "flow") ws.append(renderFlow());
  else if (view === "watchlist") ws.append(renderWatchlist());
  else if (view === "kol") ws.append(renderKol());
  else if (view === "nansen") ws.append(renderNansen());
  else if (view === "fib") ws.append(renderFib());
  else if (view === "custom") ws.append(renderCustom());
  else if (view === "whales") ws.append(renderWhales());
  else if (view === "tracked" || view === "wallets") ws.append(renderTracked());
  else if (view === "hl-smart") ws.append(renderHlSmart());
  else if (view === "chains") ws.append(renderChainVolume());
  else if (view === "bigbuys") ws.append(renderBigBuys());

  requestAnimationFrame(() => {
    paintChart();
    paintHlChart();
    ws.scrollTop = view === "terminal" ? 0 : scrollTop;
  });
}

function renderTerminal(view) {
  const wrap = h("div", { class: "terminal-grid" });
  const hideList = view === "charts";
  const hideChart = view === "m-trending";
  if (!hideList) wrap.append(renderListPanel());
  if (!hideChart) {
    wrap.append(renderChartPanel());
    wrap.append(renderScorePanel());
    wrap.append(renderTradesPanel());
  }
  return wrap;
}

function renderListPanel() {
  const panel = h("div", { class: "panel list-panel" });
  const tabs = ["trending", "new", "boosted", "smart"];
  const labels = { trending: "Trending", new: "New", boosted: "Boosted", smart: "Smart $" };
  const seg = h("div", { class: "seg" });
  for (const t of tabs) {
    seg.append(h("button", {
      class: state.listTab === t ? "active" : "",
      type: "button",
      onclick: () => {
        state.listTab = t;
        if (t === "new" && !state.newPools.length) loadNewPools();
        if (t === "boosted" && !state.boosts.length) loadBoosts();
        renderWorkspace();
      },
    }, labels[t]));
  }
  const winSeg = h("div", { class: "seg trend-win" });
  if (state.listTab === "trending") {
    for (const w of ["5m", "1h", "24h"]) {
      winSeg.append(h("button", {
        class: state.trendWin === w ? "active" : "",
        type: "button",
        onclick: () => setTrendWin(w),
      }, w));
    }
  }
  panel.append(
    h("div", { class: "panel-head" },
      h("h2", { text: "Tokens" }), seg, winSeg,
      h("span", { class: "panel-updated", id: "list-updated", text: listUpdated() })
    ),
    h("div", { class: "panel-note", text: listNote() }),
    searchRow(),
    h("div", { class: "panel-body", id: "token-list" }, tokenListBody())
  );
  return panel;
}

function searchRow() {
  const row = h("div", { class: "search-row" });
  const input = h("input", {
    type: "search", placeholder: "Search name or paste a CA",
    value: state.searchQ, autocomplete: "off", spellcheck: "false",
  });
  input.addEventListener("input", (e) => {
    state.searchQ = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runSearch(state.searchQ), 400);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      clearTimeout(searchTimer);
      const q = state.searchQ.trim();
      if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q) || /^0x[a-fA-F0-9]{40}$/.test(q)) {
        resolveAndSelect(q.startsWith("0x") ? "ethereum" : "solana", q);
      } else runSearch(q);
    }
  });
  row.append(input, h("button", { type: "button", onclick: () => runSearch(state.searchQ) }, "Search"));
  return row;
}

function tokenListBody() {
  const box = h("div");
  if (state.searchQ.trim().length >= 2) {
    box.append(h("div", { class: "panel-note", text: state.searchErr ? "Search error: " + state.searchErr : "DexScreener search results" + (state.searchAt ? " · " + formatEtClock(state.searchAt) : "") }));
    if (!state.searchResults.length && !state.searchErr) box.append(h("div", { class: "empty", text: "No pairs matched." }));
    for (const c of state.searchResults) box.append(coinRow(c, { tab: "trending" }));
    box.append(h("div", { class: "panel-note", text: "List below" }));
  }
  const list = currentList();
  const err = state.listTab === "trending" ? state.trendingErr
    : state.listTab === "new" ? state.newPoolsErr
    : state.listTab === "boosted" ? state.boostsErr
    : state.smartErr;
  if (!list.length) box.append(h("div", { class: "empty", text: err || "Loading…" }));
  requestCaps(list);
  for (const c of list) box.append(isMobile() && state.mobileTab === "trending" ? tokenCard(c) : coinRow(c, { tab: state.listTab }));
  return box;
}

function coinRow(coin, { tab }) {
  const selected = state.selected && state.selected.id === coin.id;
  const chg = coin.chg?.h1 ?? coin.chg?.h24 ?? coin.chg?.m15 ?? coin.chg?.m5;
  const risks = riskNotes(coin);
  let sub = "";
  if (tab === "new") {
    sub = "Opened " + formatAge(coin.createdAt) + " ago · Liq " + formatUsd(coin.liquidity, "size") + " · 5m " + formatPct(coin.chg?.m5);
  } else if (tab === "boosted") {
    sub = (coin.boostAmount != null ? "Boost " + coin.boostAmount : "Boosted") + (coin.vol?.h24 != null ? " · 24h vol " + formatUsd(coin.vol.h24, "size") : "");
  } else if (tab === "smart") {
    const bits = [
      "1h " + formatPct(coin.chg?.h1), "Vol " + formatUsd(coin.vol?.h1, "size"),
      formatHolders(coin.holders) + " holders",
      "Insider " + (coin.insiderPct == null ? "—" : trimNum(coin.insiderPct) + "%"),
      "Top 10 " + (coin.top10Pct == null ? "—" : trimNum(coin.top10Pct) + "%"),
      "Snipers " + (coin.sniperPct == null ? "—" : trimNum(coin.sniperPct) + "%"),
      "Smart wallets " + countOrDash(coin.smartWalletCount),
      "KOL " + countOrDash(coin.kolCount),
    ];
    if (isDuplicateTicker(coin)) bits.push("CA " + shortCa(coin.address) + " · possible copycat ticker");
    if (risks.length) bits.push("Risk: " + risks.join(", "));
    sub = bits.join(" · ");
  } else {
    const w = coin.tx?.h1;
    const flow = w ? formatRatio(w.buys, w.sells) + " buy/sell · " + (w.buys ?? 0).toLocaleString("en-US") + " buys / " + (w.sells ?? 0).toLocaleString("en-US") + " sells" : "";
    sub = [flow, "Vol " + formatUsd(coin.vol?.h1, "size"), coin.dex, coin.quoteSymbol ? "quoted in " + coin.quoteSymbol : ""].filter(Boolean).join(" · ");
  }
  const row = h("div", {
    class: "coin-row" + (selected ? " selected" : ""),
    role: "button", tabindex: "0",
    onclick: () => onPickCoin(coin),
    onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPickCoin(coin); } },
  });
  const name = h("div", { class: "name-row" },
    h("span", { class: "sym accent", text: coin.symbol || "—" }),
    priceInline(coin),
    tab === "new" ? null : ageInline(coin),
    h("span", { class: "chip", text: coin.chainLabel || "" })
  );
  if (isDuplicateTicker(coin) || tab === "smart") name.append(h("span", { class: "chip", text: shortCa(coin.address) }));
  if (risks.length) name.append(h("span", { class: "chip risk", text: risks[0] }));
  row.append(
    h("div", {}, name, h("div", { class: "sub", text: sub })),
    h("div", { class: "right" },
      rowCapDisplay(coin),
      h("div", { class: "mono " + pctClass(chg), text: formatPct(chg) })
    )
  );
  return row;
}

function tokenCard(coin) {
  const open = !!state.expanded[coin.id];
  const chg = coin.chg?.h1 ?? coin.chg?.h24;
  const risks = riskNotes(coin);
  const card = h("div", { class: "token-card" + (open ? " open" : ""), onclick: () => { state.expanded[coin.id] = !open; renderWorkspace(); } });
  card.append(h("div", { class: "top" },
    h("div", {},
      h("div", { class: "name-row" },
        h("span", { class: "sym", text: coin.symbol }),
        h("span", { class: "chip", text: coin.chainLabel }),
        risks[0] ? h("span", { class: "chip risk", text: risks[0] }) : null
      ),
      h("div", { class: "sub" },
        (coin.name || coin.symbol || "—") + " ",
        priceInline(coin),
        ageInline(coin)
      )
    ),
    h("div", { class: "right" },
      rowCapDisplay(coin),
      h("div", { class: "mono " + pctClass(chg), text: formatPct(chg) })
    )
  ));
  if (open) {
    const snap = coin.source === "snapshot";
    const body = h("div", { class: "expand-body" });
    if (snap) {
      body.append(
        h("div", { class: "stat-row" },
          statChip("Holders", formatHolders(coin.holders)),
          statChip("Insider", coin.insiderPct == null ? "—" : trimNum(coin.insiderPct) + "%"),
          statChip("Top 10", coin.top10Pct == null ? "—" : trimNum(coin.top10Pct) + "%"),
          statChip("Snipers", coin.sniperPct == null ? "—" : trimNum(coin.sniperPct) + "%"),
          statChip("Smart wallets", countOrDash(coin.smartWalletCount)),
          statChip("KOL", countOrDash(coin.kolCount))
        ),
        h("div", { class: "ca", text: coin.address })
      );
    } else {
      const w = coin.tx?.h1 || {};
      body.append(
        h("div", { class: "stat-row" },
          statChip(capParts(coin).kind || "MC", capParts(coin).value == null ? "—" : formatUsd(capParts(coin).value, "size")),
          statChip("Liq", formatUsd(coin.liquidity, "size")),
          statChip("1h vol", formatUsd(coin.vol?.h1, "size")),
          statChip("1h buy/sell", formatRatio(w.buys, w.sells)),
          statChip("5m", formatPct(coin.chg?.m5)),
          statChip("24h", formatPct(coin.chg?.h24))
        ),
        h("div", { class: "ca", text: coin.address })
      );
    }
    const acts = h("div", { class: "actions" });
    acts.append(h("button", { class: "btn sm", type: "button", onclick: (e) => { e.stopPropagation(); copyText(coin.address); } }, "Copy CA"));
    acts.append(h("button", { class: "btn sm primary", type: "button", onclick: (e) => {
      e.stopPropagation(); onPickCoin(coin);
      if (isMobile()) { state.mobileTab = "charts"; state.nav = "terminal"; renderAll(); }
    } }, "Live chart"));
    const g = gmgnUrl(coin.network, coin.address);
    if (g) acts.append(h("a", { class: "btn sm", href: g, target: "_blank", rel: "noreferrer", onclick: (e) => e.stopPropagation() }, "GMGN"));
    acts.append(h("a", { class: "btn sm", href: dsUrl(coin.network, coin.address), target: "_blank", rel: "noreferrer", onclick: (e) => e.stopPropagation() }, "DexScreener"));
    if (coin.pool) acts.append(h("a", { class: "btn sm", href: gtUrl(coin.network, coin.pool), target: "_blank", rel: "noreferrer", onclick: (e) => e.stopPropagation() }, "GeckoTerminal"));
    body.append(acts);
    if (snap) body.append(h("div", { class: "sub", style: { marginTop: "8px" }, text: "Holder-risk figures are from the GMGN snapshot as of " + (state.smart?.asOfET || "—") + ", not live." }));
    card.append(body);
  }
  return card;
}
function statChip(k, v) { return h("span", { class: "chip" }, k + " " + v); }

function onPickCoin(coin) {
  if (coin.source === "snapshot" && !coin.pool) {
    resolveAndSelect(coin.network || "solana", coin.address);
    return;
  }
  selectToken(coin);
}

function renderChartPanel() {
  const tok = state.selected;
  const panel = h("div", { class: "panel chart-panel" });
  panel.append(h("div", { class: "panel-head" },
    h("h2", { text: "Chart" }),
    h("span", { class: "pill live" }, h("span", { class: "pulse" }), "LIVE"),
    h("span", { class: "panel-updated", id: "chart-updated", text: stamp("LIVE", state.candlesAt, state.candlesErr) })
  ));
  if (!tok) {
    panel.append(h("div", { class: "chart-empty", text: "Select a token from the list." }));
    return panel;
  }
  const title = h("div", { class: "chart-header" },
    h("div", { class: "chart-title" },
      h("a", { class: "sym", href: gmgnUrl(tok.network, tok.address) || dsUrl(tok.network, tok.address), target: "_blank", rel: "noreferrer", text: tok.symbol }),
      h("span", { class: "nm", text: tok.name }),
      capInline(tok),
      h("span", { class: "chip", text: tok.chainLabel }),
      h("span", { class: "chip", text: shortCa(tok.address) })
    )
  );
  title.append(h("div", { class: "chart-stats", id: "chart-stats" }, chartStats(tok)));
  const tools = h("div", { class: "chart-tools" });
  const tfSeg = h("div", { class: "seg" });
  for (const [k, v] of Object.entries(TF)) {
    tfSeg.append(h("button", {
      class: state.tf === k ? "active" : "", type: "button",
      onclick: () => {
        if (state.tf === k) return;
        state.tf = k; chartFittedFor = "";
        if (restoreCachedCandles(state.selected, k)) {
          state.candlesErr = null; state.candlesNote = null;
        } else {
          // Keep the previous timeframe's candles on screen until the new ones load.
          state.candlesErr = null;
          state.candlesNote = state.candles.length ? "Loading " + ((TF[k] || {}).label || k) + " candles…" : null;
        }
        renderWorkspace();
        if (tokenAbort) tokenAbort.abort();
        tokenAbort = new AbortController();
        loadCandles(tokenAbort.signal);
      },
    }, v.label));
  }
  tools.append(tfSeg);
  tools.append(h("button", { class: "btn sm", type: "button", onclick: () => copyText(tok.address) }, "Copy CA"));
  tools.append(watchBtn(tok));
  if (tok.pool) tools.append(h("a", { class: "btn sm", href: gtUrl(tok.network, tok.pool), target: "_blank", rel: "noreferrer" }, "GeckoTerminal"));
  tools.append(h("a", { class: "btn sm", href: dsUrl(tok.network, tok.address), target: "_blank", rel: "noreferrer" }, "DexScreener"));
  const g = gmgnUrl(tok.network, tok.address);
  if (g) tools.append(h("a", { class: "btn sm", href: g, target: "_blank", rel: "noreferrer" }, "GMGN"));
  panel.append(title, tools);
  panel.append(h("div", { class: "chart-note", id: "chart-note", hidden: !state.candlesNote, text: state.candlesNote || "" }));
  panel.append(h("div", { id: "chart-el" }));
  const emptyEl = h("div", { class: "chart-empty", id: "chart-empty", hidden: state.candles.length ? true : false });
  fillChartEmpty(emptyEl);
  panel.append(emptyEl);
  return panel;
}
function chartStats(tok) {
  const frag = document.createDocumentFragment();
  const cap = capParts(tok);
  const items = [
    ["Price", formatUsd(tok.price), pctClass(tok.chg?.h1)],
    ["1h", formatPct(tok.chg?.h1), pctClass(tok.chg?.h1)],
    ["24h", formatPct(tok.chg?.h24), pctClass(tok.chg?.h24)],
    [cap.kind || "MC", cap.value == null ? "—" : formatUsd(cap.value, "size"), ""],
    ["Liq", formatUsd(tok.liquidity, "size"), ""],
    ["1h vol", formatUsd(tok.vol?.h1, "size"), ""],
  ];
  for (const [k, v, cls] of items) {
    frag.append(h("span", {}, h("span", { class: "k", text: k }), h("span", { class: "mono " + cls, text: v })));
  }
  return frag;
}
function watchBtn(tok) {
  const id = (tok.network || "solana") + ":" + tok.address;
  const on = state.watchlist.some((w) => (w.chain + ":" + w.address) === id);
  return h("button", { class: "btn sm" + (on ? " primary" : ""), type: "button", onclick: () => toggleWatch(tok) }, on ? "Watching" : "Add to watchlist");
}
function toggleWatch(tok) {
  const chain = tok.network || "solana";
  const i = state.watchlist.findIndex((w) => w.chain === chain && w.address === tok.address);
  if (i >= 0) state.watchlist.splice(i, 1);
  else state.watchlist.push({ chain, address: tok.address, symbol: tok.symbol, name: tok.name, addedAt: new Date().toISOString() });
  saveJson(LS_WATCH, state.watchlist);
  loadWatchlist();
  renderWorkspace();
  toast(i >= 0 ? "Removed from watchlist" : "Added to watchlist");
}

function renderScorePanel() {
  const tok = state.selected;
  const panel = h("div", { class: "panel score-panel" });
  panel.append(h("div", { class: "panel-head" }, h("h2", { text: "Setup" }), h("span", { class: "panel-updated", text: tok?.source === "snapshot" ? "snapshot figures" : "live public flow" })));
  if (!tok) { panel.append(h("div", { class: "empty", text: "—" })); return panel; }
  const acc = earlyAccFor(tok);
  const w = tok.tx?.h1 || {};
  const has = (w.buys || 0) + (w.sells || 0) > 0;
  const grid = h("div", { class: "score-grid" });
  grid.append(scoreCard("Early accumulation", acc.value, acc.detail + " As of " + (state.smart?.asOfET || "—") + "."));
  grid.append(scoreCard("Smart-money wallets", countOrDash(tok.smartWalletCount), "GMGN did not show smart-wallet counts in the capture. This is not a count of zero. As of " + (state.smart?.asOfET || "—") + "."));
  grid.append(scoreCard(
    "Buy/sell ratio (1h)",
    has ? formatRatio(w.buys, w.sells) : "—",
    has
      ? (w.buys ?? 0).toLocaleString("en-US") + " buys / " + (w.sells ?? 0).toLocaleString("en-US") + " sells"
        + (w.buyers != null ? " · " + w.buyers.toLocaleString("en-US") + " buyers / " + (w.sellers ?? 0).toLocaleString("en-US") + " sellers" : "")
        + " · live public flow, not labeled smart money"
      : "No public 1h flow on this token yet."
  ));
  grid.append(scoreCard("Volume", formatUsd(tok.vol?.h1, "size"), "1h · 24h " + formatUsd(tok.vol?.h24, "size") + " · Liq " + formatUsd(tok.liquidity, "size")));
  panel.append(grid);
  panel.append(renderRiskPanel(tok));
  return panel;
}
function scoreCard(k, v, d) {
  return h("div", { class: "score-card" }, h("div", { class: "k", text: k }), h("div", { class: "v", text: v }), h("div", { class: "d", text: d }));
}

function renderTradesPanel() {
  const panel = h("div", { class: "panel trades-panel" });
  panel.append(
    h("div", { class: "panel-head" },
      h("h2", { text: "Trades" }),
      h("span", { class: "pill live" }, h("span", { class: "pulse" }), "LIVE"),
      h("span", { class: "panel-updated", id: "trades-updated", text: stamp("LIVE", state.tradesAt, state.tradesErr) })
    ),
    h("div", { class: "panel-note", text: "GeckoTerminal pool trades, refreshed about every 15s. Public tape — not labeled as smart-money wallets." }),
    h("div", { class: "panel-body", id: "trades-body" }, tradesTable())
  );
  return panel;
}
function tradesTable() {
  if (state.tradesErr && !state.trades.length) return h("div", { class: "err", text: state.tradesErr });
  if (!state.trades.length) return h("div", { class: "empty", text: state.selected ? "Waiting for trades…" : "Select a token." });
  const table = h("table", { class: "data" });
  table.append(h("thead", {}, h("tr", {}, h("th", { text: "Time" }), h("th", { text: "Side" }), h("th", { class: "num", text: "Size" }), h("th", { class: "num", text: "Price" }))));
  const tb = h("tbody");
  for (const t of state.trades) {
    tb.append(h("tr", {},
      h("td", { text: formatEtClock(t.t) }),
      h("td", { class: t.side === "buy" ? "side-buy" : "side-sell", text: t.side === "buy" ? "Buy" : "Sell" }),
      h("td", { class: "num", text: formatUsd(t.usd, "size") }),
      h("td", { class: "num", text: formatUsd(t.price) })
    ));
  }
  table.append(tb);
  return table;
}

function snapBanner() {
  return h("div", { class: "callout warn" },
    "This tab is a GMGN snapshot as of ",
    h("strong", { text: state.smart?.asOfET || "—" }),
    ", not a live feed. Smart-wallet and KOL counts were not on the captured page, so they are shown as — rather than guessed. Nansen Scan is not connected."
  );
}

function renderAlerts() {
  const wrap = h("div", { class: "stack" });
  wrap.append(h("h1", { class: "page-head", text: "Live Alerts" }));
  wrap.append(h("p", { class: "page-lead", text: "Two tapes are shown separately: GMGN Smart Net Inflow from the snapshot, and live public-market movers from GeckoTerminal trending (not labeled smart money)." }));
  wrap.append(snapBanner());
  const snap = h("div", { class: "panel" });
  snap.append(
    h("div", { class: "panel-head" },
      h("h2", { text: "GMGN Smart Net Inflow" }),
      h("span", { class: "pill snap", text: "SNAPSHOT as of " + (state.smart?.asOfET || "—") })
    ),
    h("div", { class: "panel-note", text: "Ages are as GMGN showed them at capture (1s–28s then). They do not tick forward. Wallet and KOL counts were not on the page." })
  );
  const flows = smartFlows();
  if (!flows.length) snap.append(h("div", { class: "empty", text: state.smartErr || "No snapshot flow records." }));
  else {
    const table = h("table", { class: "data" });
    table.append(h("thead", {}, h("tr", {}, h("th", { text: "Wallet" }), h("th", { text: "Action" }), h("th", { text: "Token" }), h("th", { class: "num", text: "Net inflow" }), h("th", { class: "num", text: "Age" }))));
    const tb = h("tbody");
    for (const f of flows) {
      const matches = coinsForFlowToken(f.token);
      const tokenCell = h("td");
      if (matches.length === 1) {
        tokenCell.append(h("a", { href: gmgnUrl(matches[0].network, matches[0].address), target: "_blank", rel: "noreferrer", text: f.token }), " ", capInline(matches[0], { snapshot: true }));
      } else {
        tokenCell.append(f.token + (matches.length > 1 ? " (2 CAs)" : ""));
        if (matches[0]) tokenCell.append(" ", capInline(matches[0], { snapshot: true }));
      }
      tb.append(h("tr", {},
        h("td", { class: "mono", text: f.wallet }),
        h("td", { text: f.action }),
        tokenCell,
        h("td", { class: "num " + pctClass(f.usd), text: formatSignedUsd(f.usd) }),
        h("td", { class: "num", text: f.age })
      ));
    }
    table.append(tb);
    snap.append(table);
  }
  wrap.append(snap);

  const live = h("div", { class: "panel" });
  live.append(
    h("div", { class: "panel-head" },
      h("h2", { text: "Public-market movers" }),
      h("span", { class: "pill live" }, h("span", { class: "pulse" }), "LIVE"),
      h("span", { class: "panel-updated", text: stamp("LIVE", state.trendingAt, state.trendingErr) })
    ),
    h("div", { class: "panel-note", text: "From live GeckoTerminal trending: 1h move of at least 10%, 15m of at least 8%, 24h of at least 25%, or a 5m buy/sell ratio of at least 2.5× on 20 or more txs. This is public flow, not smart-money labels." })
  );
  const movers = liveMovers();
  if (!movers.length) live.append(h("div", { class: "empty", text: "No live movers currently meet those thresholds." }));
  else {
    const table = h("table", { class: "data" });
    table.append(h("thead", {}, h("tr", {}, h("th", { text: "Token" }), h("th", { class: "num", text: "Price" }), h("th", { class: "num", text: "1h" }), h("th", { text: "Why" }))));
    const tb = h("tbody");
    for (const m of movers) {
      const tr = h("tr", { style: { cursor: "pointer" }, onclick: () => { state.nav = "terminal"; if (isMobile()) state.mobileTab = "charts"; selectToken(m.coin); renderNav(); } });
      tr.append(
        h("td", {}, h("strong", { text: m.coin.symbol }), " ", capInline(m.coin), " ", h("span", { class: "sub", text: m.coin.name })),
        h("td", { class: "num", text: formatUsd(m.coin.price) }),
        h("td", { class: "num " + pctClass(m.coin.chg?.h1), text: formatPct(m.coin.chg?.h1) }),
        h("td", { text: m.why })
      );
      tb.append(tr);
    }
    table.append(tb);
    live.append(table);
  }
  wrap.append(live);
  const fired = Object.values(state.firedAlerts).filter(Boolean);
  if (fired.length) {
    const box = h("div", { class: "panel" });
    box.append(h("div", { class: "panel-head" }, h("h2", { text: "Your custom price alerts" }), h("span", { class: "pill live", text: "Local" })));
    for (const a of fired) box.append(h("div", { class: "callout info", text: a }));
    wrap.append(box);
  }
  return wrap;
}
function liveMovers() {
  const out = [];
  for (const coin of state.trending) {
    const reasons = [];
    const w5 = coin.tx?.m5 || {};
    const trades5 = (w5.buys || 0) + (w5.sells || 0);
    const r5 = ratio(w5.buys, w5.sells);
    if (coin.chg?.h1 != null && Math.abs(coin.chg.h1) >= 10) reasons.push("1h " + formatPct(coin.chg.h1));
    if (coin.chg?.m15 != null && Math.abs(coin.chg.m15) >= 8) reasons.push("15m " + formatPct(coin.chg.m15));
    if (coin.chg?.h24 != null && Math.abs(coin.chg.h24) >= 25) reasons.push("24h " + formatPct(coin.chg.h24));
    if (r5 != null && r5 >= 2.5 && trades5 >= 20) reasons.push("5m buy/sell " + formatRatio(w5.buys, w5.sells) + " on " + trades5 + " txs");
    if (reasons.length) out.push({ coin, why: reasons.join(" · "), change: coin.chg?.h1 ?? coin.chg?.m15 ?? coin.chg?.h24 ?? null });
  }
  out.sort((a, b) => Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0));
  return out;
}

function renderAccumulation() {
  const wrap = h("div", { class: "stack" });
  wrap.append(h("h1", { class: "page-head", text: "Accumulation" }));
  wrap.append(h("p", { class: "page-lead", text: "Early accumulation from the GMGN Smart Net Inflow snapshot: tokens with a smart First Buy, plus Maxcoin’s $345.80 Buy More. This is the inflow tape, not a wallet-count or clustered-holder model. Smart-wallet counts were not shown and are left as —." }));
  wrap.append(snapBanner());
  const early = accumulationFromFlows();
  if (!early.length) wrap.append(h("div", { class: "empty", text: "No First Buy or Buy More prints in the snapshot." }));
  for (const row of early) {
    const card = h("div", { class: "acc-card" });
    const capCoin = row.coins[0];
    card.append(h("div", { style: { fontWeight: "600", marginBottom: "4px" } }, row.token, capCoin ? [" ", capInline(capCoin, { snapshot: true })] : null));
    card.append(h("div", { class: "sub", text: row.summary }));
    card.append(h("div", { class: "sub", text: "Smart-wallet count: — · KOL count: —" }));
    if (row.coins.length) {
      const acts = h("div", { class: "actions" });
      for (const c of row.coins) {
        acts.append(h("button", { class: "btn sm primary", type: "button", onclick: () => { onPickCoin(c); state.nav = "terminal"; if (isMobile()) state.mobileTab = "charts"; renderAll(); } }, "Chart " + c.symbol + " " + shortCa(c.address)));
        acts.append(h("a", { class: "btn sm", href: gmgnUrl(c.network, c.address), target: "_blank", rel: "noreferrer" }, "GMGN"));
      }
      if (row.coins.length > 1) acts.append(h("span", { class: "sub", text: "Two trending CAs" }));
      card.append(acts);
    }
    wrap.append(card);
  }
  const pub = state.trending.filter((c) => {
    const w = c.tx?.h1;
    if (!w) return false;
    const r = ratio(w.buys, w.sells);
    const n = (w.buys || 0) + (w.sells || 0);
    return r != null && r >= 1.15 && (w.buyers == null || w.buyers >= (w.sellers || 0)) && n >= 20;
  });
  const live = h("div", { class: "panel" });
  live.append(
    h("div", { class: "panel-head" },
      h("h2", { text: "Public 1h buy-side flow (not smart money)" }),
      h("span", { class: "pill live" }, h("span", { class: "pulse" }), "LIVE"),
      h("span", { class: "panel-updated", text: stamp("LIVE", state.trendingAt, state.trendingErr) })
    ),
    h("div", { class: "panel-note", text: "Live GeckoTerminal trending pools whose 1h buy/sell ratio is at least 1.15×, with at least 20 txs. This is unlabeled public flow." })
  );
  if (!pub.length) live.append(h("div", { class: "empty", text: "No live pools currently meet that public-flow filter." }));
  else {
    const table = h("table", { class: "data" });
    table.append(h("thead", {}, h("tr", {}, h("th", { text: "Token" }), h("th", { class: "num", text: "1h buy/sell" }), h("th", { class: "num", text: "1h vol" }), h("th", { class: "num", text: "1h" }))));
    const tb = h("tbody");
    for (const c of pub) {
      const w = c.tx.h1;
      const tr = h("tr", { style: { cursor: "pointer" }, onclick: () => { state.nav = "terminal"; if (isMobile()) state.mobileTab = "charts"; selectToken(c); renderNav(); } });
      tr.append(
        h("td", {}, h("strong", { text: c.symbol }), " ", capInline(c), " ", h("span", { class: "sub", text: c.name })),
        h("td", { class: "num", text: formatRatio(w.buys, w.sells) }),
        h("td", { class: "num", text: formatUsd(c.vol?.h1, "size") }),
        h("td", { class: "num " + pctClass(c.chg?.h1), text: formatPct(c.chg?.h1) })
      );
      tb.append(tr);
    }
    table.append(tb);
    live.append(table);
  }
  wrap.append(live);
  return wrap;
}

function renderFlow() {
  const wrap = h("div", { class: "stack" });
  wrap.append(h("h1", { class: "page-head", text: "Flow" }));
  wrap.append(h("p", { class: "page-lead", text: "Live public buy and sell counts on GeckoTerminal Solana trending pools, refreshed about every 60s. This is not labeled smart-money flow. The GMGN Smart Net Inflow tape is on Live Alerts, as a snapshot." }));
  const panel = h("div", { class: "panel" });
  panel.append(h("div", { class: "panel-head" },
    h("h2", { text: "Trending pool flow" }),
    h("span", { class: "pill live" }, h("span", { class: "pulse" }), "LIVE"),
    h("span", { class: "panel-updated", text: stamp("LIVE", state.trendingAt, state.trendingErr) })
  ));
  const table = h("table", { class: "data" });
  table.append(h("thead", {}, h("tr", {},
    h("th", { text: "Token" }), h("th", { class: "num", text: "5m B/S" }), h("th", { class: "num", text: "1h B/S" }),
    h("th", { class: "num", text: "1h ratio" }), h("th", { class: "num", text: "1h vol" }), h("th", { class: "num", text: "1h" })
  )));
  const tb = h("tbody");
  const rows = state.trending.slice().sort((a, b) => {
    const ra = ratio(a.tx?.h1?.buys, a.tx?.h1?.sells) || 0;
    const rb = ratio(b.tx?.h1?.buys, b.tx?.h1?.sells) || 0;
    return (Number.isFinite(rb) ? rb : 99) - (Number.isFinite(ra) ? ra : 99);
  });
  for (const c of rows) {
    const m5 = c.tx?.m5 || {};
    const h1w = c.tx?.h1 || {};
    const tr = h("tr", { style: { cursor: "pointer" }, onclick: () => { state.nav = "terminal"; selectToken(c); renderNav(); } });
    tr.append(
      h("td", {}, h("strong", { text: c.symbol }), " ", capInline(c), " ", h("span", { class: "chip", text: c.dex || "" })),
      h("td", { class: "num", text: (m5.buys ?? "—") + " / " + (m5.sells ?? "—") }),
      h("td", { class: "num", text: (h1w.buys ?? "—") + " / " + (h1w.sells ?? "—") }),
      h("td", { class: "num", text: formatRatio(h1w.buys, h1w.sells) }),
      h("td", { class: "num", text: formatUsd(c.vol?.h1, "size") }),
      h("td", { class: "num " + pctClass(c.chg?.h1), text: formatPct(c.chg?.h1) })
    );
    tb.append(tr);
  }
  table.append(tb);
  panel.append(table);
  wrap.append(panel);
  return wrap;
}

function renderWatchlist() {
  const wrap = h("div", { class: "stack" });
  wrap.append(h("h1", { class: "page-head", text: "Watchlist" }));
  wrap.append(h("p", { class: "page-lead", text: "Saved in this browser only (localStorage). Paste a Solana contract address, or an EVM 0x address. Prices refresh about every 60s from DexScreener." }));
  const form = h("div", { class: "watch-add" });
  const input = h("input", { type: "text", placeholder: "Paste a contract address", value: state.caInput, spellcheck: "false" });
  input.addEventListener("input", (e) => { state.caInput = e.target.value; });
  const add = () => {
    const q = state.caInput.trim();
    if (!q) return;
    const chain = q.startsWith("0x") ? "ethereum" : "solana";
    if (state.watchlist.some((w) => w.address === q && w.chain === chain)) { toast("Already on your watchlist"); return; }
    state.watchlist.push({ chain, address: q, symbol: shortCa(q), name: "", addedAt: new Date().toISOString() });
    saveJson(LS_WATCH, state.watchlist);
    state.caInput = "";
    loadWatchlist().then(() => renderWorkspace());
    resolveAndSelect(chain, q);
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
  form.append(input, h("button", { class: "btn primary", type: "button", onclick: add }, "Add"));
  wrap.append(form);
  wrap.append(h("div", { class: "panel-note", style: { border: "none", padding: "0 0 8px" }, text: stamp("LIVE", state.watchAt, null) }));
  if (!state.watchlist.length) {
    wrap.append(h("div", { class: "empty", text: "No watched tokens yet. Paste a CA above, or use “Add to watchlist” on a chart." }));
    return wrap;
  }
  requestCaps(state.watchlist.map((w) => state.watchData[w.chain + ":" + w.address] || { chain: w.chain, address: w.address }));
  for (const w of state.watchlist) {
    const tok = state.watchData[w.chain + ":" + w.address];
    const card = h("div", { class: "token-card" });
    const sym = tok?.symbol || w.symbol;
    const chg = tok?.chg?.h1 ?? tok?.chg?.h24;
    card.append(h("div", { class: "top" },
      h("div", {},
        h("div", { class: "name-row" }, h("span", { class: "sym", text: sym }), capInline(tok || { chain: w.chain, address: w.address }), ageInline(tok || { chain: w.chain, address: w.address }), h("span", { class: "chip", text: chainLabel(w.chain) })),
        h("div", { class: "ca", text: w.address })
      ),
      h("div", { class: "right" },
        h("div", { class: "mono", text: formatUsd(tok?.price) }),
        h("div", { class: "mono " + pctClass(chg), text: formatPct(chg) })
      )
    ));
    const acts = h("div", { class: "actions" });
    acts.append(h("button", { class: "btn sm primary", type: "button", onclick: () => {
      if (tok) { selectToken(tok); state.nav = "terminal"; if (isMobile()) state.mobileTab = "charts"; renderAll(); }
      else resolveAndSelect(w.chain, w.address);
    } }, "Live chart"));
    acts.append(h("button", { class: "btn sm", type: "button", onclick: () => copyText(w.address) }, "Copy CA"));
    acts.append(h("a", { class: "btn sm", href: dsUrl(w.chain, w.address), target: "_blank", rel: "noreferrer" }, "DexScreener"));
    acts.append(h("button", { class: "btn sm", type: "button", onclick: () => {
      state.watchlist = state.watchlist.filter((x) => !(x.chain === w.chain && x.address === w.address));
      saveJson(LS_WATCH, state.watchlist);
      renderWorkspace();
    } }, "Remove"));
    card.append(acts);
    wrap.append(card);
  }
  return wrap;
}

function renderKol() {
  const wrap = h("div", { class: "stack" });
  wrap.append(h("h1", { class: "page-head", text: "KOL Signals" }));
  wrap.append(snapBanner());
  wrap.append(h("div", { class: "callout info" },
    "KOL count: —. GMGN did not show KOL counts in this capture, so no KOL figure is filled in. Nansen Scan is not connected (Cloudflare check). Nothing here is invented."
  ));
  const table = h("table", { class: "data" });
  table.append(h("thead", {}, h("tr", {}, h("th", { text: "Token" }), h("th", { class: "num", text: "KOL count" }), h("th", { class: "num", text: "Smart wallets" }), h("th", { class: "num", text: "Snapshot 1h" }))));
  const tb = h("tbody");
  for (const c of snapshotCoins()) {
    tb.append(h("tr", {},
      h("td", {}, h("strong", { text: c.symbol }), " ", capInline(c, { snapshot: true }), " ", h("span", { class: "ca", text: shortCa(c.address) })),
      h("td", { class: "num", text: countOrDash(c.kolCount) }),
      h("td", { class: "num", text: countOrDash(c.smartWalletCount) }),
      h("td", { class: "num " + pctClass(c.chg?.h1), text: formatPct(c.chg?.h1) })
    ));
  }
  table.append(tb);
  const panel = h("div", { class: "panel" });
  panel.append(
    h("div", { class: "panel-head" }, h("h2", { text: "Snapshot tokens" }), h("span", { class: "pill snap", text: "as of " + (state.smart?.asOfET || "—") })),
    table
  );
  wrap.append(panel);
  return wrap;
}

function renderNansen() {
  const wrap = h("div", { class: "stack" });
  wrap.append(h("h1", { class: "page-head", text: "Nansen Scan" }));
  wrap.append(h("div", { class: "callout warn" },
    h("strong", { text: "Nansen Scan not connected. " }),
    "A Cloudflare security check blocked the earlier session, so no Nansen figures are on this site. This panel stays empty rather than filling in estimated numbers. Turning on “Route traffic through this computer” in the Grok Bot app may help on a later refresh."
  ));
  wrap.append(h("p", { class: "page-lead", text: "When a future refresh sets nansenConnected to true in data/smart-money.json and provides fields, they will appear here. Until then, every Nansen value is shown as not connected." }));
  return wrap;
}

/* ---------- Live Fib Pullback scanner (public OHLCV, approximate levels) ---------- */
const LS_FIB = "smt-fib-v1";
const LS_FIB_FIRED = "smt-fib-fired-v1";
const FIB_LIST_EVERY = 150000;     // candidate list every 2.5 min while the tab is open
const FIB_LIST_IDLE = 360000;      // every 6 min when the site is open but this tab is not
const FIB_OHLCV_EVERY = 8000;      // one token every 8s while the tab is open
const FIB_OHLCV_IDLE = 90000;      // every 30s otherwise, so alerts can still fire lightly
const FIB_OHLCV_WHALE = 15000;     // slower if Whale Flow is the focused tab
const FIB_OHLCV_TTL = 4 * 60000;   // reuse candles for 4 minutes
const FIB_MAX = 24;
const FIB_MIN_PUMP = 2.9;          // ~3x swing from pre-ATH low to ATH
const FIB_APPROACH = 0.05;         // within 5% above a level
const FIB_PRESETS = {
  pump: { id: "pump", label: "Pump.fun ($40K+, 0.618/0.786)", minMc: 40000, minLiq: 10000, minVol: 1000, ratios: [0.618, 0.786], pumpOnly: true },
  runners: { id: "runners", label: "Runners ($1M+, 0.618/0.786/0.886)", minMc: 1_000_000, minLiq: 50000, minVol: 1000, ratios: [0.618, 0.786, 0.886], pumpOnly: false },
};
const savedFib = loadJson(LS_FIB, {});
const fib = {
  preset: savedFib.preset === "runners" ? "runners" : "pump",
  scope: savedFib.scope === "all" ? "all" : "solana",
  candidates: [], candAt: null, candErr: null,
  cache: {},
  rows: [],
  cursor: 0,
  at: null, err: null, lastToken: null, lastTf: null,
  fired: loadJson(LS_FIB_FIRED, {}),
  listBusy: false, tickBusy: false,
};
function saveFib() { saveJson(LS_FIB, { preset: fib.preset, scope: fib.scope }); }
function saveFibFired() {
  const cutoff = Date.now() - 90 * 24 * 3600000;
  const keys = Object.keys(fib.fired);
  if (keys.length > 500) {
    for (const k of keys) if (fib.fired[k] < cutoff) delete fib.fired[k];
  }
  saveJson(LS_FIB_FIRED, fib.fired);
}
function fibPreset() { return FIB_PRESETS[fib.preset] || FIB_PRESETS.pump; }
function onFibView() {
  return isMobile() ? state.mobileTab === "fib" : state.nav === "fib";
}
function fibScopeLocked() { return fib.preset === "pump"; }
function effectiveFibScope() { return fibScopeLocked() ? "solana" : fib.scope; }
function isPumpToken(tok) {
  const addr = String(tok.address || "");
  const dex = String(tok.dex || "").toLowerCase();
  return /pump$/i.test(addr) || dex === "pumpswap" || dex === "pump-fun" || dex === "pumpfun";
}
function tokenCap(tok) {
  const mc = num(tok.mc);
  if (mc != null && mc > 0) return mc;
  const fdv = num(tok.fdv);
  return fdv != null && fdv > 0 ? fdv : null;
}
function fibOhlcvKey(tok, tf) {
  const net = GT_NET[tok.network] || tok.network || "solana";
  return net + ":" + tok.pool + ":" + (tf?.label || "1h");
}
function fibTimeframe(tok) {
  const ageMs = tok.createdAt ? Date.now() - new Date(tok.createdAt).getTime() : null;
  if (Number.isFinite(ageMs) && ageMs < 48 * 3600000) return { path: "minute", aggregate: 15, label: "15m", limit: 1000 };
  return { path: "hour", aggregate: 1, label: "1h", limit: 1000 };
}
function parseOhlcv(data) {
  const raw = data?.data?.attributes?.ohlcv_list || [];
  const rows = raw
    .map((r) => ({ time: Number(r[0]), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]) }))
    .filter((r) => Number.isFinite(r.time) && Number.isFinite(r.high) && Number.isFinite(r.low) && Number.isFinite(r.close))
    .sort((a, b) => a.time - b.time);
  const dedup = [];
  for (const r of rows) {
    if (dedup.length && dedup[dedup.length - 1].time === r.time) dedup[dedup.length - 1] = r;
    else dedup.push(r);
  }
  return dedup;
}
function computeSwing(rows) {
  if (!rows || rows.length < 2) return null;
  let athI = 0;
  for (let i = 1; i < rows.length; i++) if (rows[i].high > rows[athI].high) athI = i;
  const ath = rows[athI].high;
  let low = rows[0].low;
  for (let i = 1; i <= athI; i++) if (rows[i].low < low) low = rows[i].low;
  if (!(ath > low) || !(low > 0)) return null;
  return { ath, low, athTime: rows[athI].time, multiple: ath / low };
}
function fibEvaluate(tok, rows, ratios) {
  const sw = computeSwing(rows);
  if (!sw || sw.multiple < FIB_MIN_PUMP) return { skip: "swing", multiple: sw ? sw.multiple : null };
  const cap = tokenCap(tok);
  const px = num(tok.price);
  const supply = (px > 0 && cap > 0) ? cap / px : null;
  const close = rows[rows.length - 1].close;
  const toMc = (p) => (supply ? p * supply : p);
  const currentMc = supply ? toMc(close) : cap;
  if (currentMc == null || !(currentMc > 0)) return { skip: "mc" };
  const athMc = toMc(sw.ath);
  const lowMc = toMc(sw.low);
  const levels = ratios.map((r) => ({
    ratio: r,
    label: String(r),
    mc: athMc - r * (athMc - lowMc),
  }));
  const deepest = levels[levels.length - 1];
  let status = "above";
  let statusLabel = "Above " + levels[0].label;
  let next = levels[0];
  let atLevel = null;
  if (currentMc <= deepest.mc) {
    status = "invalidated";
    statusLabel = "Invalidated (below " + deepest.label + ")";
    next = null;
  } else {
    for (let i = 0; i < levels.length; i++) {
      const lv = levels[i];
      const deeper = levels[i + 1];
      if (currentMc > lv.mc) {
        if (currentMc <= lv.mc * (1 + FIB_APPROACH)) {
          status = "approaching";
          statusLabel = "Approaching " + lv.label;
          next = lv;
        } else {
          status = "above";
          statusLabel = "Above " + lv.label;
          next = lv;
        }
        break;
      }
      if (!deeper || currentMc > deeper.mc) {
        status = "at";
        statusLabel = "At " + lv.label;
        atLevel = lv;
        next = deeper || null;
        break;
      }
    }
  }
  let near = levels[0];
  let nearDist = Infinity;
  for (const lv of levels) {
    const d = Math.abs(currentMc - lv.mc) / lv.mc;
    if (d < nearDist) { nearDist = d; near = lv; }
  }
  const nextDistPct = next && next.mc > 0 ? ((currentMc - next.mc) / next.mc) * 100 : null;
  const risk = riskCache[riskKey(tok)];
  const riskData = risk && !risk.loading ? risk.data : null;
  return {
    skip: null,
    id: (tok.network || "solana") + ":" + tok.address,
    tok, rows,
    currentMc, athMc, lowMc, multiple: sw.multiple, athTime: sw.athTime,
    levels, status, statusLabel, next, atLevel, nextDistPct,
    near, nearDistPct: nearDist * 100,
    supply, close,
    holders: tok.holders ?? riskData?.holders ?? null,
    risk,
    danger: !!(riskData && riskData.danger),
  };
}
function fibPassesLiveFilters(tok, preset, scope) {
  if (!tok || !tok.address || !tok.pool) return false;
  if (scope === "solana" && (tok.network || "solana") !== "solana") return false;
  if (preset.pumpOnly && !isPumpToken(tok)) return false;
  const cap = tokenCap(tok) || 0;
  const liq = num(tok.liquidity) || 0;
  const vol = num(tok.vol?.h24) || 0;
  if (cap < preset.minMc) return false;
  if (liq < preset.minLiq) return false;
  if (vol < preset.minVol) return false;
  return true;
}
function mergeFibCandidates(list) {
  const best = new Map();
  for (const tok of list) {
    if (!tok || !tok.address) continue;
    const id = (tok.network || "solana") + ":" + tok.address;
    const cur = best.get(id);
    if (!cur || (num(tok.liquidity) || 0) > (num(cur.liquidity) || 0)) best.set(id, tok);
  }
  return [...best.values()];
}
function rankFibCandidates(list) {
  return list.slice().sort((a, b) => {
    const retrace = (t) => (num(t.chg?.h1) || 0) + (num(t.chg?.h6) || 0);
    const ra = retrace(a), rb = retrace(b);
    if ((ra < 0) !== (rb < 0)) return ra < 0 ? -1 : 1;
    return (num(b.vol?.h24) || 0) - (num(a.vol?.h24) || 0);
  }).slice(0, FIB_MAX);
}
async function fibFetchPumpswap() {
  const data = await fetchJson(GT + "/networks/solana/dexes/pumpswap/pools?include=base_token,quote_token,dex&sort=h24_volume_usd_desc");
  return (data.data || []).map((p) => poolToToken(p, data.included)).filter((t) => t.address && t.pool);
}
async function fibFetchAllTrending() {
  if (whale.globalPools.length && whale.globalAt && Date.now() - whale.globalAt.getTime() < 180000) return whale.globalPools;
  const data = await fetchJson(GT + "/networks/trending_pools?include=base_token,quote_token,dex");
  return (data.data || []).map((p) => poolToToken(p, data.included)).filter((t) => t.address && t.pool);
}
async function fibFetchBoostTokens(scope) {
  let list = state.boosts;
  const fresh = state.boostsAt && Date.now() - state.boostsAt.getTime() < 180000;
  if (!fresh || !list.length) {
    const data = await fetchJson(DS + "/token-boosts/latest/v1");
    list = Array.isArray(data) ? data : [];
  }
  const wanted = list.filter((b) => b.tokenAddress && (scope === "all" || b.chainId === "solana")).slice(0, 20);
  if (!wanted.length) return [];
  const byChain = {};
  for (const b of wanted) {
    const c = b.chainId || "solana";
    (byChain[c] || (byChain[c] = [])).push(b.tokenAddress);
  }
  const out = [];
  for (const [chain, addrs] of Object.entries(byChain)) {
    const unique = [...new Set(addrs)];
    const pairs = await fetchJson(DS + "/tokens/v1/" + chain + "/" + unique.join(","));
    const arr = Array.isArray(pairs) ? pairs : [];
    const grouped = {};
    for (const p of arr) {
      const a = p.baseToken?.address;
      if (!a) continue;
      (grouped[a] || (grouped[a] = [])).push(p);
    }
    for (const ps of Object.values(grouped)) {
      const tok = dsPairToToken(pickBestPair(ps));
      if (tok) out.push(tok);
    }
  }
  return out;
}
async function loadFibCandidates({ force } = {}) {
  if (fib.listBusy) return;
  if (!force && fib.candAt && Date.now() - fib.candAt < 90000 && fib.candidates.length) return;
  fib.listBusy = true;
  const preset = fibPreset();
  const scope = effectiveFibScope();
  const gathered = [];
  const errors = [];
  const add = (list) => { for (const t of list || []) gathered.push(t); };
  add(state.trending);
  add(trendingList("5m").slice(0, 10));
  add(state.newPools);
  if (scope === "all") add(whale.globalPools);
  const jobs = [];
  // Skip the background pumpswap list while the live chart is on screen (saves GeckoTerminal budget).
  if (preset.pumpOnly && !gtBlocked() && (onFibView() || !chartVisible())) jobs.push(["pumpswap", fibFetchPumpswap]);
  if (scope === "all" && !gtBlocked() && (onFibView() || !chartVisible())) jobs.push(["trending-all", fibFetchAllTrending]);
  jobs.push(["boosts", () => fibFetchBoostTokens(scope)]);
  const results = await Promise.allSettled(jobs.map(([, fn]) => fn()));
  results.forEach((res, i) => {
    if (res.status === "fulfilled") add(res.value);
    else errors.push(jobs[i][0] + ": " + (res.reason?.message || res.reason));
  });
  const merged = mergeFibCandidates(gathered);
  const passed = merged.filter((t) => fibPassesLiveFilters(t, preset, scope));
  fib.candidates = rankFibCandidates(passed);
  fib.candAt = new Date();
  fib.candErr = errors.length ? errors.join("; ") : null;
  fib.listBusy = false;
  fibRebuildRows();
}
async function fetchFibOhlcv(tok) {
  const net = GT_NET[tok.network] || tok.network || "solana";
  const spec = fibTimeframe(tok);
  const url = GT + "/networks/" + net + "/pools/" + tok.pool + "/ohlcv/" + spec.path +
    "?aggregate=" + spec.aggregate + "&limit=" + spec.limit + "&currency=usd";
  const data = await fetchJson(url);
  return { rows: parseOhlcv(data), tf: spec };
}
async function fibOhlcvTick() {
  if (fib.tickBusy) return;
  const list = fib.candidates;
  if (!list.length) {
    if (!fib.candAt) await loadFibCandidates();
    return;
  }
  let tok = null;
  let tf = null;
  for (let i = 0; i < list.length; i++) {
    const t = list[(fib.cursor + i) % list.length];
    const spec = fibTimeframe(t);
    const c = fib.cache[fibOhlcvKey(t, spec)];
    if (!c || Date.now() - c.at >= FIB_OHLCV_TTL) {
      tok = t;
      tf = spec;
      fib.cursor = (fib.cursor + i + 1) % list.length;
      break;
    }
  }
  if (!tok) {
    fibRebuildRows();
    return;
  }
  fib.tickBusy = true;
  try {
    const got = await fetchFibOhlcv(tok);
    fib.cache[fibOhlcvKey(tok, got.tf)] = { at: Date.now(), rows: got.rows, tf: got.tf, err: null };
    fib.lastToken = tok.symbol;
    fib.lastTf = got.tf.label;
    fib.err = null;
    fibLoadRisk(tok);
  } catch (e) {
    if (e.name === "AbortError") { fib.tickBusy = false; return; }
    if (e.code === "BACKOFF" || e.code === "429") {
      fib.err = e.message;
      fib.tickBusy = false;
      if (onFibView()) refreshFibBody();
      return;
    }
    fib.cache[fibOhlcvKey(tok, tf)] = { at: Date.now() - FIB_OHLCV_TTL + 60000, rows: [], tf, err: e.message };
    fib.err = e.message;
  }
  fib.tickBusy = false;
  fibRebuildRows();
}
function fibLoadRisk(tok) {
  const key = riskKey(tok);
  const existing = riskCache[key];
  if (existing && (existing.loading || Date.now() - existing.at < RISK_TTL)) {
    if (existing.data) return;
  }
  Promise.resolve(loadRisk(tok)).then(() => {
    if (onFibView() || fib.rows.length) fibRebuildRows();
  }).catch(() => {});
}
function fibRebuildRows() {
  const preset = fibPreset();
  const out = [];
  let pending = 0;
  for (const tok of fib.candidates) {
    const spec = fibTimeframe(tok);
    const c = fib.cache[fibOhlcvKey(tok, spec)];
    if (!c || !c.rows || !c.rows.length) { pending += 1; continue; }
    const row = fibEvaluate(tok, c.rows, preset.ratios);
    if (!row || row.skip) continue;
    if (row.danger) continue;
    row.tf = c.tf?.label || spec.label;
    row.ohlcvAt = c.at;
    out.push(row);
    fibCheckAlerts(row);
  }
  out.sort((a, b) => {
    if (a.status === "invalidated" && b.status !== "invalidated") return 1;
    if (b.status === "invalidated" && a.status !== "invalidated") return -1;
    const order = { at: 0, approaching: 1, above: 2, invalidated: 3 };
    const da = order[a.status] ?? 4;
    const db = order[b.status] ?? 4;
    if (da !== db) return da - db;
    return (a.nearDistPct || 99) - (b.nearDistPct || 99);
  });
  fib.rows = out;
  fib.pending = pending;
  fib.at = new Date();
  if (onFibView()) refreshFibBody();
}
function fibCheckAlerts(row) {
  if (row.danger) return;
  let wrote = false;
  for (let i = 0; i < row.levels.length; i++) {
    const lv = row.levels[i];
    const key = row.id + ":" + lv.ratio;
    if (fib.fired[key]) continue;
    if (row.currentMc > lv.mc) continue;
    const next = row.levels[i + 1];
    const throughNext = next && row.currentMc <= next.mc;
    fib.fired[key] = Date.now();
    wrote = true;
    if (!throughNext) {
      notifyAlert("fib", "Fib " + lv.label, row.symbol + " reached the " + lv.label + " fib at " + formatUsd(row.currentMc, "size") + " MC (ATH " + formatUsd(row.athMc, "size") + ")");
    }
  }
  if (wrote) saveFibFired();
}
function maybeKickFib() {
  if (!onFibView()) return;
  if (!fib.candAt || Date.now() - fib.candAt > 30000) loadFibCandidates({ force: !fib.candAt });
  else if (fib.candidates.length && !fib.rows.length) fibOhlcvTick();
}
function startFibPollers() {
  const listLoop = async () => {
    if (!document.hidden) await loadFibCandidates();
    setTimeout(listLoop, onFibView() ? FIB_LIST_EVERY : FIB_LIST_IDLE);
  };
  const ohlcvLoop = async () => {
    if (!document.hidden && !gtBlocked() && (onFibView() || !chartVisible())) await fibOhlcvTick();
    const delay = !onFibView() ? FIB_OHLCV_IDLE : (onWhaleView() ? FIB_OHLCV_WHALE : FIB_OHLCV_EVERY);
    setTimeout(ohlcvLoop, delay);
  };
  setTimeout(listLoop, onFibView() ? 400 : 14000);
  setTimeout(ohlcvLoop, onFibView() ? 1600 : 22000);
}
function setFibPreset(v) {
  if (!FIB_PRESETS[v] || fib.preset === v) return;
  fib.preset = v;
  fib.cursor = 0;
  saveFib();
  renderWorkspace();
  loadFibCandidates({ force: true });
}
function setFibScope(v) {
  if (fibScopeLocked()) return;
  if (v !== "all" && v !== "solana") return;
  fib.scope = v;
  fib.cursor = 0;
  saveFib();
  renderWorkspace();
  loadFibCandidates({ force: true });
}
function fibStamp() {
  const bits = [stamp("LIVE", fib.at || fib.candAt, fib.err || fib.candErr)];
  bits.push(fib.rows.length + " on board");
  if (fib.candidates.length) bits.push("scanning " + fib.candidates.length);
  if (fib.pending) bits.push(fib.pending + " waiting on candles");
  if (fib.lastToken) bits.push("last " + fib.lastToken + (fib.lastTf ? " " + fib.lastTf : ""));
  return bits.join(" · ");
}
function renderFib() {
  const wrap = h("div", { class: "stack", style: { maxWidth: "1240px" } });
  const preset = fibPreset();
  wrap.append(h("h1", { class: "page-head", text: "Fib Pullback" }));
  wrap.append(h("div", { class: "callout info" },
    h("strong", { text: "Free public data, approximate levels — not financial advice. " }),
    "Swings are mapped from each pool’s visible candles (hourly, or 15m for coins younger than 48 hours): the ATH is the highest high, the swing low is the lowest low before that ATH, and each level is ATH − ratio × (ATH − low), converted to market cap with the current supply. Pump.fun’s own API blocks browser access (Cloudflare / no CORS), so Pump.fun coins are detected from a mint ending in “pump” or a PumpSwap / Pump.fun pool on GeckoTerminal and DexScreener. Dead or rugged tokens (low liquidity, near-zero 24h volume, or a RugCheck danger flag) and swings smaller than about 3× are skipped."
  ));
  const controls = h("div", { class: "chart-tools fib-tools", style: { padding: "0" } });
  const presets = h("div", { class: "seg" });
  for (const p of Object.values(FIB_PRESETS)) {
    presets.append(h("button", { type: "button", class: fib.preset === p.id ? "active" : "", onclick: () => setFibPreset(p.id) }, p.id === "pump" ? "Pump.fun ($40K+, 0.618/0.786)" : "Runners ($1M+, 0.618/0.786/0.886)"));
  }
  const scope = h("div", { class: "seg" });
  for (const [v, l] of [["solana", "Solana"], ["all", "All chains"]]) {
    const locked = fibScopeLocked() && v === "all";
    scope.append(h("button", {
      type: "button",
      class: (effectiveFibScope() === v ? "active" : "") + (locked ? " locked" : ""),
      disabled: locked ? "" : undefined,
      title: locked ? "Pump.fun is Solana-only" : "",
      onclick: () => setFibScope(v),
    }, l));
  }
  controls.append(h("span", { class: "sub", text: "Preset" }), presets, scope);
  if (fibScopeLocked()) controls.append(h("span", { class: "sub", text: "Pump.fun is Solana-only" }));
  wrap.append(controls);
  const panel = h("div", { class: "panel" });
  panel.append(
    h("div", { class: "panel-head" },
      h("h2", { text: preset.label }),
      h("span", { class: "pill live" }, h("span", { class: "pulse" }), "LIVE"),
      h("span", { class: "panel-updated", id: "fib-updated", text: fibStamp() })
    ),
    h("div", { class: "panel-note", text: "Sorted by closest to a fib level. Alerts fire once per token and level (saved in this browser) when price first reaches 0.618, 0.786" + (preset.ratios.includes(0.886) ? " or 0.886" : "") + ". The candidate list refreshes about every 2–3 minutes while this tab is open; candles are fetched in rotation and cached 4 minutes. Polling stays light so Whale Flow and Tracked Wallets keep their own budgets, and it pauses when this browser tab is hidden." }),
    h("div", { class: "panel-body", id: "fib-body" }, fibBody())
  );
  wrap.append(panel);
  wrap.append(h("p", { class: "page-lead", text: "Levels can miss an earlier ATH or launch low if it falls outside the candle window (about 41 days of hourly bars, or ~10 days of 15m bars). Market caps are approximate. This is not a Nansen or GMGN smart-money feed." }));
  return wrap;
}
function refreshFibBody() {
  const body = document.getElementById("fib-body");
  const up = document.getElementById("fib-updated");
  if (up) up.textContent = fibStamp();
  if (!body) return;
  const st = body.scrollTop;
  clear(body);
  body.append(fibBody());
  body.scrollTop = st;
}
function fibBody() {
  const box = h("div");
  if (!fib.candidates.length && !fib.candAt) {
    box.append(h("div", { class: "empty", text: "Loading candidate tokens from GeckoTerminal and DexScreener…" }));
    return box;
  }
  if (!fib.rows.length) {
    const why = fib.err && !fib.candidates.length
      ? "Error: " + fib.err
      : (fib.candidates.length
        ? (fib.pending ? "Found " + fib.candidates.length + " candidates. Mapping swings from candles… " + fib.pending + " still loading." : "No tokens in this preset currently have a ~3× swing and a usable candle history. The board fills in as pools are scanned.")
        : (fib.candErr ? "Could not build a candidate list: " + fib.candErr : "No tokens currently pass the liquidity, volume and market-cap filters for this preset."));
    box.append(h("div", { class: "empty", text: why }));
    return box;
  }
  if (isMobile()) {
    for (const r of fib.rows) box.append(fibCard(r));
    return box;
  }
  const table = h("table", { class: "data fib-table" });
  table.append(h("thead", {}, h("tr", {},
    h("th", { text: "Token" }), h("th", { class: "num", text: "MC" }), h("th", { class: "num", text: "ATH → low" }),
    h("th", { text: "Levels" }), h("th", { class: "num", text: "Next" }), h("th", { text: "Status" }),
    h("th", { class: "num", text: "Liq" }), h("th", { text: "5m / 1h / 6h / 24h" }), h("th", { text: "Age" }),
    h("th", { text: "Risk" }), h("th", { text: "Chart" }), h("th", { text: "Links" })
  )));
  const tb = h("tbody");
  for (const r of fib.rows) tb.append(fibTableRow(r));
  table.append(tb);
  box.append(table);
  return box;
}
function fibChgLine(tok) {
  const c = tok.chg || {};
  const bits = ["m5", "h1", "h6", "h24"].map((k) => {
    return h("span", { class: "mono " + pctClass(c[k]), text: formatPct(c[k]) });
  });
  const line = h("span", { class: "fib-chgs" });
  bits.forEach((el, i) => { if (i) line.append(" "); line.append(el); });
  return line;
}
function fibLevelsCell(r) {
  const cell = h("div", { class: "fib-levels" });
  for (const lv of r.levels) {
    const isNext = r.next && lv.ratio === r.next.ratio;
    const isAt = r.atLevel && lv.ratio === r.atLevel.ratio;
    cell.append(h("div", { class: "mono" + (isAt ? " up" : isNext ? " accent-lv" : "") },
      lv.label + " " + formatUsd(lv.mc, "size")
    ));
  }
  return cell;
}
function fibStatusChip(r) {
  const cls = r.status === "at" ? "fib-at" : r.status === "approaching" ? "fib-approach" : r.status === "invalidated" ? "fib-inv" : "fib-above";
  return h("span", { class: "chip " + cls, text: r.statusLabel });
}
function fibRiskBadge(r) {
  const c = r.risk;
  if (!c || (c.loading && !c.data)) return h("span", { class: "chip", text: "risk…" });
  if (!c.data) return h("span", { class: "sub", text: "—" });
  const counts = { red: 0, amber: 0, green: 0 };
  for (const f of c.data.flags) if (counts[f.level] != null) counts[f.level] += 1;
  const tone = counts.red ? "red" : counts.amber ? "amber" : "green";
  const label = counts.red ? counts.red + " red" : counts.amber ? counts.amber + " amber" : counts.green + " green";
  return h("span", { class: "rflag " + tone, text: label, title: c.data.source || "" });
}
function fibLinks(tok) {
  const frag = h("span", { style: { display: "inline-flex", gap: "8px", flexWrap: "wrap" } });
  frag.append(h("a", { href: dsUrl(tok.network, tok.address), target: "_blank", rel: "noreferrer", text: "DexScreener" }));
  const g = gmgnUrl(tok.network || "solana", tok.address);
  if (g) frag.append(h("a", { href: g, target: "_blank", rel: "noreferrer", text: "GMGN" }));
  return frag;
}
function fibTableRow(r) {
  const tok = r.tok;
  const nextTxt = r.status === "invalidated"
    ? "—"
    : (r.next ? (r.nextDistPct != null && r.nextDistPct > 0 ? r.next.label + " in " + Math.abs(r.nextDistPct).toFixed(1) + "%" : "at " + (r.atLevel || r.next).label) : "—");
  return h("tr", {},
    h("td", {},
      h("a", { href: "#", text: tok.symbol, onclick: (e) => { e.preventDefault(); openFibToken(tok); } }),
      " ", capInline({ ...tok, mc: r.currentMc ?? tok.mc }),
      h("div", { class: "sub" },
        h("span", { class: "chip", text: tok.chainLabel }),
        isPumpToken(tok) ? h("span", { class: "chip", text: "pump.fun" }) : null,
        " ",
        h("button", { class: "btn sm", type: "button", title: tok.address, onclick: () => copyText(tok.address) }, shortCa(tok.address))
      )
    ),
    h("td", { class: "num", text: formatUsd(r.currentMc, "size") }),
    h("td", { class: "num" },
      formatUsd(r.athMc, "size") + " → " + formatUsd(r.lowMc, "size"),
      h("div", { class: "sub", text: trimNum(r.multiple) + "× · " + (r.tf || "") })
    ),
    h("td", {}, fibLevelsCell(r)),
    h("td", { class: "num", text: nextTxt }),
    h("td", {}, fibStatusChip(r)),
    h("td", { class: "num" },
      formatUsd(tok.liquidity, "size"),
      h("div", { class: "sub", text: "holders " + (r.holders == null ? "—" : formatHolders(r.holders)) })
    ),
    h("td", {}, fibChgLine(tok)),
    h("td", { text: formatAge(tok.createdAt) }),
    h("td", {}, fibRiskBadge(r)),
    h("td", {}, fibSparkline(r)),
    h("td", {}, fibLinks(tok))
  );
}
function fibCard(r) {
  const tok = r.tok;
  const nextTxt = r.status === "invalidated"
    ? "Below " + r.levels[r.levels.length - 1].label
    : (r.next && r.nextDistPct != null && r.nextDistPct > 0 ? r.next.label + " in " + Math.abs(r.nextDistPct).toFixed(1) + "%" : r.statusLabel);
  return h("div", { class: "token-card fib-card", style: { marginBottom: "8px", cursor: "default" } },
    h("div", { class: "top" },
      h("div", {},
        h("div", { class: "name-row" },
          h("span", { class: "sym", text: tok.symbol }),
          capInline({ ...tok, mc: r.currentMc ?? tok.mc }),
          h("span", { class: "chip", text: tok.chainLabel }),
          isPumpToken(tok) ? h("span", { class: "chip", text: "pump.fun" }) : null,
          fibStatusChip(r)
        ),
        h("div", { class: "sub" },
          h("button", { class: "btn sm", type: "button", onclick: () => copyText(tok.address) }, shortCa(tok.address)),
          " · ATH " + formatUsd(r.athMc, "size") + " → low " + formatUsd(r.lowMc, "size") + " (" + trimNum(r.multiple) + "×)"
        )
      ),
      h("div", { class: "right" },
        h("div", { class: "mono", style: { fontSize: "13px", fontWeight: "600" }, text: nextTxt }),
        fibSparkline(r)
      )
    ),
    h("div", { class: "stat-row" },
      fibLevelsCell(r),
      statChip("Liq", formatUsd(tok.liquidity, "size")),
      statChip("Holders", r.holders == null ? "—" : formatHolders(r.holders)),
      statChip("Age", formatAge(tok.createdAt)),
      fibRiskBadge(r)
    ),
    h("div", { class: "sub", style: { margin: "4px 0" } }, "5m / 1h / 6h / 24h ", fibChgLine(tok)),
    h("div", { class: "actions" },
      h("button", { class: "btn sm primary", type: "button", onclick: () => openFibToken(tok) }, "Live chart"),
      fibLinks(tok)
    )
  );
}
function fibSparkline(r) {
  const closes = (r.rows || []).map((c) => r.supply ? c.close * r.supply : c.close).filter((v) => Number.isFinite(v) && v > 0);
  if (closes.length < 2) return h("span", { class: "fib-spark-wrap", text: "—" });
  const w = 120, hgt = 36, pad = 2;
  const step = Math.max(1, Math.ceil(closes.length / 48));
  const pts = closes.filter((_, i) => i % step === 0 || i === closes.length - 1);
  const levelVals = r.levels.map((lv) => lv.mc).filter((v) => Number.isFinite(v));
  const min = Math.min(...pts, ...levelVals);
  const max = Math.max(...pts, ...levelVals);
  const span = max - min || 1;
  const xAt = (i) => pad + (i / (pts.length - 1)) * (w - pad * 2);
  const yAt = (v) => pad + (1 - (v - min) / span) * (hgt - pad * 2);
  let d = "";
  pts.forEach((v, i) => { d += (i ? " L " : "M ") + xAt(i).toFixed(1) + " " + yAt(v).toFixed(1); });
  const colors = { 0.618: "#4da3ff", 0.786: "#f5a623", 0.886: "#f43f5e" };
  const lines = r.levels.map((lv) => {
    const y = yAt(lv.mc).toFixed(1);
    return '<line x1="' + pad + '" x2="' + (w - pad) + '" y1="' + y + '" y2="' + y + '" stroke="' + (colors[lv.ratio] || "#8b97a8") + '" stroke-width="1" stroke-dasharray="2 2" />';
  }).join("");
  const wrap = h("span", { class: "fib-spark-wrap", title: "Close vs fib levels (" + (r.tf || "") + ")" });
  wrap.innerHTML = '<svg class="fib-spark" viewBox="0 0 ' + w + " " + hgt + '" width="' + w + '" height="' + hgt + '" aria-hidden="true">' + lines + '<path d="' + d + '" fill="none" stroke="#e8eef5" stroke-width="1.25" /></svg>';
  return wrap;
}
function openFibToken(tok) {
  const found = [...state.trending, ...state.newPools, ...whale.globalPools, ...fib.candidates].find((t) => t.address === tok.address && (t.network || "solana") === (tok.network || "solana"));
  if (found) selectToken(found); else resolveAndSelect(tok.network || "solana", tok.address);
  state.nav = "terminal";
  if (isMobile()) state.mobileTab = "charts";
  renderAll();
}


function renderCustom() {
  const wrap = h("div", { class: "stack" });
  wrap.append(h("h1", { class: "page-head", text: "Custom Alerts" }));
  wrap.append(renderNotifyPanel());
  wrap.append(h("p", { class: "page-lead", text: "Price alerts are stored only in this browser. They fire against live DexScreener or GeckoTerminal prices for tokens on your watchlist or the trending list. They are not wallet alerts and they are not sent as push notifications unless you grant permission." }));
  const tok = state.selected;
  const form = h("div", { class: "watch-add", style: { flexWrap: "wrap" } });
  form.append(h("span", { class: "sub", style: { alignSelf: "center" }, text: tok ? "Alert on " + tok.symbol : "Select a token on Terminal first" }));
  const cond = h("select", { class: "btn" });
  cond.append(h("option", { value: "above", text: "Price above" }), h("option", { value: "below", text: "Price below" }));
  cond.value = state.alertDraft.condition;
  cond.addEventListener("change", (e) => { state.alertDraft.condition = e.target.value; });
  const price = h("input", { type: "number", step: "any", placeholder: "USD price", value: state.alertDraft.price, style: { maxWidth: "160px" } });
  price.addEventListener("input", (e) => { state.alertDraft.price = e.target.value; });
  form.append(cond, price, h("button", { class: "btn primary", type: "button", onclick: () => {
    if (!tok) { toast("Select a token first"); return; }
    const p = Number(state.alertDraft.price);
    if (!Number.isFinite(p) || p <= 0) { toast("Enter a price"); return; }
    state.customAlerts.push({
      id: "a" + Date.now(), chain: tok.network, address: tok.address, symbol: tok.symbol,
      condition: state.alertDraft.condition, price: p, createdAt: new Date().toISOString(),
    });
    saveJson(LS_ALERTS, state.customAlerts);
    state.alertDraft.price = "";
    toast("Alert saved locally");
    renderWorkspace();
  } }, "Save alert"));
  wrap.append(form);
  if (!state.customAlerts.length) {
    wrap.append(h("div", { class: "empty", text: "No custom alerts yet." }));
    return wrap;
  }
  const table = h("table", { class: "data" });
  table.append(h("thead", {}, h("tr", {}, h("th", { text: "Token" }), h("th", { text: "Condition" }), h("th", { class: "num", text: "Level" }), h("th", { text: "Status" }), h("th", { text: "" }))));
  const tb = h("tbody");
  requestCaps(state.customAlerts);
  for (const a of state.customAlerts) {
    const fired = state.firedAlerts[a.id];
    tb.append(h("tr", {},
      h("td", {}, a.symbol + "  " + shortCa(a.address), " ", capInline({ chain: a.chain, address: a.address, symbol: a.symbol })),
      h("td", { text: a.condition }),
      h("td", { class: "num", text: formatUsd(a.price) }),
      h("td", { class: fired ? "side-buy" : "", text: fired ? "Triggered" : "Watching" }),
      h("td", {}, h("button", { class: "btn sm", type: "button", onclick: () => {
        state.customAlerts = state.customAlerts.filter((x) => x.id !== a.id);
        saveJson(LS_ALERTS, state.customAlerts);
        renderWorkspace();
      } }, "Remove"))
    ));
  }
  table.append(tb);
  const panel = h("div", { class: "panel" });
  panel.append(table);
  wrap.append(panel);
  return wrap;
}

function checkCustomAlerts(tokens) {
  if (!state.customAlerts.length || !tokens) return;
  const byId = {};
  for (const t of tokens) byId[(t.network || "solana") + ":" + t.address] = t;
  for (const a of state.customAlerts) {
    if (state.firedAlerts[a.id]) continue;
    const t = byId[(a.chain || "solana") + ":" + a.address];
    if (!t || t.price == null) continue;
    const hit = a.condition === "above" ? t.price >= a.price : t.price <= a.price;
    if (hit) {
      const msg = a.symbol + capSuffix(t) + " is " + formatUsd(t.price) + " (" + a.condition + " " + formatUsd(a.price) + ") at " + formatET(new Date(), true);
      state.firedAlerts[a.id] = msg;
      notifyAlert("price", "Price alert", msg);
    }
  }
}


/* ---------- Live on-chain whale flow (public GeckoTerminal trades, not smart-money labeled) ---------- */
const LS_WHALE = "smt-whale-v1";
const WHALE_POOL_EVERY = 30000;     // one pool every 30s while Whale Flow is open
const WHALE_POOL_IDLE = 120000;      // one pool every 60s in the background
const WHALE_GLOBAL_EVERY = 120000;  // all-chain trending list refresh
const WHALE_MAX_POOLS = 10;
const WHALE_KEEP = 3000;
const WHALE_BUYS_JSON = "data/whale-buys.json";
// Whale trades are kept for 24 hours (was 60 minutes) and saved in this browser,
// so they no longer vanish an hour later or when the page is reloaded.
const WHALE_WINDOW_MS = 24 * 60 * 60 * 1000;
const LS_WHALE_TRADES = "smt-whale-trades-v1";
const EXPLORER = {
  solana: "https://solscan.io/account/",
  eth: "https://etherscan.io/address/",
  ethereum: "https://etherscan.io/address/",
  bsc: "https://bscscan.com/address/",
  base: "https://basescan.org/address/",
  arbitrum: "https://arbiscan.io/address/",
  polygon_pos: "https://polygonscan.com/address/",
  avax: "https://snowtrace.io/address/",
  optimism: "https://optimistic.etherscan.io/address/",
};
const WHALE_DS_CHAIN = { eth: "ethereum", polygon_pos: "polygon", avax: "avalanche" };
const savedWhale = loadJson(LS_WHALE, {});
const whale = {
  threshold: Number(savedWhale.threshold) > 0 ? Number(savedWhale.threshold) : 1000,
  scope: savedWhale.scope === "all" ? "all" : "solana",
  side: ["all", "buy", "sell"].includes(savedWhale.side) ? savedWhale.side : "buy",
  trades: loadWhaleTrades(),
  globalPools: [], globalAt: null, globalErr: null,
  cursor: 0, at: null, err: null, lastPool: null, scanned: new Set(),
  serverAt: null, serverErr: null,
};
function saveWhale() { saveJson(LS_WHALE, { threshold: whale.threshold, scope: whale.scope, side: whale.side }); }
function whaleTimeMs(r) {
  const t = new Date(r && r.t).getTime();
  return Number.isFinite(t) ? t : 0;
}
function loadWhaleTrades() {
  const saved = loadJson(LS_WHALE_TRADES, []);
  const cutoff = Date.now() - WHALE_WINDOW_MS;
  const rows = (Array.isArray(saved) ? saved : [])
    .filter((r) => r && typeof r.key === "string" && whaleTimeMs(r) >= cutoff)
    .sort((a, b) => whaleTimeMs(b) - whaleTimeMs(a))
    .slice(0, WHALE_KEEP);
  return new Map(rows.map((r) => [r.key, r]));
}
function saveWhaleTrades() {
  saveJson(LS_WHALE_TRADES, [...whale.trades.values()]);
}
// Hourly server-side whale history (tools/whale_collect.py, run by push-snapshot.sh).
// Merged by the same key as the live feed; existing rows are kept, so a failed or
// older fetch never removes anything.
async function loadWhaleServer() {
  try {
    const data = await fetchJson(WHALE_BUYS_JSON, { cacheBust: true });
    if (!data || !Array.isArray(data.trades)) throw new Error("Invalid whale-buys.json");
    const ageBefore = tokenAgeIndex.size;
    noteTokenAges(data.pools);
    noteTokenAges(data.trades);
    const newAges = tokenAgeIndex.size > ageBefore;
    let added = 0;
    for (const r of data.trades) {
      if (!r || typeof r.key !== "string" || whale.trades.has(r.key)) continue;
      whale.trades.set(r.key, r);
      added += 1;
    }
    whale.serverAt = data.updatedET || null;
    whale.serverErr = null;
    pruneWhales();
    if ((added || newAges) && onWhaleView()) refreshWhaleBody();
    else if (onWhaleView()) { const up = document.getElementById("whale-updated"); if (up) up.textContent = whaleStamp(); }
  } catch (e) {
    whale.serverErr = e.message || String(e);
  }
}
// Shown rows: inside the 24h window and at/above the chosen min size (or a tracked
// smart wallet on a young pool at $150+). Changing the min size only hides rows;
// it never deletes them, so lowering it again brings them back.
function whaleVisible(r) {
  if (whaleTimeMs(r) < Date.now() - WHALE_WINDOW_MS) return false;
  const usd = Number(r.usd);
  return usd >= whale.threshold || (!!r.smart && usd >= 150);
}

function mergePoolLists(lists) {
  const best = new Map();
  for (const list of lists) {
    for (const t of list || []) {
      if (!t || !t.pool || !t.address) continue;
      const id = (t.network || "solana") + ":" + t.pool;
      const cur = best.get(id);
      if (!cur) best.set(id, t);
    }
  }
  return [...best.values()];
}
function whalePools() {
  if (whale.scope === "all") return (whale.globalPools || []).filter((p) => p.pool && p.address).slice(0, WHALE_MAX_POOLS);
  const five = trendingList("5m").slice(0, WHALE_MAX_POOLS);
  const rest = trendingList(state.trendWin === "5m" ? "24h" : state.trendWin);
  const merged = mergePoolLists([five, rest, state.trending]);
  const preferred = new Set(five.map((t) => t.pool));
  merged.sort((a, b) => (preferred.has(b.pool) ? 1 : 0) - (preferred.has(a.pool) ? 1 : 0));
  return merged.filter((p) => p.pool && p.address).slice(0, WHALE_MAX_POOLS);
}
function poolAgeMs(tok) {
  if (!tok || !tok.createdAt) return null;
  const t = new Date(tok.createdAt).getTime();
  return Number.isFinite(t) ? Date.now() - t : null;
}
function isYoungPool(tok) {
  const age = poolAgeMs(tok);
  return age != null && age < 30 * 60 * 1000;
}
function whaleQualifies(tok, usd, wallet) {
  if (usd == null) return false;
  if (usd >= whale.threshold) return { keep: true, smart: null };
  const entry = tok && isYoungPool(tok) && usd >= 150 ? trackedEntryFor(wallet) : null;
  if (entry) return { keep: true, smart: entry };
  return { keep: false, smart: null };
}
async function loadWhaleGlobal() {
  if (whale.scope !== "all") return;
  try {
    const data = await fetchJson(GT + "/networks/trending_pools?include=base_token,quote_token,dex");
    whale.globalPools = (data.data || []).map((p) => poolToToken(p, data.included)).filter((t) => t.address);
    whale.globalAt = new Date();
    whale.globalErr = null;
  } catch (e) { whale.globalErr = e.message; }
}
async function whaleTick() {
  const pools = whalePools();
  if (!pools.length) return;
  const tok = pools[whale.cursor % pools.length];
  whale.cursor = (whale.cursor + 1) % Math.max(pools.length, 1);
  const net = GT_NET[tok.network] || tok.network;
  const url = GT + "/networks/" + net + "/pools/" + tok.pool + "/trades?trade_volume_in_usd_greater_than=" + Math.floor(Math.min(whale.threshold, 25));
  try {
    const data = await fetchJson(url);
    for (const t of data.data || []) {
      const a = t.attributes || {};
      const usd = num(a.volume_in_usd);
      if (tok.network === "solana") trackTradeMatch(a, tok, net);
      const q = whaleQualifies(tok, usd, a.tx_from_address || "");
      if (!q.keep) continue;
      const key = net + ":" + a.tx_hash + ":" + a.kind + ":" + tok.pool;
      if (whale.trades.has(key)) continue;
      whale.trades.set(key, {
        key, t: a.block_timestamp, side: a.kind === "sell" ? "sell" : "buy", usd,
        wallet: a.tx_from_address || "", tx: a.tx_hash, net, network: tok.network,
        symbol: tok.symbol, name: tok.name, address: tok.address, pool: tok.pool, chainLabel: tok.chainLabel,
        price: a.kind === "sell" ? num(a.price_from_in_usd) : num(a.price_to_in_usd),
        mc: tok.mc, fdv: tok.fdv, createdAt: tok.createdAt || null,
        smart: q.smart || null,
        smartTag: q.smart ? trackedTag(q.smart) : null,
      });
      if (a.kind !== "sell" && new Date(a.block_timestamp).getTime() > Math.max(PAGE_START, Date.now() - 180000)) {
        notifyAlert("whale", "Whale buy", tok.symbol + capSuffix(tok) + " " + formatUsd(usd, "size") + " by " + shortCa(a.tx_from_address || ""));
      }
    }
    pruneWhales();
    whale.at = new Date();
    whale.err = null;
    whale.lastPool = tok.symbol;
    whale.scanned.add(tok.pool);
  } catch (e) {
    whale.err = e.message;
  }
  if (onWhaleView()) refreshWhaleBody();
}
function pruneWhales() {
  const cutoff = Date.now() - WHALE_WINDOW_MS;
  const rows = [...whale.trades.values()].filter((r) => whaleTimeMs(r) >= cutoff);
  rows.sort((a, b) => whaleTimeMs(b) - whaleTimeMs(a));
  whale.trades = new Map(rows.slice(0, WHALE_KEEP).map((r) => [r.key, r]));
  saveWhaleTrades();
}
function whaleRepeatStats() {
  const m = new Map();
  for (const r of [...whale.trades.values()].filter(whaleVisible)) {
    if (r.side !== "buy" || !r.wallet) continue;
    const s = m.get(r.wallet) || { buys: 0, tokens: new Set(), usd: 0 };
    s.buys += 1; s.tokens.add(r.address); s.usd += r.usd;
    m.set(r.wallet, s);
  }
  return m;
}
function onWhaleView() {
  return isMobile() ? state.mobileTab === "whales" : state.nav === "whales";
}
function explorerUrl(net, wallet) {
  const base = EXPLORER[net];
  return base && wallet ? base + wallet : "";
}
function whaleDsUrl(r) {
  return "https://dexscreener.com/" + (WHALE_DS_CHAIN[r.net] || r.network) + "/" + r.address;
}

function renderWhales() {
  const wrap = h("div", { class: "stack", style: { maxWidth: "1200px" } });
  wrap.append(h("h1", { class: "page-head", text: "Whale Flow" }));
  wrap.append(h("div", { class: "callout info" },
    h("strong", { text: "Live on-chain whale flow (public data, not smart-money labeled). " }),
    "Large public trades on currently trending pools from GeckoTerminal. These wallets are not GMGN or Nansen smart money; “repeat whale” only means the wallet made several large buys in this feed. The GMGN smart-money snapshot is a separate tab."
  ));
  const controls = h("div", { class: "chart-tools", style: { padding: "0" } });
  const thr = h("div", { class: "seg" });
  for (const v of [500, 1000, 2500, 5000, 10000]) {
    thr.append(h("button", { type: "button", class: whale.threshold === v ? "active" : "", onclick: () => setWhaleThreshold(v) }, "≥ $" + (v >= 1000 ? (v / 1000) + "K" : v)));
  }
  const custom = h("input", { type: "number", min: "100", step: "100", value: String(whale.threshold), title: "Custom minimum USD",
    style: { width: "96px", background: "var(--bg)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: "7px", padding: "5px 8px", fontSize: "12px" } });
  custom.addEventListener("change", (e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 100) setWhaleThreshold(v); });
  const side = h("div", { class: "seg" });
  for (const [v, l] of [["buy", "Buys"], ["sell", "Sells"], ["all", "Both"]]) {
    side.append(h("button", { type: "button", class: whale.side === v ? "active" : "", onclick: () => { whale.side = v; saveWhale(); renderWorkspace(); } }, l));
  }
  const scope = h("div", { class: "seg" });
  for (const [v, l] of [["solana", "Solana"], ["all", "All chains"]]) {
    scope.append(h("button", { type: "button", class: whale.scope === v ? "active" : "", onclick: () => setWhaleScope(v) }, l));
  }
  controls.append(h("span", { class: "sub", text: "Min size" }), thr, custom, side, scope);
  wrap.append(controls);
  const panel = h("div", { class: "panel" });
  panel.append(
    h("div", { class: "panel-head" },
      h("h2", { text: "Large trades" }),
      h("span", { class: "pill live" }, h("span", { class: "pulse" }), "LIVE"),
      h("span", { class: "panel-updated", id: "whale-updated", text: whaleStamp() })
    ),
    h("div", { class: "panel-body", id: "whale-body" }, whaleBody())
  );
  wrap.append(panel);
  wrap.append(h("p", { class: "page-lead", text: "Refresh: one trending pool is checked every 30 seconds in rotation while this tab is open (every 60 seconds in the background), across the top " + WHALE_MAX_POOLS + " pools, so each pool about every 5 minutes while this tab is open (about 10 minutes in the background). GeckoTerminal's free API allows only a few calls per minute, so this is deliberately gentle. Trades are kept for 24 hours and saved in this browser, so they stay on the list after a reload. An hourly server job also saves whale trades of $1K+ from the Solana trending pools into data/whale-buys.json, so trades from hours when this page was closed still show up here, on every device. Polling pauses when this browser tab is hidden and backs off on rate limits. Your size, side and chain settings are saved in this browser." }));
  return wrap;
}
function setWhaleThreshold(v) {
  whale.threshold = v;
  saveWhale();
  renderWorkspace();
}
function setWhaleScope(v) {
  whale.scope = v;
  whale.cursor = 0;
  whale.scanned = new Set();
  saveWhale();
  if (v === "all" && !whale.globalPools.length) loadWhaleGlobal().then(() => { if (onWhaleView()) renderWorkspace(); });
  renderWorkspace();
}
function whaleStamp() {
  const pools = whalePools();
  const bits = [stamp("LIVE", whale.at, whale.err)];
  bits.push("scanned " + Math.min(whale.scanned.size, pools.length) + "/" + pools.length + " pools");
  if (whale.lastPool) bits.push("last " + whale.lastPool);
  if (whale.serverAt) bits.push("hourly history as of " + whale.serverAt);
  if (whale.scope === "all" && whale.globalErr) bits.push("all-chain list error: " + whale.globalErr);
  return bits.join(" · ");
}
function refreshWhaleBody() {
  const body = document.getElementById("whale-body");
  const up = document.getElementById("whale-updated");
  if (up) up.textContent = whaleStamp();
  if (!body) return;
  const st = body.scrollTop;
  clear(body);
  body.append(whaleBody());
  body.scrollTop = st;
}
function whaleBody() {
  const repeat = whaleRepeatStats();
  const rows = [...whale.trades.values()].filter(whaleVisible).filter((r) => whale.side === "all" || r.side === whale.side)
    .sort((a, b) => whaleTimeMs(b) - whaleTimeMs(a));
  requestCaps(rows);
  const box = h("div");
  const repeats = [...repeat.entries()].filter(([, s]) => s.buys >= 2 || s.tokens.size >= 2).sort((a, b) => b[1].usd - a[1].usd);
  if (repeats.length) {
    const rp = h("div", { class: "panel-note" }, h("strong", { text: "Repeat whales (2+ large buys or 2+ tokens, last 24h): " }));
    repeats.slice(0, 8).forEach(([w, s], i) => {
      if (i) rp.append(" · ");
      rp.append(h("span", { class: "mono", text: shortCa(w) }), " " + s.buys + " buys / " + s.tokens.size + " token" + (s.tokens.size === 1 ? "" : "s") + " " + formatUsd(s.usd, "size"));
    });
    box.append(rp);
  }
  if (!rows.length) {
    box.append(h("div", { class: "empty", text: whale.err && !whale.trades.size ? "Error: " + whale.err : (whalePools().length ? "No trades at or above " + formatUsd(whale.threshold, "size") + " yet. The feed fills in as pools are scanned." : "Waiting for the trending pool list…") }));
    return box;
  }
  if (isMobile()) {
    for (const r of rows.slice(0, 500)) box.append(whaleCard(r, repeat.get(r.wallet)));
    return box;
  }
  const table = h("table", { class: "data" });
  table.append(h("thead", {}, h("tr", {},
    h("th", { text: "Time" }), h("th", { text: "Token" }), h("th", { text: "Chain" }), h("th", { text: "Side" }),
    h("th", { class: "num", text: "Size" }), h("th", { text: "Wallet" }), h("th", { text: "Links" })
  )));
  const tb = h("tbody");
  for (const r of rows.slice(0, 500)) {
    const s = repeat.get(r.wallet);
    const isRepeat = s && (s.buys >= 2 || s.tokens.size >= 2);
    tb.append(h("tr", {},
      h("td", { class: "mono", text: formatEtDayClock(r.t) }),
      h("td", {}, h("a", { href: "#", text: r.symbol, onclick: (e) => { e.preventDefault(); openWhaleToken(r); } }), " ", capInline(r), ageInline(r)),
      h("td", { text: r.chainLabel }),
      h("td", { class: r.side === "buy" ? "side-buy" : "side-sell", text: r.side === "buy" ? "Buy" : "Sell" }),
      h("td", { class: "num", text: formatUsd(r.usd, "size") }),
      h("td", {}, walletLink(r), isRepeat ? h("span", { class: "chip whale", text: "repeat whale ×" + s.buys }) : null, r.smart ? h("span", { class: "chip tracked", text: r.smartTag === "top-15 profitable wallet" || (r.smart && r.smart.top) ? "smart · top-15" : "smart" }) : (tracked.byFull.has(r.wallet) ? h("span", { class: "chip tracked", text: tracked.byFull.get(r.wallet).top ? "top-15 profitable wallet" : "tracked smart wallet" }) : null)),
      h("td", {}, tokenLinks(r))
    ));
  }
  table.append(tb);
  box.append(table);
  return box;
}
function walletLink(r) {
  const url = explorerUrl(r.net, r.wallet);
  return url ? h("a", { class: "mono", href: url, target: "_blank", rel: "noreferrer", text: shortCa(r.wallet) }) : h("span", { class: "mono", text: shortCa(r.wallet) });
}
function tokenLinks(r) {
  const frag = h("span", { style: { display: "inline-flex", gap: "8px" } });
  frag.append(h("a", { href: whaleDsUrl(r), target: "_blank", rel: "noreferrer", text: "DexScreener" }));
  const g = gmgnUrl(r.network, r.address);
  if (g && GMGN_CHAIN[r.network]) frag.append(h("a", { href: g, target: "_blank", rel: "noreferrer", text: "GMGN" }));
  return frag;
}
function whaleCard(r, s) {
  const isRepeat = s && (s.buys >= 2 || s.tokens.size >= 2);
  return h("div", { class: "token-card", style: { marginBottom: "8px", cursor: "default" } },
    h("div", { class: "top" },
      h("div", {},
        h("div", { class: "name-row" },
          h("span", { class: "sym", text: r.symbol }),
          capInline(r),
          h("span", { class: "chip", text: r.chainLabel }),
          h("span", { class: r.side === "buy" ? "chip up" : "chip down", text: r.side === "buy" ? "Buy" : "Sell" }),
          isRepeat ? h("span", { class: "chip whale", text: "repeat ×" + s.buys }) : null,
          r.smart ? h("span", { class: "chip tracked", text: (r.smart.top ? "smart · top-15" : "smart") }) : (tracked.byFull.has(r.wallet) ? h("span", { class: "chip tracked", text: tracked.byFull.get(r.wallet).top ? "top-15 profitable" : "tracked" }) : null)
        ),
        h("div", { class: "sub" }, formatEtDayClock(r.t) + " · ", walletLink(r), ageInline(r))
      ),
      h("div", { class: "right" }, h("div", { class: "mono", style: { fontSize: "15px", fontWeight: "600" }, text: formatUsd(r.usd, "size") }))
    ),
    h("div", { class: "actions" },
      h("button", { class: "btn sm primary", type: "button", onclick: () => openWhaleToken(r) }, "Live chart"),
      tokenLinks(r)
    )
  );
}
function openWhaleToken(r) {
  const found = [...state.trending, ...whale.globalPools].find((t) => t.pool === r.pool);
  if (found) selectToken(found); else resolveAndSelect(WHALE_DS_CHAIN[r.net] || r.network, r.address);
  state.nav = "terminal";
  if (isMobile()) state.mobileTab = "charts";
  renderAll();
}
function startWhalePollers() {
  const loop = async () => {
    if (!document.hidden && !gtBlocked() && (onWhaleView() || !chartVisible())) await whaleTick();
    setTimeout(loop, onWhaleView() ? WHALE_POOL_EVERY : WHALE_POOL_IDLE);
  };
  setTimeout(loop, 8000);
  setInterval(() => { if (!document.hidden && !gtBlocked() && (onWhaleView() || !chartVisible())) loadWhaleGlobal(); }, WHALE_GLOBAL_EVERY);
  if (whale.scope === "all") setTimeout(loadWhaleGlobal, 5000);
}

function chartVisible() {
  if (isMobile()) return state.mobileTab === "charts";
  return state.nav === "terminal";
}

/* ======================================================================
   Alerts: opt-in sound + browser notifications, toast fallback, throttled
   ====================================================================== */
const LS_NOTIFY = "smt-notify-v1";
const PAGE_START = Date.now();
const notifyCfg = Object.assign(
  { mute: false, sound: false, browser: false, whale: true, tracked: true, price: true, fib: true, early: true },
  loadJson(LS_NOTIFY, {})
);
const notifyLog = { lastByKind: {}, recent: [], suppressed: 0 };
const NOTIFY_KIND_GAP_MS = 20000;   // at most one alert per kind every 20s
const NOTIFY_WINDOW_MS = 5 * 60000; // and at most 8 alerts per 5 minutes overall
const NOTIFY_WINDOW_MAX = 8;
let audioCtx = null;
function saveNotify() { saveJson(LS_NOTIFY, notifyCfg); }
function beep(kind) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = "sine";
    o.frequency.value = kind === "tracked" ? 880 : kind === "price" ? 660 : kind === "fib" ? 740 : kind === "early" ? 980 : 520;
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.18, audioCtx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.35);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + 0.4);
  } catch { /* audio not available */ }
}
function notifyAlert(kind, title, body) {
  if (notifyCfg.mute || notifyCfg[kind] === false) return;
  const now = Date.now();
  notifyLog.recent = notifyLog.recent.filter((t) => now - t < NOTIFY_WINDOW_MS);
  if (now - (notifyLog.lastByKind[kind] || 0) < NOTIFY_KIND_GAP_MS || notifyLog.recent.length >= NOTIFY_WINDOW_MAX) {
    notifyLog.suppressed += 1;
    return;
  }
  notifyLog.lastByKind[kind] = now;
  notifyLog.recent.push(now);
  const extra = notifyLog.suppressed ? " (+" + notifyLog.suppressed + " more held back)" : "";
  notifyLog.suppressed = 0;
  toast(title + " — " + body + extra);
  if (notifyCfg.sound) beep(kind);
  if (notifyCfg.browser && typeof Notification !== "undefined" && Notification.permission === "granted") {
    try { new Notification(title, { body: body + extra, tag: "smt-" + kind }); } catch { /* */ }
  }
}
async function setBrowserNotify(on) {
  if (on && typeof Notification !== "undefined" && Notification.permission !== "granted") {
    try { await Notification.requestPermission(); } catch { /* */ }
    if (Notification.permission !== "granted") { toast("Browser notifications were not allowed; using on-page alerts."); on = false; }
  }
  if (on && typeof Notification === "undefined") { toast("This browser does not support notifications; using on-page alerts."); on = false; }
  notifyCfg.browser = on; saveNotify(); renderAll();
}
function renderNotifyPanel() {
  const panel = h("div", { class: "panel" });
  panel.append(h("div", { class: "panel-head" }, h("h2", { text: "Alert sounds & notifications" }),
    h("span", { class: "panel-updated", text: notifyCfg.mute ? "muted" : "on" })));
  const body = h("div", { class: "notify-grid" });
  const tog = (key, label, onChange) => {
    const id = "nt-" + key;
    const inp = h("input", { type: "checkbox", id });
    inp.checked = !!notifyCfg[key];
    inp.addEventListener("change", (e) => { if (onChange) onChange(e.target.checked); else { notifyCfg[key] = e.target.checked; saveNotify(); renderAll(); } });
    return h("label", { class: "toggle", for: id }, inp, " " + label);
  };
  body.append(
    tog("mute", "Mute all alerts"),
    tog("sound", "Play a sound", (v) => { notifyCfg.sound = v; saveNotify(); if (v) beep("whale"); renderAll(); }),
    tog("browser", "Browser notifications" + (typeof Notification !== "undefined" ? " (" + Notification.permission + ")" : " (unsupported)"), setBrowserNotify),
    tog("whale", "Whale-flow buys at or above your Whale Flow minimum"),
    tog("tracked", "Top-15 profitable / tracked wallet buys"),
    tog("price", "Watchlist / custom price alerts"),
    tog("fib", "Fib pullback: first time price reaches a 0.618 / 0.786 / 0.886 level"),
    tog("early", "Early Runner: safety gates plus 5m volume and one extra signal")
  );
  panel.append(body, h("div", { class: "panel-note", text: "Saved in this browser. Throttled to one alert per type every 20 seconds and 8 per 5 minutes; extra alerts are counted, not lost from the feeds. Alerts only run while this site is open in a tab." }));
  return panel;
}
function muteButton() {
  return h("button", { class: "pill " + (notifyCfg.mute ? "warn" : "live"), type: "button", style: { cursor: "pointer" },
    title: "Toggle alert sounds and notifications",
    onclick: () => { notifyCfg.mute = !notifyCfg.mute; saveNotify(); renderStatus(); toast(notifyCfg.mute ? "Alerts muted" : "Alerts on"); } },
    notifyCfg.mute ? "🔕 Alerts muted" : "🔔 Alerts on");
}

/* ======================================================================
   Live holder risk: RugCheck (Solana) and GoPlus (EVM)
   ====================================================================== */
const RUGCHECK = "https://api.rugcheck.xyz/v1/tokens/";
const GOPLUS = "https://api.gopluslabs.io/api/v1/token_security/";
const GOPLUS_CHAIN = { ethereum: "1", eth: "1", bsc: "56", base: "8453", arbitrum: "42161", polygon: "137", polygon_pos: "137", avalanche: "43114", avax: "43114", optimism: "10" };
const RISK_TTL = 5 * 60000;
const riskCache = {};
function riskKey(tok) { return (tok.network || "solana") + ":" + tok.address; }
async function loadRisk(tok) {
  if (!tok || !tok.address) return;
  const key = riskKey(tok);
  const c = riskCache[key];
  if (c && (c.loading || Date.now() - c.at < RISK_TTL)) return;
  riskCache[key] = { loading: true, at: Date.now(), data: c?.data || null, err: null };
  try {
    let data;
    if ((tok.network || "solana") === "solana") data = parseRugcheck(await fetchJson(RUGCHECK + tok.address + "/report"));
    else if (GOPLUS_CHAIN[tok.network]) {
      const r = await fetchJson(GOPLUS + GOPLUS_CHAIN[tok.network] + "?contract_addresses=" + tok.address);
      const row = r?.result ? (r.result[tok.address.toLowerCase()] || Object.values(r.result)[0]) : null;
      if (!row) throw new Error("GoPlus has no data for this token");
      data = parseGoplus(row);
    } else throw new Error("No free risk source for " + chainLabel(tok.network));
    riskCache[key] = { loading: false, at: Date.now(), data, err: null };
  } catch (e) {
    riskCache[key] = { loading: false, at: Date.now() - RISK_TTL + 60000, data: c?.data || null, err: e.message };
  }
  const el = document.getElementById("risk-card");
  if (el && state.selected && riskKey(state.selected) === key) { clear(el); el.append(riskCardBody(state.selected)); }
}
function flag(level, label, value, note, extra) {
  const o = { level, label, value, note };
  if (extra) Object.assign(o, extra);
  return o;
}
function pctText(v) { return v == null || !Number.isFinite(v) ? "—" : trimNum(v) + "%"; }
function parseRugcheck(d) {
  const flags = [];
  const tokenInfo = d.token || {};
  const mintA = "mintAuthority" in d ? d.mintAuthority : tokenInfo.mintAuthority;
  const freezeA = "freezeAuthority" in d ? d.freezeAuthority : tokenInfo.freezeAuthority;
  flags.push(mintA === undefined ? flag("unknown", "Mint authority", "—") : mintA ? flag("red", "Mint authority", "Active", "Dev can mint more supply") : flag("green", "Mint authority", "Renounced"));
  flags.push(freezeA === undefined ? flag("unknown", "Freeze authority", "—") : freezeA ? flag("red", "Freeze authority", "Active", "Dev can freeze wallets") : flag("green", "Freeze authority", "Renounced"));
  const markets = Array.isArray(d.markets) ? d.markets : [];
  let best = null;
  for (const m of markets) {
    const lp = m.lp || {};
    const liq = (num(lp.quoteUSD) || 0) + (num(lp.baseUSD) || 0);
    if (!best || liq > best.liq) best = { liq, pct: num(lp.lpLockedPct), type: m.marketType };
  }
  const lpPct = best?.pct ?? num(d.lpLockedPct);
  flags.push(lpPct == null ? flag("unknown", "LP locked/burned", "—")
    : flag(lpPct >= 90 ? "green" : lpPct >= 50 ? "amber" : "red", "LP locked/burned", pctText(lpPct), best?.type ? "Main pool: " + best.type : ""));
  const known = d.knownAccounts || {};
  const holders = (Array.isArray(d.topHolders) ? d.topHolders : []).filter((x) => {
    const k = known[x.owner] || known[x.address];
    return !(k && /amm|pool|lock|burn/i.test(String(k.type || k.name || "")));
  });
  if (holders.length) {
    const top10 = holders.slice(0, 10).reduce((s, x) => s + (num(x.pct) || 0), 0);
    const top1 = num(holders[0].pct);
    flags.push(flag(top10 > 50 ? "red" : top10 > 30 ? "amber" : "green", "Top 10 holders", pctText(top10), "Excludes known pool/locker accounts"));
    flags.push(top1 == null ? flag("unknown", "Largest holder", "—") : flag(top1 > 20 ? "red" : top1 > 10 ? "amber" : "green", "Largest holder", pctText(top1)));
    const ins = holders.filter((x) => x.insider).length;
    if (ins) flags.push(flag("amber", "Insider wallets in top holders", String(ins)));
  } else {
    flags.push(flag("unknown", "Top 10 holders", "—"));
  }
  const gi = num(d.graphInsidersDetected);
  if (gi != null) flags.push(flag(gi > 10 ? "red" : gi > 0 ? "amber" : "green", "Insider network wallets", String(gi)));
  const fee = num(d.transferFee?.pct);
  if (fee != null) flags.push(flag(fee > 0 ? "amber" : "green", "Transfer fee", pctText(fee)));
  if (d.rugged === true) flags.unshift(flag("red", "RugCheck", "Marked rugged", "", { danger: true }));
  for (const r of Array.isArray(d.risks) ? d.risks : []) {
    flags.push(flag(r.level === "danger" ? "red" : r.level === "warn" ? "amber" : "unknown", r.name || "Risk", r.value || (r.level || ""), r.description || "", { danger: r.level === "danger" }));
  }
  const metrics = rugcheckMetrics(d, holders, lpPct, mintA, freezeA);
  return {
    source: "RugCheck", url: "https://rugcheck.xyz/tokens/" + d.mint, flags,
    holders: num(d.totalHolders), score: num(d.score_normalised),
    danger: flags.some((f) => f.danger),
    metrics,
  };
}
function rugcheckMetrics(d, holders, lpPctFlag, mintA, freezeA) {
  const markets = Array.isArray(d.markets) ? d.markets : [];
  let lockedUsd = 0, totalUsd = 0, pumpLocked = null, hasPumpMarket = false;
  for (const m of markets) {
    const lp = m.lp || {};
    const usd = (num(lp.quoteUSD) || 0) + (num(lp.baseUSD) || 0);
    const pct = num(lp.lpLockedPct);
    totalUsd += usd;
    if (pct != null) lockedUsd += usd * (pct / 100);
    const typ = String(m.marketType || "").toLowerCase();
    if (/pump/.test(typ)) {
      hasPumpMarket = true;
      if (pct != null) pumpLocked = Math.max(pumpLocked || 0, pct);
    }
  }
  const weightedLp = totalUsd > 0 ? (lockedUsd / totalUsd) * 100 : num(d.lpLockedPct);
  const launch = d.launchpad || {};
  const pumpLaunch = /pump/i.test(String(launch.platform || launch.name || ""));
  const top10 = holders.length ? holders.slice(0, 10).reduce((s, x) => s + (num(x.pct) || 0), 0) : null;
  const top1 = holders.length ? num(holders[0].pct) : null;
  const insiderPct = holders.reduce((s, x) => s + (x.insider ? (num(x.pct) || 0) : 0), 0);
  const insiderN = holders.filter((x) => x.insider).length;
  let sniperPct = null, sniperApprox = false;
  for (const r of Array.isArray(d.risks) ? d.risks : []) {
    if (!/sniper/i.test(String(r.name || r.description || ""))) continue;
    const parsed = num(r.value) ?? num(String(r.value || "").replace(/[^\d.]/g, ""));
    if (parsed != null) { sniperPct = parsed > 1 && parsed <= 100 ? parsed : parsed * 100; break; }
  }
  if (sniperPct == null) { sniperPct = insiderPct; sniperApprox = true; }
  const gi = num(d.graphInsidersDetected) || 0;
  const nets = d.insiderNetworks;
  const netFlag = Array.isArray(nets) ? nets.length > 0 : !!(nets && typeof nets === "object" && Object.keys(nets).length);
  const bundle = gi > 0 || netFlag || (Array.isArray(d.risks) && d.risks.some((r) => /bundle|insider network/i.test(String(r.name || "") + " " + String(r.description || ""))));
  return {
    mintRevoked: mintA === undefined ? null : !mintA,
    freezeRevoked: freezeA === undefined ? null : !freezeA,
    lpPct: weightedLp != null ? weightedLp : lpPctFlag,
    pumpLocked, hasPumpMarket, pumpLaunch,
    top10Pct: top10, top1Pct: top1,
    insiderPct, insiderN, sniperPct, sniperApprox,
    graphInsiders: gi, bundle,
  };
}
function parseGoplus(r) {
  const b = (v) => (v === "1" ? true : v === "0" ? false : null);
  const flags = [];
  const yesNo = (v, label, badLevel, badText, goodText) => {
    const x = b(v);
    flags.push(x == null ? flag("unknown", label, "—") : x ? flag(badLevel, label, badText) : flag("green", label, goodText));
  };
  yesNo(r.is_honeypot, "Honeypot", "red", "Yes — cannot sell", "No");
  const bt = num(r.buy_tax) != null ? num(r.buy_tax) * 100 : null;
  const st = num(r.sell_tax) != null ? num(r.sell_tax) * 100 : null;
  flags.push(bt == null ? flag("unknown", "Buy tax", "—") : flag(bt > 10 ? "red" : bt > 0 ? "amber" : "green", "Buy tax", pctText(bt)));
  flags.push(st == null ? flag("unknown", "Sell tax", "—") : flag(st > 10 ? "red" : st > 0 ? "amber" : "green", "Sell tax", pctText(st)));
  yesNo(r.is_mintable, "Mintable", "red", "Yes", "No");
  yesNo(r.hidden_owner, "Hidden owner", "red", "Yes", "No");
  yesNo(r.owner_change_balance, "Owner can change balances", "red", "Yes", "No");
  yesNo(r.transfer_pausable, "Transfers pausable", "amber", "Yes", "No");
  yesNo(r.is_proxy, "Proxy contract", "amber", "Yes", "No");
  const os = b(r.is_open_source);
  flags.push(os == null ? flag("unknown", "Source verified", "—") : os ? flag("green", "Source verified", "Yes") : flag("amber", "Source verified", "No"));
  const holders = Array.isArray(r.holders) ? r.holders : [];
  if (holders.length) {
    const top10 = holders.filter((x) => String(x.is_locked) !== "1").slice(0, 10).reduce((s, x) => s + (num(x.percent) || 0) * 100, 0);
    flags.push(flag(top10 > 50 ? "red" : top10 > 30 ? "amber" : "green", "Top 10 holders", pctText(top10), "Excludes locked holders"));
  } else flags.push(flag("unknown", "Top 10 holders", "—"));
  const lps = Array.isArray(r.lp_holders) ? r.lp_holders : [];
  if (lps.length) {
    const locked = lps.filter((x) => String(x.is_locked) === "1").reduce((s, x) => s + (num(x.percent) || 0) * 100, 0);
    flags.push(flag(locked >= 90 ? "green" : locked >= 50 ? "amber" : "red", "LP locked", pctText(Math.min(locked, 100))));
  } else flags.push(flag("unknown", "LP locked", "—"));
  return { source: "GoPlus", url: "https://gopluslabs.io/token-security/", flags, holders: num(r.holder_count), score: null, danger: flags.some((f) => f.label === "Honeypot" && f.level === "red") };
}
function renderRiskPanel(tok) {
  const panel = h("div", { class: "panel risk-panel" });
  panel.append(h("div", { class: "panel-head" },
    h("h2", { text: "Holder risk" }),
    h("span", { class: "pill live" }, h("span", { class: "pulse" }), "LIVE"),
    h("span", { class: "panel-updated", text: "RugCheck (Solana) · GoPlus (EVM) · cached 5 min" })));
  const box = h("div", { id: "risk-card" }, riskCardBody(tok));
  panel.append(box);
  loadRisk(tok);
  return panel;
}
function riskCardBody(tok) {
  const c = riskCache[riskKey(tok)];
  const wrap = h("div", { style: { padding: "8px 12px 10px" } });
  if (!c || (c.loading && !c.data)) { wrap.append(h("div", { class: "sub", text: "Loading live safety data…" })); return wrap; }
  if (!c.data) { wrap.append(h("div", { class: "sub", text: "Holder risk unavailable: " + (c.err || "no data") + ". All values shown as —." })); return wrap; }
  const d = c.data;
  const counts = { red: 0, amber: 0, green: 0 };
  for (const f of d.flags) if (counts[f.level] != null) counts[f.level] += 1;
  wrap.append(h("div", { class: "risk-summary" },
    h("span", { class: "rflag red", text: counts.red + " red" }),
    h("span", { class: "rflag amber", text: counts.amber + " amber" }),
    h("span", { class: "rflag green", text: counts.green + " green" }),
    h("span", { class: "sub", text: "Holders " + (d.holders == null ? "—" : formatHolders(d.holders)) + (d.score != null ? " · RugCheck score " + d.score : "") + " · as of " + formatEtClock(new Date(c.at)) + (c.err ? " · last refresh failed: " + c.err : "") }),
    h("a", { href: d.url, target: "_blank", rel: "noreferrer", text: d.source })
  ));
  const grid = h("div", { class: "risk-grid" });
  const order = { red: 0, amber: 1, unknown: 2, green: 3 };
  for (const f of d.flags.slice().sort((a, b) => order[a.level] - order[b.level])) {
    grid.append(h("div", { class: "risk-item " + f.level, title: f.note || "" },
      h("span", { class: "dot" }), h("span", { class: "rl", text: f.label }), h("span", { class: "rv mono", text: f.value || "—" })));
  }
  wrap.append(grid);
  wrap.append(h("div", { class: "sub", style: { marginTop: "6px" }, text: "Automated public checks, not a guarantee. Unknown values show —, never 0." }));
  return wrap;
}

/* ======================================================================
   Tracked smart wallets (from GMGN smart inflow) — live via public RPC
   and matched against public GeckoTerminal trades
   ====================================================================== */
const SMART_WALLETS_JSON = "data/smart-wallets.json";
const TOP_WALLETS_JSON = "data/gmgn-top-wallets.json";
const SOL_RPC = "https://solana-rpc.publicnode.com";
const LS_RESOLVED = "smt-resolved-wallets-v1";
const QUOTE_MINTS = {
  So11111111111111111111111111111111111111112: "SOL",
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY4FHf5PxwM5G9iP: "USDT",
};
const TRACK_SIG_EVERY = 20000;   // one wallet's signatures every 20s
const TRACK_RPC_GAP = 2500;      // at least 2.5s between RPC calls
const TRACK_MAX_AGE_MS = 6 * 3600000;
const tracked = {
  list: [], at: null, err: null, byAbbr: new Map(), byFull: new Map(),
  resolved: loadJson(LS_RESOLVED, {}), cursor: 0, lastSig: {}, seenSig: new Set(),
  top: [], topMeta: null, topErr: null, topCursor: 0,
  hits: new Map(), rpcAt: null, rpcErr: null, lastWallet: null, mintInfo: {}, polled: new Set(),
};
let rpcNextAt = 0;
function abbrOf(w) { return w ? w.slice(0, 4) + "…" + w.slice(-4) : ""; }
async function loadSmartWallets() {
  try {
    const d = await fetchJson(SMART_WALLETS_JSON, { cacheBust: true });
    tracked.list = Array.isArray(d?.wallets) ? d.wallets : [];
    tracked.meta = d;
    tracked.byAbbr = new Map();
    tracked.byFull = new Map();
    for (const w of tracked.list) {
      const full = w.walletFull || tracked.resolved[w.prefix + "…" + w.suffix] || null;
      w._full = full;
      tracked.byAbbr.set(w.prefix + "…" + w.suffix, w);
      if (full) tracked.byFull.set(full, w);
    }
    tracked.at = new Date(); tracked.err = null;
  } catch (e) { tracked.err = e.message; }
  // Primary set: GMGN's top 15 smart wallets by 7D PnL (full addresses). These win any overlap.
  try {
    const t = await fetchJson(TOP_WALLETS_JSON, { cacheBust: true });
    const rows = (Array.isArray(t?.wallets) ? t.wallets : [])
      .filter((w) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(w.walletFull || ""))
      .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)).slice(0, 15);
    tracked.top = rows.map((w) => ({ ...w, wallet: abbrOf(w.walletFull), _full: w.walletFull, top: true }));
    tracked.topMeta = t; tracked.topErr = null;
  } catch (e) { tracked.topErr = e.message; }
  for (const w of tracked.top) tracked.byFull.set(w._full, w);
  if (onTrackedView()) renderWorkspace();
}
function trackedTag(w) { return w && w.top ? "top-15 profitable wallet" : "GMGN smart inflow"; }
function fmtEtStamp(v) {
  if (!v) return "—";
  if (/ET/.test(v)) return v;
  const d = new Date(v);
  if (isNaN(d)) return v;
  return d.toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", month: "short", day: "numeric", year: "numeric" }).replace(/, (\d{4}), /, ", $1 · ") + " ET";
}
function onTrackedView() { return isMobile() ? state.mobileTab === "wallets" : state.nav === "tracked"; }
function trackedEntryFor(full) {
  if (!full) return null;
  if (tracked.byFull.has(full)) return tracked.byFull.get(full);
  const w = tracked.byAbbr.get(abbrOf(full));
  if (w && !w._full) {
    // Learn the full address from a public trade whose wallet matches the GMGN prefix…suffix.
    w._full = full; w._learned = true;
    tracked.byFull.set(full, w);
    tracked.resolved[w.prefix + "…" + w.suffix] = full;
    saveJson(LS_RESOLVED, tracked.resolved);
  }
  return w && w._full === full ? w : null;
}
function addTrackedHit(hit) {
  if (tracked.hits.has(hit.key)) return false;
  tracked.hits.set(hit.key, hit);
  const cutoff = Date.now() - TRACK_MAX_AGE_MS;
  const rows = [...tracked.hits.values()].filter((r) => new Date(r.t).getTime() >= cutoff).sort((a, b) => new Date(b.t) - new Date(a.t)).slice(0, 200);
  tracked.hits = new Map(rows.map((r) => [r.key, r]));
  if (hit.side === "buy" && new Date(hit.t).getTime() > PAGE_START - 60000) {
    notifyAlert("tracked", hit.entry?.top ? "Top-15 profitable wallet buy" : "Tracked smart wallet buy", hit.walletAbbr + " bought " + (hit.symbol || shortCa(hit.mint)) + capSuffix({ address: hit.mint, network: "solana", mint: hit.mint, mc: hit.mc, fdv: hit.fdv }) + (hit.usd != null ? " for " + formatUsd(hit.usd, "size") : ""));
  }
  return true;
}
function trackTradeMatch(a, tok, net) {
  const full = a.tx_from_address;
  const w = trackedEntryFor(full);
  if (!w) return;
  addTrackedHit({
    key: "sig:" + a.tx_hash, t: a.block_timestamp, wallet: full, walletAbbr: w.wallet, entry: w,
    side: a.kind === "sell" ? "sell" : "buy", usd: num(a.volume_in_usd), symbol: tok.symbol, mint: tok.address,
    network: tok.network, net, pool: tok.pool, tx: a.tx_hash, via: "Public trade match", mc: tok.mc, fdv: tok.fdv,
  });
  if (onTrackedView()) refreshTrackedBody();
}
async function rpc(method, params) {
  const wait = rpcNextAt - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  rpcNextAt = Date.now() + TRACK_RPC_GAP;
  if (hostBlocked(SOL_RPC)) throw new Error("RPC backing off");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  let res;
  try {
    res = await fetch(SOL_RPC, { method: "POST", signal: ctrl.signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  } catch (e) {
    noteBackoff(SOL_RPC, 30000);
    throw new Error("RPC unreachable or rate limited; backing off");
  } finally { clearTimeout(timer); }
  if (res.status === 429 || res.status === 403) { noteBackoff(SOL_RPC, 60000); throw new Error("RPC " + res.status + "; backing off"); }
  if (!res.ok) throw new Error("RPC HTTP " + res.status);
  const j = await res.json();
  if (j.error) throw new Error("RPC " + (j.error.message || j.error.code));
  return j.result;
}
function solPrice() {
  const m = state.majors.find((x) => x.symbol === "SOL");
  return m?.price ?? null;
}
function decodeSwap(tx, wallet) {
  if (!tx || !tx.meta || tx.meta.err) return null;
  const keys = (tx.transaction?.message?.accountKeys || []).map((k) => (typeof k === "string" ? k : k.pubkey));
  const i = keys.indexOf(wallet);
  let solDelta = 0;
  if (i >= 0) {
    solDelta = ((tx.meta.postBalances?.[i] ?? 0) - (tx.meta.preBalances?.[i] ?? 0)) / 1e9;
    if (i === 0) solDelta += (tx.meta.fee || 0) / 1e9; // ignore the network fee
  }
  const deltas = {};
  const add = (arr, sign) => {
    for (const b of arr || []) {
      if (b.owner !== wallet) continue;
      const amt = num(b.uiTokenAmount?.uiAmountString ?? b.uiTokenAmount?.uiAmount) || 0;
      deltas[b.mint] = (deltas[b.mint] || 0) + sign * amt;
    }
  };
  add(tx.meta.preTokenBalances, -1);
  add(tx.meta.postTokenBalances, 1);
  let quoteUsd = 0;
  const sp = solPrice();
  if (deltas[Object.keys(QUOTE_MINTS)[0]]) { solDelta += deltas[Object.keys(QUOTE_MINTS)[0]]; delete deltas[Object.keys(QUOTE_MINTS)[0]]; }
  for (const m of ["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY4FHf5PxwM5G9iP"]) {
    if (deltas[m]) { quoteUsd += deltas[m]; delete deltas[m]; }
  }
  const quoteDelta = (sp != null ? solDelta * sp : 0) + quoteUsd;
  const tokens = Object.entries(deltas).filter(([, v]) => Math.abs(v) > 0);
  if (!tokens.length) return null;
  tokens.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const [mint, amt] = tokens[0];
  const side = amt > 0 ? "buy" : "sell";
  const usd = sp == null && !quoteUsd ? null : Math.abs(quoteDelta) || null;
  return { mint, amount: Math.abs(amt), side, usd, sol: Math.abs(solDelta) };
}
async function ensureMintInfo(mints) {
  const need = mints.filter((m) => !tracked.mintInfo[m]);
  if (!need.length) return;
  try {
    const pairs = await fetchJson(DS + "/tokens/v1/solana/" + need.slice(0, 30).join(","));
    for (const p of Array.isArray(pairs) ? pairs : []) {
      const a = p.baseToken?.address;
      if (a) {
        const prev = tracked.mintInfo[a] || {};
        tracked.mintInfo[a] = {
          symbol: p.baseToken.symbol || prev.symbol,
          pool: p.pairAddress || prev.pool,
          price: num(p.priceUsd) ?? prev.price,
          mc: num(p.marketCap) ?? prev.mc,
          fdv: num(p.fdv) ?? prev.fdv,
        };
        rememberCap("solana", a, num(p.marketCap), num(p.fdv));
      }
    }
  } catch { /* symbols optional */ }
  for (const m of need) if (!tracked.mintInfo[m]) tracked.mintInfo[m] = { symbol: null };
}
async function trackedTick() {
  const useTop = tracked.top.length > 0;
  const wallets = useTop ? tracked.top : tracked.list.filter((w) => w._full);
  if (!wallets.length) return;
  const key = useTop ? "topCursor" : "cursor";
  const w = wallets[tracked[key] % wallets.length];
  tracked[key] = (tracked[key] + 1) % wallets.length;
  try {
    const sigs = await rpc("getSignaturesForAddress", [w._full, { limit: 5 }]);
    tracked.rpcAt = new Date(); tracked.rpcErr = null; tracked.lastWallet = w.wallet; tracked.polled.add(w._full);
    const firstPoll = !(w._full in tracked.lastSig);
    const fresh = (sigs || []).filter((s) => !s.err && s.blockTime && !tracked.seenSig.has(s.signature)
      && Date.now() - s.blockTime * 1000 < (firstPoll ? 3600000 : TRACK_MAX_AGE_MS)).slice(0, firstPoll ? 2 : 3);
    if (sigs && sigs[0]) tracked.lastSig[w._full] = sigs[0].signature;
    const decoded = [];
    for (const s of fresh) {
      tracked.seenSig.add(s.signature);
      if (tracked.hits.has("sig:" + s.signature)) continue;
      const tx = await rpc("getTransaction", [s.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1, commitment: "confirmed" }]);
      const sw = decodeSwap(tx, w._full);
      if (sw) decoded.push({ s, sw });
    }
    if (decoded.length) await ensureMintInfo(decoded.map((x) => x.sw.mint));
    for (const { s, sw } of decoded) {
      const info = tracked.mintInfo[sw.mint] || {};
      addTrackedHit({
        key: "sig:" + s.signature, t: new Date(s.blockTime * 1000).toISOString(), wallet: w._full, walletAbbr: w.wallet, entry: w,
        side: sw.side, usd: sw.usd, symbol: info.symbol || null, mint: sw.mint, network: "solana", net: "solana",
        pool: info.pool || "", tx: s.signature, via: "Solana RPC", mc: info.mc, fdv: info.fdv,
      });
    }
  } catch (e) { tracked.rpcErr = e.message; }
  if (onTrackedView()) refreshTrackedBody();
}
function startTrackedPollers() {
  loadSmartWallets();
  setInterval(() => { if (!document.hidden) loadSmartWallets(); }, 10 * 60000);
  const loop = async () => {
    if (!document.hidden && !hostBlocked(SOL_RPC)) await trackedTick();
    setTimeout(loop, onTrackedView() ? TRACK_SIG_EVERY : TRACK_SIG_EVERY * 2);
  };
  setTimeout(loop, 6000);
}
function trackedStamp() {
  const full = tracked.list.filter((w) => w._full).length;
  const bits = [stamp("LIVE", tracked.rpcAt, tracked.rpcErr)];
  if (tracked.top.length) bits.push("top " + tracked.top.length + " polled on-chain (" + tracked.top.filter((w) => tracked.polled.has(w._full)).length + " checked so far) · " + full + " smart-inflow wallets matched via public trades");
  else bits.push(full + "/" + tracked.list.length + " wallets with full address · polled " + tracked.polled.size);
  if (tracked.lastWallet) bits.push("last " + tracked.lastWallet);
  return bits.join(" · ");
}
function refreshTrackedBody() {
  const up = document.getElementById("tracked-updated");
  if (up) up.textContent = trackedStamp();
  const body = document.getElementById("tracked-body");
  if (!body) return;
  const st = body.scrollTop; clear(body); body.append(trackedBody()); body.scrollTop = st;
}
function renderTracked() {
  const wrap = h("div", { class: "stack", style: { maxWidth: "1200px" } });
  wrap.append(h("h1", { class: "page-head", text: "Tracked Wallets" }));
  wrap.append(h("div", { class: "callout info" },
    h("strong", { text: "Live activity of GMGN's top 15 smart wallets by 7D PnL. " }),
    "These 15 are polled on-chain one at a time in rank order (about every 20s while this tab is open, 40s otherwise) through a public Solana RPC. The secondary GMGN Smart Net Inflow wallets (" + (tracked.meta?.updatedET ? "list updated " + tracked.meta.updatedET : "data/smart-wallets.json") + ") are not polled; they show up only when they appear in the public GeckoTerminal trades this site already scans. Swaps are decoded from balance changes, so sizes are estimates. PnL and win rate are GMGN's figures at capture, not live."
  ));
  const panel = h("div", { class: "panel" });
  panel.append(
    h("div", { class: "panel-head" }, h("h2", { text: "Tracked wallet activity" }),
      h("span", { class: "pill live" }, h("span", { class: "pulse" }), "LIVE"),
      h("span", { class: "panel-updated", id: "tracked-updated", text: trackedStamp() })),
    h("div", { class: "panel-body", id: "tracked-body" }, trackedBody())
  );
  wrap.append(panel);
  wrap.append(renderTopWallets());
  const lst = h("div", { class: "panel" });
  lst.append(h("div", { class: "panel-head" }, h("h2", { text: "Secondary: GMGN smart-inflow wallets" }), h("span", { class: "pill snap", text: "matched via public trades only" })));
  const table = h("table", { class: "data" });
  table.append(h("thead", {}, h("tr", {}, h("th", { text: "Wallet" }), h("th", { class: "num", text: "Snapshots" }), h("th", { class: "num", text: "Buys / Sells" }), h("th", { text: "Tokens" }), h("th", { text: "First seen" }), h("th", { text: "Live status" }))));
  const tb = h("tbody");
  for (const w of tracked.list) {
    tb.append(h("tr", {},
      h("td", {}, w._full ? h("a", { class: "mono", href: "https://solscan.io/account/" + w._full, target: "_blank", rel: "noreferrer", text: w.wallet }) : h("span", { class: "mono", text: w.wallet })),
      h("td", { class: "num", text: String(w.snapshots ?? "—") }),
      h("td", { class: "num", text: (w.buys ?? "—") + " / " + (w.sells ?? "—") }),
      h("td", { class: "sub", text: (w.tokens || []).slice(0, 5).join(", ") }),
      h("td", { class: "sub", text: w.firstSeenET || "—" }),
      h("td", { class: "sub", text: w._full ? (w._learned ? "Address learned from a public trade · matched via trades" : "Matched via public trades") : "Waiting for a public-trade match" })
    ));
  }
  table.append(tb);
  lst.append(table);
  wrap.append(lst);
  return wrap;
}
function renderTopWallets() {
  const p = h("div", { class: "panel" });
  const asOf = fmtEtStamp(tracked.topMeta?.asOfET);
  p.append(h("div", { class: "panel-head" }, h("h2", { text: "Top 15 by 7D PnL (GMGN, as of " + asOf + ")" }), h("span", { class: "pill snap", text: "GMGN snapshot" })));
  if (!tracked.top.length) { p.append(h("div", { class: "panel-body" }, h("div", { class: "empty", text: tracked.topErr ? "Top wallet list unavailable: " + tracked.topErr : "Loading top wallets…" }))); return p; }
  const mob = isMobile();
  const table = h("table", { class: "data" });
  const head = mob ? ["#", "Wallet", "7D PnL", "Win"] : ["#", "Wallet", "Label", "7D PnL", "Win rate (7D)", "Trades 7D (buy / sell)", "Last active at capture", "Live status"];
  table.append(h("thead", {}, h("tr", {}, ...head.map((t, i) => h("th", { class: /PnL|Win|Trades/.test(t) ? "num" : "", text: t })))));
  const tb = h("tbody");
  for (const w of tracked.top) {
    const link = h("a", { class: "mono", href: "https://gmgn.ai/sol/address/" + w._full, target: "_blank", rel: "noreferrer", text: w.wallet });
    const label = w.label || (w.tags || []).join(", ") || "—";
    const pnl = (w.pnl7dUsd || "—") + (w.pnl7dPct ? " (" + w.pnl7dPct + ")" : "");
    const status = tracked.polled.has(w._full) ? "Polling on-chain" : "Queued for on-chain polling";
    const cells = mob
      ? [h("td", { text: String(w.rank ?? "—") }), h("td", {}, link, h("div", { class: "sub", text: label })), h("td", { class: "num side-buy", text: pnl }), h("td", { class: "num", text: w.winRate7d || "—" })]
      : [h("td", { text: String(w.rank ?? "—") }), h("td", {}, link, " ", h("a", { class: "sub", href: "https://solscan.io/account/" + w._full, target: "_blank", rel: "noreferrer", text: "Solscan" })),
         h("td", { class: "sub", text: label }), h("td", { class: "num side-buy", text: pnl }), h("td", { class: "num", text: w.winRate7d || "—" }),
         h("td", { class: "num", text: w.trades7d || "—" }), h("td", { class: "sub", text: w.lastActive || "—" }), h("td", { class: "sub", text: status })];
    tb.append(h("tr", {}, ...cells));
  }
  table.append(tb);
  p.append(h("div", { class: "panel-body", style: { overflowX: "auto" } }, table));
  return p;
}
function trackedBody() {
  const box = h("div");
  if (tracked.err && !tracked.list.length) { box.append(h("div", { class: "empty", text: "Tracked wallet list unavailable: " + tracked.err })); return box; }
  const rows = [...tracked.hits.values()];
  requestCaps(rows);
  if (!rows.length) { box.append(h("div", { class: "empty", text: tracked.list.length ? "No swaps from tracked wallets yet in the last 6 hours. Wallets are checked one at a time, about every 20 seconds while this tab is open." : "Loading tracked wallet list…" })); return box; }
  if (isMobile()) {
    for (const r of rows) box.append(h("div", { class: "token-card", style: { marginBottom: "8px", cursor: "default" } },
      h("div", { class: "top" },
        h("div", {},
          h("div", { class: "name-row" }, h("span", { class: "sym", text: r.symbol || shortCa(r.mint) }), capInline(r), ageInline({ ...r, address: r.address || r.mint }),
            h("span", { class: r.side === "buy" ? "chip up" : "chip down", text: r.side === "buy" ? "Buy" : "Sell" }),
            h("span", { class: "chip tracked", text: trackedTag(r.entry) })),
          h("div", { class: "sub" }, formatEtClock(r.t) + " · ", trackedWalletLink(r), " · " + r.via)),
        h("div", { class: "right" }, h("div", { class: "mono", style: { fontSize: "15px", fontWeight: "600" }, text: r.usd == null ? "—" : formatUsd(r.usd, "size") }))),
      h("div", { class: "actions" }, trackedLinks(r))));
    return box;
  }
  const table = h("table", { class: "data" });
  table.append(h("thead", {}, h("tr", {}, h("th", { text: "Time" }), h("th", { text: "Wallet" }), h("th", { text: "Token" }), h("th", { text: "Side" }), h("th", { class: "num", text: "Size" }), h("th", { text: "Source" }), h("th", { text: "Links" }))));
  const tb = h("tbody");
  for (const r of rows) {
    tb.append(h("tr", {},
      h("td", { class: "mono", text: formatEtClock(r.t) }),
      h("td", {}, trackedWalletLink(r), h("span", { class: "chip tracked", text: trackedTag(r.entry) })),
      h("td", {}, h("a", { href: "#", text: r.symbol || shortCa(r.mint), onclick: (e) => { e.preventDefault(); resolveAndSelect("solana", r.mint); } }), " ", capInline(r), ageInline({ ...r, address: r.address || r.mint })),
      h("td", { class: r.side === "buy" ? "side-buy" : "side-sell", text: r.side === "buy" ? "Buy" : "Sell" }),
      h("td", { class: "num", text: r.usd == null ? "—" : formatUsd(r.usd, "size") }),
      h("td", { class: "sub", text: r.via }),
      h("td", {}, trackedLinks(r))
    ));
  }
  table.append(tb);
  box.append(table);
  return box;
}
function trackedWalletLink(r) {
  return h("a", { class: "mono", href: "https://solscan.io/account/" + r.wallet, target: "_blank", rel: "noreferrer", text: r.walletAbbr || shortCa(r.wallet) });
}
function trackedLinks(r) {
  const f = h("span", { style: { display: "inline-flex", gap: "8px", flexWrap: "wrap" } });
  f.append(h("a", { href: "https://dexscreener.com/solana/" + r.mint, target: "_blank", rel: "noreferrer", text: "DexScreener" }));
  f.append(h("a", { href: "https://gmgn.ai/sol/token/" + r.mint, target: "_blank", rel: "noreferrer", text: "GMGN" }));
  if (r.tx) f.append(h("a", { href: "https://solscan.io/tx/" + r.tx, target: "_blank", rel: "noreferrer", text: "Tx" }));
  return f;
}


/* ---------- Hyperliquid xyz stock-perp smart-money snapshot ---------- */
function shortEth(address) {
  if (!address) return "—";
  if (address.length <= 12) return address;
  return address.slice(0, 6) + "…" + address.slice(-4);
}
function formatPx(n) {
  if (n == null || !Number.isFinite(Number(n))) return "—";
  const v = Number(n);
  const abs = Math.abs(v);
  const digits = abs >= 100 ? 2 : abs >= 10 ? 2 : 4;
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
function hlTickers() { return state.hlSmart?.tickers || []; }
function hlActiveTicker() {
  const list = hlTickers();
  if (list.some((t) => t.ticker === state.hlTicker)) return state.hlTicker;
  return list[0]?.ticker || state.hlTicker || "AAPL";
}
function hlRow(ticker) { return hlTickers().find((t) => t.ticker === ticker) || null; }
function syncHlHash(navId) {
  if (navId === "hl-smart") {
    const next = "#hl-smart/" + hlActiveTicker();
    if (location.hash !== next) history.replaceState(null, "", next);
  } else if (navId === "chains") {
    if (location.hash !== "#chains") history.replaceState(null, "", "#chains");
  } else if (navId === "bigbuys") {
    if (location.hash !== "#bigbuys") history.replaceState(null, "", "#bigbuys");
  } else if ((location.hash || "").indexOf("#hl-smart") === 0 || ["chains", "bigbuys"].includes((location.hash || "").replace(/^#/, "").split("/")[0])) {
    history.replaceState(null, "", location.pathname + location.search);
  }
}
function applyHash() {
  const raw = (location.hash || "").replace(/^#/, "");
  const tab = raw.split("/")[0];
  if (tab === "chains") {
    state.nav = "chains";
    state.mobileTab = "chains";
    return;
  }
  if (tab === "bigbuys") {
    state.nav = "bigbuys";
    state.mobileTab = "bigbuys";
    return;
  }
  if (!raw.startsWith("hl-smart")) return;
  state.nav = "hl-smart";
  state.mobileTab = "hl-smart";
  const parts = raw.split("/").filter(Boolean);
  if (parts[1]) {
    state.hlTicker = parts[1].toUpperCase();
    saveJson(LS_HL_TICKER, state.hlTicker);
  }
}
function bigBuyKey(b) {
  return [b.wallet || "", b.mint || "", b.ts || 0].join("|");
}
function bigBuyRemovedMatch(b, removed) {
  // Entries Randec cleared are recorded in the file's "removed" list (same wallet+token+ts).
  const key = bigBuyKey(b);
  return removed.some((k) => k && bigBuyKey(k) === key);
}
// Keep every big buy this browser has seen. The list only shrinks when Randec
// clears entries (they are then in the file's "removed" list). A failed fetch or an
// older cached copy from the CDN (GitHub Pages caches ~10 min) cannot drop rows.
function mergeBigBuys(prev, next) {
  if (!prev || !Array.isArray(prev.buys)) return next;
  const removed = Array.isArray(next.removed) ? next.removed : [];
  const byKey = new Map();
  for (const b of next.buys) if (b) byKey.set(bigBuyKey(b), b);
  for (const b of prev.buys) {
    if (!b || byKey.has(bigBuyKey(b))) continue;
    if (bigBuyRemovedMatch(b, removed)) continue;
    byKey.set(bigBuyKey(b), b);
  }
  const tNext = Date.parse(next.updatedISO || "") || 0;
  const tPrev = Date.parse(prev.updatedISO || "") || 0;
  const newer = tPrev > tNext ? prev : next;
  return Object.assign({}, next, {
    buys: [...byKey.values()].sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0)),
    removed,
    updatedISO: newer.updatedISO,
    updatedET: newer.updatedET,
  });
}
async function loadBigBuys() {
  if (!state.bigBuys) {
    const cached = loadJson(LS_BIG_BUYS, null);
    if (cached && Array.isArray(cached.buys)) state.bigBuys = cached;
  }
  try {
    const data = await fetchJson(BIG_BUYS_JSON, { cacheBust: true });
    if (!data || !Array.isArray(data.buys)) throw new Error("Invalid big-buys.json");
    state.bigBuys = mergeBigBuys(state.bigBuys, data);
    saveJson(LS_BIG_BUYS, state.bigBuys);
    state.bigBuysAt = new Date();
    state.bigBuysErr = null;
  } catch (e) {
    // Keep showing the last good list instead of replacing it with an error.
    state.bigBuysErr = e.message || String(e);
  }
  if (state.nav === "bigbuys") renderWorkspace();
}
function renderBigBuys() {
  const wrap = h("div", { class: "stack", style: { maxWidth: "1280px" } });
  wrap.append(h("h1", { class: "page-head", text: "Big Buys" }));
  wrap.append(h("p", { class: "page-lead", text: "Single smart wallets that bought $1,000 or more of a Solana token under a $1M market cap, from the GMGN Smart Inflow board (1h window while the hourly capture runs, 24h board for overnight rows). Amount is the wallet's gross USD bought in that window and it was still net long at capture. Bot, sniper, bundler and arbitrage wallets are skipped. Rows stay here until you ask for them to be cleared. This is a snapshot, not a live feed, and market cap now is as of detection." }));
  const data = state.bigBuys;
  if (!data) {
    wrap.append(h("div", { class: "empty", text: state.bigBuysErr ? ("Could not load the Big Buys list. " + state.bigBuysErr) : "Loading big buys…" }));
    return wrap;
  }
  const rows = data.buys.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const panel = h("div", { class: "panel" });
  panel.append(h("div", { class: "panel-head" },
    h("h2", { text: rows.length + " big buy" + (rows.length === 1 ? "" : "s") + ", newest first" }),
    h("span", { class: "pill snap", text: "Snapshot" }),
    h("span", { class: "panel-updated", text: "SNAPSHOT as of " + (data.updatedET || "—") })));
  if (!rows.length) {
    panel.append(h("div", { class: "panel-body" }, h("div", { class: "empty", text: "No big buys listed. The scan adds a row when one wallet buys $1,000 or more." })));
    wrap.append(panel);
    return wrap;
  }
  const table = h("table", { class: "data" });
  table.append(h("thead", {}, h("tr", {},
    h("th", { text: "Time (ET)" }), h("th", { text: "Token" }), h("th", { class: "num", text: "Bought" }),
    h("th", { text: "Wallet" }), h("th", { class: "num", text: "MC at buy" }), h("th", { class: "num", text: "MC at detect" }), h("th", { text: "Links" }))));
  const tb = h("tbody");
  for (const b of rows) {
    const tokCell = h("td", {},
      h("div", {}, h("strong", { text: b.symbol || b.name || "?" }), ageInline({ chain: "solana", address: b.mint }), b.overnight ? h("span", { class: "pill snap", style: { marginLeft: "6px" }, text: "Overnight" }) : null),
      h("div", { class: "sub", text: b.name || "" }),
      h("button", { type: "button", class: "mono sub", title: "Copy mint", style: { background: "none", border: "0", padding: "0", color: "inherit", cursor: "pointer" }, onclick: () => copyText(b.mint), text: shortCa(b.mint) }));
    tb.append(h("tr", {},
      h("td", { class: "sub", text: b.timeET || "—" }),
      tokCell,
      h("td", { class: "num" }, h("strong", { text: formatUsd(b.usd) })),
      h("td", {}, h("a", { class: "mono", href: "https://gmgn.ai/sol/address/" + b.wallet, target: "_blank", rel: "noreferrer", text: b.walletShort || shortCa(b.wallet) }),
        h("div", { class: "sub", text: (b.tags || []).join(", ") })),
      h("td", { class: "num", text: formatUsd(b.mcAtBuy, "size") }),
      h("td", { class: "num", text: formatUsd(b.mcNow, "size") }),
      h("td", {},
        h("a", { class: "btn sm", href: "https://gmgn.ai/sol/token/" + b.mint, target: "_blank", rel: "noreferrer" }, "GMGN"),
        " ",
        h("a", { class: "btn sm", href: "https://dexscreener.com/solana/" + b.mint, target: "_blank", rel: "noreferrer" }, "DexScreener"))
    ));
  }
  table.append(tb);
  panel.append(h("div", { class: "panel-body", style: { overflowX: "auto" } }, table));
  wrap.append(panel);
  return wrap;
}
async function loadChainVolume() {
  try {
    const data = await fetchJson(CHAIN_VOL_JSON, { cacheBust: true });
    if (!data || !Array.isArray(data.days) || !Array.isArray(data.chains) || !data.volume) {
      throw new Error("Invalid chain-volume.json");
    }
    state.chainVol = data;
    state.chainVolErr = null;
    if (state.nav === "chains") renderWorkspace();
    else renderStatus();
  } catch (e) {
    state.chainVolErr = e.message || String(e);
    if (state.nav === "chains") renderWorkspace();
    else renderStatus();
  }
}
async function loadHlSmart() {
  try {
    const data = await fetchJson(HL_SMART_JSON, { cacheBust: true });
    if (!data || !Array.isArray(data.tickers)) throw new Error("Invalid hl-smart.json");
    state.hlSmart = data;
    state.hlSmartAt = new Date();
    state.hlSmartErr = null;
    if (state.nav === "hl-smart") renderWorkspace();
    else renderStatus();
  } catch (e) {
    state.hlSmartErr = e.message || String(e);
    if (state.nav === "hl-smart") renderWorkspace();
    else renderStatus();
  }
}
function selectHlTicker(ticker) {
  state.hlTicker = ticker;
  saveJson(LS_HL_TICKER, ticker);
  syncHlHash("hl-smart");
  if (state.nav === "hl-smart") renderWorkspace();
}
function setHlTf(tf) {
  state.hlTf = tf === "1h" ? "1h" : "1d";
  if (state.nav === "hl-smart") renderWorkspace();
}
function dirClass(dir) {
  if (dir === "LONG") return "chip up";
  if (dir === "SHORT") return "chip down";
  return "chip";
}
function mapHlCandles(rows) {
  return (rows || []).map((r) => ({
    time: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] || 0,
  })).filter((c) => c.time != null && Number.isFinite(c.open) && Number.isFinite(c.close));
}
function ensureHlChart(el, row) {
  if (!el || !window.LightweightCharts) return false;
  if (hlChart && hlChartHost === el && el.isConnected) {
    try { hlChart.resize(el.clientWidth, Math.max(el.clientHeight, 200)); } catch { /* */ }
    return true;
  }
  destroyHlChart();
  if (el.clientWidth < 20) return false;
  const L = window.LightweightCharts;
  hlChartHost = el;
  const entries = [row?.longEntry, row?.shortEntry, row?.mark].filter((n) => Number.isFinite(n));
  hlChart = L.createChart(el, {
    width: el.clientWidth, height: Math.max(el.clientHeight, 280),
    layout: { background: { color: "#0e1218" }, textColor: "#8b97a8", fontFamily: "IBM Plex Mono, monospace" },
    grid: { vertLines: { color: "#1a222d" }, horzLines: { color: "#1a222d" } },
    rightPriceScale: { borderColor: "#232c38" },
    timeScale: { borderColor: "#232c38", timeVisible: state.hlTf === "1h", secondsVisible: false },
    crosshair: { mode: 0 },
  });
  hlCandleSeries = hlChart.addCandlestickSeries({
    upColor: CANDLE_UP, downColor: CANDLE_DOWN,
    borderUpColor: CANDLE_UP, borderDownColor: CANDLE_DOWN,
    wickUpColor: CANDLE_UP, wickDownColor: CANDLE_DOWN,
    autoscaleInfoProvider: (original) => {
      const res = original();
      if (!res || !res.priceRange || !entries.length) return res;
      let min = res.priceRange.minValue;
      let max = res.priceRange.maxValue;
      for (const p of entries) { min = Math.min(min, p); max = Math.max(max, p); }
      const pad = (max - min) * 0.06 || 1;
      return Object.assign({}, res, { priceRange: { minValue: min - pad, maxValue: max + pad } });
    },
  });
  hlVolSeries = hlChart.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "hl-vol" });
  hlChart.priceScale("hl-vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
  if (!el._hlRo) {
    el._hlRo = new ResizeObserver(() => {
      if (hlChart && el.isConnected) hlChart.resize(el.clientWidth, Math.max(el.clientHeight, 200));
    });
    el._hlRo.observe(el);
  }
  return true;
}
function paintHlChart() {
  const el = document.getElementById("hl-chart-el");
  const empty = document.getElementById("hl-chart-empty");
  if (!el) return;
  const row = hlRow(hlActiveTicker());
  const pack = row?.candles || {};
  const bars = mapHlCandles(pack[state.hlTf] && pack[state.hlTf].length ? pack[state.hlTf] : pack["1d"]);
  if (!bars.length) {
    if (empty) {
      empty.hidden = false;
      empty.textContent = state.hlSmartErr || (state.hlSmart ? "No candles for this ticker." : "Loading Hyperliquid snapshot…");
    }
    return;
  }
  if (empty) empty.hidden = true;
  if (!ensureHlChart(el, row)) {
    if (empty) { empty.hidden = false; empty.textContent = "Chart library did not load."; }
    return;
  }
  hlCandleSeries.setData(bars.map((c) => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close })));
  if (hlVolSeries) {
    hlVolSeries.setData(bars.map((c) => ({
      time: c.time, value: c.volume || 0,
      color: c.close >= c.open ? "rgba(38,198,218,0.35)" : "rgba(232,238,245,0.28)",
    })));
  }
  try { hlCandleSeries.setPriceLines([]); } catch { /* older builds */ }
  const line = (price, color, title) => {
    if (!Number.isFinite(price) || !hlCandleSeries.createPriceLine) return;
    hlCandleSeries.createPriceLine({
      price, color, lineWidth: 2, lineStyle: 0, axisLabelVisible: true, title,
    });
  };
  if (row?.longEntry) line(row.longEntry, CANDLE_UP, "Long " + formatPx(row.longEntry) + (row.longStale ? " stale" : ""));
  if (row?.shortEntry) line(row.shortEntry, CANDLE_DOWN, "Short " + formatPx(row.shortEntry) + (row.shortStale ? " stale" : ""));
  hlChart.timeScale().fitContent();
}
function hlEntryBit(label, usd, n, entry, stale, pct) {
  const hold = h("div", { class: "hl-leg" });
  hold.append(h("div", { class: "hl-leg-label", text: label }));
  if (!n) {
    hold.append(h("div", { class: "sub", text: "No wallets" }));
    return hold;
  }
  const wallets = n === 1 ? "1 wallet" : n + " wallets";
  const line = formatUsd(usd, "size") + " / " + wallets + " @ " + formatPx(entry);
  hold.append(h("div", { class: "mono", text: line }));
  const meta = h("div", { class: "hl-leg-meta" });
  if (pct != null) meta.append(h("span", { class: "mono " + pctClass(pct), text: formatPct(pct) + " from entry" }));
  if (stale) meta.append(h("span", { class: "chip stale", text: "stale" }));
  hold.append(meta);
  return hold;
}
function renderHlSmart() {
  const wrap = h("div", { class: "stack hl-page" });
  wrap.append(h("h1", { class: "page-head", text: "Hyperliquid Smart Money (stock perps)" }));
  const asOf = state.hlSmart?.asOfET || "—";
  wrap.append(h("p", { class: "page-lead" },
    "Size-weighted average long and short entries from the most profitable public Hyperliquid wallets holding ",
    h("span", { class: "mono", text: "xyz" }),
    " stock perps. ",
    h("strong", { text: "Public-wallet snapshot, not a trade signal." })
  ));
  wrap.append(h("div", { class: "callout info" },
    "As of ", h("strong", { text: asOf }),
    ". Universe: top 400 wallets with all-time perp PnL of $200k+, account value of $2k+, and volume under $10B. Entries 15% or more from the mark are tagged stale. Data is from Hyperliquid’s public API, not a third-party site."
  ));
  if (state.hlSmartErr && !hlTickers().length) {
    wrap.append(h("div", { class: "empty", text: "Could not load the snapshot: " + state.hlSmartErr }));
    return wrap;
  }
  if (!hlTickers().length) {
    wrap.append(h("div", { class: "empty", text: "Loading Hyperliquid snapshot…" }));
    return wrap;
  }

  const ticker = hlActiveTicker();
  const row = hlRow(ticker);
  const pills = h("div", { class: "hl-ticks" });
  for (const t of hlTickers()) {
    pills.append(h("button", {
      type: "button",
      class: "hl-tick" + (t.ticker === ticker ? " active" : "") + (t.direction === "LONG" ? " long" : t.direction === "SHORT" ? " short" : ""),
      onclick: () => selectHlTicker(t.ticker),
    },
      h("span", { class: "sym", text: t.ticker }),
      h("span", { class: "dir", text: t.direction === "FLAT" ? "FLAT" : (t.direction === "LONG" ? "Long" : "Short") }),
      h("span", { class: "net mono", text: formatSignedUsd(t.netUsd) })
    ));
  }
  wrap.append(pills);

  if (row) {
    const summary = h("div", { class: "panel hl-summary" });
    const netLabel = row.direction === "FLAT" ? "Net flat" : (row.direction === "LONG" ? "Net long" : "Net short");
    summary.append(h("div", { class: "panel-head" },
      h("h2", {}, row.ticker + "  ", h("span", { class: dirClass(row.direction), text: row.direction })),
      h("span", { class: "pill snap", text: "SNAPSHOT as of " + asOf }),
      h("span", { class: "hl-tfs" },
        h("button", { type: "button", class: "btn sm" + (state.hlTf === "1d" ? " primary" : ""), onclick: () => setHlTf("1d") }, "1D"),
        h("button", { type: "button", class: "btn sm" + (state.hlTf === "1h" ? " primary" : ""), onclick: () => setHlTf("1h") }, "1H")
      )
    ));
    const stats = h("div", { class: "hl-stats" });
    stats.append(h("div", { class: "hl-stat" },
      h("div", { class: "sub", text: netLabel }),
      h("div", { class: "hl-stat-val mono " + (row.netUsd > 0 ? "up" : row.netUsd < 0 ? "down" : ""), text: formatSignedUsd(row.netUsd) })
    ));
    stats.append(h("div", { class: "hl-stat" },
      h("div", { class: "sub", text: "Mark" }),
      h("div", { class: "hl-stat-val mono", text: formatPx(row.mark) })
    ));
    stats.append(hlEntryBit("Long", row.longUsd, row.longN, row.longEntry, row.longStale, row.longPctFromEntry));
    stats.append(hlEntryBit("Short", row.shortUsd, row.shortN, row.shortEntry, row.shortStale, row.shortPctFromEntry));
    summary.append(stats);
    const chartBox = h("div", { class: "hl-chart-wrap" });
    chartBox.append(h("div", { id: "hl-chart-el", class: "hl-chart" }));
    chartBox.append(h("div", { id: "hl-chart-empty", class: "chart-empty" }));
    chartBox.append(h("div", { class: "chart-legend" },
      h("span", {}, h("i", { class: "swatch candle-up" }), " Up / long entry"),
      h("span", {}, h("i", { class: "swatch candle-down" }), " Down / short entry")
    ));
    summary.append(chartBox);
    wrap.append(summary);

    const wallets = row.wallets || [];
    const wpanel = h("div", { class: "panel" });
    wpanel.append(h("div", { class: "panel-head" },
      h("h2", { text: "Top wallets on " + row.ticker }),
      h("span", { class: "sub", text: "Largest notional among the scanned set" })
    ));
    if (!wallets.length) wpanel.append(h("div", { class: "empty", text: "No wallets currently hold this name." }));
    else {
      const table = h("table", { class: "data" });
      table.append(h("thead", {}, h("tr", {},
        h("th", { text: "Wallet" }), h("th", { text: "Side" }),
        h("th", { class: "num", text: "Size" }), h("th", { class: "num", text: "Entry" }),
        h("th", { class: "num", text: "uPnL" })
      )));
      const tb = h("tbody");
      for (const w of wallets) {
        const href = "https://app.hyperliquid.xyz/explorer/address/" + w.address;
        tb.append(h("tr", {},
          h("td", {}, h("a", { class: "mono", href, target: "_blank", rel: "noreferrer", text: shortEth(w.address) })),
          h("td", {}, h("span", { class: dirClass(w.side), text: w.side || "—" })),
          h("td", { class: "num", text: formatUsd(w.notional, "size") }),
          h("td", { class: "num", text: formatPx(w.entry) }),
          h("td", { class: "num " + pctClass(w.upnl), text: formatSignedUsd(w.upnl) })
        ));
      }
      table.append(tb);
      wpanel.append(table);
    }
    wrap.append(wpanel);
  }

  const all = h("div", { class: "panel" });
  all.append(h("div", { class: "panel-head" }, h("h2", { text: "Watchlist" }), h("span", { class: "sub", text: "Click a row to load its chart" })));
  const table = h("table", { class: "data" });
  table.append(h("thead", {}, h("tr", {},
    h("th", { text: "Ticker" }), h("th", { text: "Dir" }),
    h("th", { class: "num", text: "Net" }),
    h("th", { class: "num", text: "Long" }), h("th", { class: "num", text: "Short" }),
    h("th", { class: "num", text: "Mark" }),
    h("th", { class: "num", text: "% vs long" }), h("th", { class: "num", text: "% vs short" })
  )));
  const tb = h("tbody");
  for (const tkr of hlTickers()) {
    const longBit = tkr.longN ? formatUsd(tkr.longUsd, "size") + " / " + tkr.longN + " @ " + formatPx(tkr.longEntry) + (tkr.longStale ? " stale" : "") : "—";
    const shortBit = tkr.shortN ? formatUsd(tkr.shortUsd, "size") + " / " + tkr.shortN + " @ " + formatPx(tkr.shortEntry) + (tkr.shortStale ? " stale" : "") : "—";
    const tr = h("tr", {
      class: tkr.ticker === ticker ? "hl-row-active" : "",
      style: { cursor: "pointer" },
      onclick: () => selectHlTicker(tkr.ticker),
    });
    tr.append(
      h("td", {}, h("strong", { text: tkr.ticker })),
      h("td", {}, h("span", { class: dirClass(tkr.direction), text: tkr.direction })),
      h("td", { class: "num " + pctClass(tkr.netUsd), text: formatSignedUsd(tkr.netUsd) }),
      h("td", { class: "num" + (tkr.longStale ? " stale-cell" : ""), text: longBit }),
      h("td", { class: "num" + (tkr.shortStale ? " stale-cell" : ""), text: shortBit }),
      h("td", { class: "num", text: formatPx(tkr.mark) }),
      h("td", { class: "num " + pctClass(tkr.longPctFromEntry), text: tkr.longN ? formatPct(tkr.longPctFromEntry) : "—" }),
      h("td", { class: "num " + pctClass(tkr.shortPctFromEntry), text: tkr.shortN ? formatPct(tkr.shortPctFromEntry) : "—" })
    );
    tb.append(tr);
  }
  table.append(tb);
  all.append(h("div", { class: "panel-body", style: { overflowX: "auto" } }, table));
  wrap.append(all);
  return wrap;
}



/* ---------- Chain Volume (DefiLlama daily DEX volume) ---------- */
const CHAIN_COLORS = ["#26c6da", "#4da3ff", "#e8eef5", "#f5a623", "#a78bfa", "#22c55e", "#f43f5e", "#fb923c", "#2dd4bf", "#f472b6", "#94a3b8", "#facc15"];
const CHAIN_OTHER_COLOR = "#3b4658";

function cvMoney(v) {
  if (v == null || !isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return "$" + (v / 1e6).toFixed(1) + "M";
  if (a >= 1e3) return "$" + Math.round(v / 1e3) + "K";
  return "$" + Math.round(v);
}
function cvDayLabel(day, short) {
  const d = new Date(day + "T12:00:00Z");
  const opts = short
    ? { month: "short", day: "numeric", timeZone: "UTC" }
    : { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" };
  return d.toLocaleDateString("en-US", opts);
}
function cvChg(cur, prev) {
  if (cur == null || prev == null || prev <= 0) return null;
  return (cur / prev - 1) * 100;
}
function cvChgEl(chg) {
  if (chg == null) return h("span", { class: "mute", text: "—" });
  const cls = chg > 0.05 ? "up" : (chg < -0.05 ? "down" : "mute");
  return h("span", { class: cls, text: (chg > 0 ? "+" : "") + chg.toFixed(1) + "%" });
}
function cvRows(data, i) {
  const rows = data.chains.map((c, idx) => {
    const vals = data.volume[c.id] || [];
    const v = vals[i] ?? null;
    const prev = i > 0 ? (vals[i - 1] ?? null) : null;
    return { id: c.id, name: c.name, note: c.note, hasData: c.hasData, color: CHAIN_COLORS[idx % CHAIN_COLORS.length], v, prev, chg: cvChg(v, prev) };
  });
  rows.sort((a, b) => (b.v || 0) - (a.v || 0));
  return rows;
}
function cvChartSvg(data, startIdx, endIdx, selIdx) {
  const W = 900, H = 240, padL = 48, padR = 8, padT = 10, padB = 22;
  const n = endIdx - startIdx + 1;
  const keys = data.chains.map((c) => c.id);
  const totals = [];
  for (let i = startIdx; i <= endIdx; i++) totals.push(data.total[i] || 0);
  const max = Math.max(...totals, 1);
  const bw = (W - padL - padR) / n;
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  let bars = "";
  for (let k = 0; k < n; k++) {
    const i = startIdx + k;
    const x = padL + k * bw;
    let acc = 0;
    let segs = "";
    keys.forEach((id, ci) => {
      const v = data.volume[id][i];
      if (!v) return;
      const y1 = y(acc + v), y0 = y(acc);
      segs += `<rect x="${(x + bw * 0.12).toFixed(1)}" y="${y1.toFixed(1)}" width="${(bw * 0.76).toFixed(1)}" height="${Math.max(y0 - y1, 0.3).toFixed(1)}" fill="${CHAIN_COLORS[ci % CHAIN_COLORS.length]}"/>`;
      acc += v;
    });
    const oth = data.other[i] || 0;
    if (oth > 0) {
      const y1 = y(acc + oth), y0 = y(acc);
      segs += `<rect x="${(x + bw * 0.12).toFixed(1)}" y="${y1.toFixed(1)}" width="${(bw * 0.76).toFixed(1)}" height="${Math.max(y0 - y1, 0.3).toFixed(1)}" fill="${CHAIN_OTHER_COLOR}"/>`;
    }
    const sel = i === selIdx;
    const partial = data.days[i] === data.partialDay;
    bars += `<g class="cv-bar" data-cv-day="${data.days[i]}" style="cursor:pointer" opacity="${partial ? 0.55 : 1}">
      <title>${cvDayLabel(data.days[i])}: ${cvMoney(data.total[i])}${partial ? " (partial day)" : ""}</title>
      <rect x="${x.toFixed(1)}" y="${padT}" width="${bw.toFixed(1)}" height="${H - padT - padB}" fill="${sel ? "rgba(77,163,255,0.16)" : "transparent"}"/>
      ${segs}
      ${sel ? `<rect x="${x.toFixed(1)}" y="${padT}" width="${bw.toFixed(1)}" height="${H - padT - padB}" fill="none" stroke="#4da3ff" stroke-width="1.2"/>` : ""}
    </g>`;
  }
  let grid = "";
  for (let t = 0; t <= 4; t++) {
    const v = (max * t) / 4;
    grid += `<line x1="${padL}" x2="${W - padR}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="#232c38" stroke-width="1"/>
      <text x="${padL - 6}" y="${(y(v) + 3).toFixed(1)}" text-anchor="end" fill="#6b7685" font-size="10" font-family="IBM Plex Mono, monospace">${cvMoney(v)}</text>`;
  }
  let xl = "";
  const step = Math.max(1, Math.round(n / 6));
  for (let k = 0; k < n; k += step) {
    xl += `<text x="${(padL + k * bw + bw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="#6b7685" font-size="10" font-family="IBM Plex Mono, monospace">${cvDayLabel(data.days[startIdx + k], true)}</text>`;
  }
  return `<svg class="chart-svg cv-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Stacked daily DEX volume by chain">${grid}${bars}${xl}</svg>`;
}
function pickChainDay(day) {
  state.chainDay = day;
  if (state.nav === "chains") renderWorkspace();
}
function renderChainVolume() {
  const wrap = h("div", { class: "stack cv-page", style: { maxWidth: "1280px" } });
  wrap.append(h("h1", { class: "page-head", text: "Chain Volume" }));
  wrap.append(h("p", { class: "page-lead", text: "Daily DEX trading volume by chain (BNB Chain, Solana, Robinhood Chain, Elysium and the other big ones), ranked for any day you pick, with each chain's share of all DEX volume and the change from the day before. Data is DefiLlama's free public DEX-volume feed in USD, per UTC day, refreshed hourly (the feed itself only updates daily). It counts spot DEX swaps only, so perps are not included. This is a snapshot, not a live feed." }));

  const data = state.chainVol;
  const err = state.chainVolErr;
  if (!data) {
    wrap.append(h("div", { class: "empty", text: err ? ("Could not load the Chain Volume snapshot. " + err) : "Loading chain volume…" }));
    return wrap;
  }

  const days = data.days;
  const day = state.chainDay && days.includes(state.chainDay) ? state.chainDay : data.latestCompleteDay;
  const i = days.indexOf(day);
  const rows = cvRows(data, i);
  const tot = data.total[i];
  const ptot = i > 0 ? data.total[i - 1] : null;
  const topV = Math.max(...rows.map((r) => r.v || 0), 1);
  const isPartial = day === data.partialDay;

  const panel = h("div", { class: "panel" });
  panel.append(h("div", { class: "panel-head" },
    h("h2", { text: cvDayLabel(day) + (isPartial ? " · partial day so far" : "") }),
    h("span", { class: "pill snap", text: "Snapshot" }),
    h("span", { class: "panel-updated", text: "SNAPSHOT as of " + (data.asOfET || "—") + " · DefiLlama · UTC days" })
  ));

  const controls = h("div", { class: "filters cv-controls" });
  controls.append(h("button", {
    type: "button", class: "btn sm", "data-cv-step": "-1",
    disabled: i <= 0 ? true : null,
    "aria-label": "Previous day",
    onclick: () => { if (i > 0) pickChainDay(days[i - 1]); },
  }, "‹ Prev"));
  const dateWrap = h("div", { class: "filter" },
    h("label", { for: "cv-date", text: "Day" })
  );
  const dateEl = h("input", { type: "date", id: "cv-date", value: day, min: days[0], max: days[days.length - 1] });
  dateEl.addEventListener("change", () => {
    if (days.includes(dateEl.value)) pickChainDay(dateEl.value);
    else toast("No data for that day. Range is " + days[0] + " to " + days[days.length - 1] + ".");
  });
  dateWrap.append(dateEl);
  controls.append(dateWrap);
  controls.append(h("button", {
    type: "button", class: "btn sm",
    disabled: i >= days.length - 1 ? true : null,
    "aria-label": "Next day",
    onclick: () => { if (i < days.length - 1) pickChainDay(days[i + 1]); },
  }, "Next ›"));
  controls.append(h("button", {
    type: "button", class: "btn sm primary",
    onclick: () => pickChainDay(null),
  }, "Latest complete day"));
  controls.append(h("span", { class: "panel-updated cv-total", text: cvMoney(tot) + " across all chains" }));
  panel.append(controls);
  panel.append(h("div", { class: "panel-note", text: "Ranked by DEX volume for the selected day. Share is the chain's slice of all DEX volume on DefiLlama that day; d/d is versus the previous day. Green is up, red is down." + (isPartial ? " Today's UTC day is still in progress, so its numbers are partial and will look low against full days." : "") }));

  const table = h("table", { class: "data static-rows cv-table" });
  table.append(h("thead", {}, h("tr", {},
    h("th", { class: "num", text: "#" }),
    h("th", { text: "Chain" }),
    h("th", { class: "num", text: "DEX volume" }),
    h("th", { class: "num", text: "% share" }),
    h("th", { class: "num", text: "d/d" })
  )));
  const tb = h("tbody");
  function nameCell(name, color, sub) {
    const td = h("td", {},
      h("span", { class: "cv-dot", style: { background: color } }),
      h("strong", { text: name })
    );
    if (sub) td.append(h("div", { class: "sub mute", text: sub }));
    return td;
  }
  rows.forEach((r, n) => {
    if (!r.hasData) {
      tb.append(h("tr", {},
        h("td", { class: "num mute", text: "—" }),
        nameCell(r.name, r.color, "No data on DefiLlama"),
        h("td", { class: "num mute", text: "no data" }),
        h("td", { class: "num mute", text: "—" }),
        h("td", { class: "num mute", text: "—" })
      ));
      return;
    }
    if (r.v == null) {
      tb.append(h("tr", {},
        h("td", { class: "num mute", text: "—" }),
        nameCell(r.name, r.color, "No volume reported this day"),
        h("td", { class: "num mute", text: "—" }),
        h("td", { class: "num mute", text: "—" }),
        h("td", { class: "num mute", text: "—" })
      ));
      return;
    }
    const share = tot ? (r.v / tot) * 100 : null;
    const volTd = h("td", { class: "num" },
      h("div", { text: cvMoney(r.v) }),
      h("div", { class: "cv-bar-track" }, h("div", { class: "cv-bar-fill", style: { width: ((r.v / topV) * 100).toFixed(1) + "%", background: r.color } }))
    );
    tb.append(h("tr", { class: n === 0 ? "cv-lead" : "" },
      h("td", { class: "num mute", text: String(n + 1) }),
      nameCell(r.name, r.color),
      volTd,
      h("td", { class: "num", text: share == null ? "—" : share.toFixed(1) + "%" }),
      h("td", { class: "num" }, cvChgEl(r.chg))
    ));
  });
  const oth = data.other[i];
  const othPrev = i > 0 ? data.other[i - 1] : null;
  tb.append(h("tr", {},
    h("td", { class: "num mute", text: "·" }),
    nameCell("All other chains", CHAIN_OTHER_COLOR),
    h("td", { class: "num", text: cvMoney(oth) }),
    h("td", { class: "num", text: tot ? ((oth / tot) * 100).toFixed(1) + "%" : "—" }),
    h("td", { class: "num" }, cvChgEl(cvChg(oth, othPrev)))
  ));
  tb.append(h("tr", {},
    h("td"),
    h("td", {}, h("strong", { text: "All chains" })),
    h("td", { class: "num" }, h("strong", { text: cvMoney(tot) })),
    h("td", { class: "num", text: "100%" }),
    h("td", { class: "num" }, cvChgEl(cvChg(tot, ptot)))
  ));
  table.append(tb);
  panel.append(h("div", { class: "panel-body" }, h("div", { class: "cv-table-wrap" }, table)));
  wrap.append(panel);

  const range = Math.min(state.chainRange, days.length);
  const startIdx = days.length - range;
  const chartPanel = h("div", { class: "panel" });
  const rangeBtns = h("span", { class: "cv-range" });
  for (const r of [30, 60, 90].filter((r) => r <= days.length)) {
    rangeBtns.append(h("button", {
      type: "button",
      class: "btn sm" + (state.chainRange === r ? " primary" : ""),
      onclick: () => { state.chainRange = r; if (state.nav === "chains") renderWorkspace(); },
    }, r + "d"));
  }
  chartPanel.append(h("div", { class: "panel-head" },
    h("h2", { text: "Daily volume by chain" }),
    h("span", { class: "panel-updated", text: "click a bar to pick that day" }),
    rangeBtns
  ));
  const chartBox = h("div", { class: "chart-wrap cv-chart" });
  chartBox.innerHTML = cvChartSvg(data, startIdx, days.length - 1, i);
  chartBox.querySelectorAll("[data-cv-day]").forEach((el) => {
    el.addEventListener("click", () => pickChainDay(el.getAttribute("data-cv-day")));
  });
  chartPanel.append(chartBox);
  const legend = h("div", { class: "chart-legend" });
  data.chains.forEach((c, ci) => {
    legend.append(h("span", {}, h("i", { class: "cv-dot", style: { background: CHAIN_COLORS[ci % CHAIN_COLORS.length] } }), " " + c.name));
  });
  legend.append(h("span", {}, h("i", { class: "cv-dot", style: { background: CHAIN_OTHER_COLOR } }), " Other chains"));
  chartPanel.append(legend);
  wrap.append(chartPanel);

  const dayPanel = h("div", { class: "panel" });
  dayPanel.append(h("div", { class: "panel-head" },
    h("h2", { text: "Pick a day" }),
    h("span", { class: "panel-updated", text: "last " + range + " days · click a row" })
  ));
  const dayTable = h("table", { class: "data static-rows" });
  dayTable.append(h("thead", {}, h("tr", {},
    h("th", { text: "Day (UTC)" }),
    h("th", { class: "num", text: "All chains" }),
    h("th", { text: "#1 chain" }),
    h("th", { class: "num", text: "#1 volume" }),
    h("th", { class: "num", text: "#1 share" }),
    h("th", { class: "num", text: "Total d/d" })
  )));
  const dayTb = h("tbody");
  for (let k = days.length - 1; k >= startIdx; k--) {
    const rr = cvRows(data, k)[0];
    const d = days[k];
    const tr = h("tr", {
      class: d === day ? "hl-row-active" : "",
      style: { cursor: "pointer" },
      onclick: () => pickChainDay(d),
    });
    const dayTd = h("td", { text: cvDayLabel(d) });
    if (d === data.partialDay) dayTd.append(" ", h("span", { class: "chip partial", text: "partial" }));
    tr.append(
      dayTd,
      h("td", { class: "num", text: cvMoney(data.total[k]) }),
      h("td", { text: rr.name }),
      h("td", { class: "num", text: cvMoney(rr.v) }),
      h("td", { class: "num", text: data.total[k] ? ((rr.v / data.total[k]) * 100).toFixed(1) + "%" : "—" }),
      h("td", { class: "num" }, cvChgEl(cvChg(data.total[k], k > 0 ? data.total[k - 1] : null)))
    );
    dayTb.append(tr);
  }
  dayTable.append(dayTb);
  dayPanel.append(h("div", { class: "panel-body cv-days" }, h("div", { class: "cv-table-wrap" }, dayTable)));
  wrap.append(dayPanel);

  const notes = h("ul", { class: "cv-notes" });
  for (const c of data.chains.filter((c) => c.note)) {
    notes.append(h("li", {}, h("strong", { text: c.name + ":" }), " " + c.note));
  }
  if (data.perps && data.perps.note) {
    notes.append(h("li", {}, h("strong", { text: "Perps:" }), " " + data.perps.note));
  }
  wrap.append(h("div", { class: "panel" }, h("div", { class: "panel-body" }, notes)));
  if (data.disclaimer) wrap.append(h("p", { class: "page-lead", text: data.disclaimer }));
  return wrap;
}


/* ---------- Early Runner (5m/1h trending + safety gates) ---------- */
const EARLY_MAX_AGE_MS = 6 * 3600000;
const EARLY_YOUNG_MS = 30 * 60 * 1000;
const EARLY_ALERT_GAP_MS = 2 * 3600000;
const EARLY_MIN_MC = 40000;
const EARLY_MIN_LIQ = 8000;
const EARLY_MIN_VOL5 = 20000;
const EARLY_MIN_RATIO = 1.2;
const EARLY_MIN_BUYS = 100;
const EARLY_MIN_VEL = 50;
const early = {
  rows: [],
  at: null,
  err: null,
  fired: loadJson(LS_EARLY_FIRED, {}),
  rugQueue: [],
  rugBusy: false,
};
function onEarlyView() {
  return isMobile() ? state.mobileTab === "early" : state.nav === "early";
}
function inQuietHours(now) {
  const d = now || new Date();
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(d));
  const h = hour === 24 ? 0 : hour;
  return h >= 0 && h < 8;
}
function saveEarlyFired() {
  const cutoff = Date.now() - 48 * 3600000;
  for (const k of Object.keys(early.fired)) if (early.fired[k] < cutoff) delete early.fired[k];
  saveJson(LS_EARLY_FIRED, early.fired);
}
function applyDsEnrich(tok) {
  const hit = capFromCache(tok.network || "solana", tok.address);
  const raw = tok.address ? capCache.get(capCacheKey(tok.network || "solana", tok.address)) : null;
  if (!raw || !raw.checked) return tok;
  const out = Object.assign({}, tok);
  if ((num(out.mc) == null || !(out.mc > 0)) && raw.mc > 0) out.mc = raw.mc;
  if ((num(out.fdv) == null || !(out.fdv > 0)) && raw.fdv > 0) out.fdv = raw.fdv;
  if ((num(out.liquidity) == null || !(out.liquidity > 0)) && raw.liq > 0) out.liquidity = raw.liq;
  if (raw.volM5 != null && !(num(out.vol?.m5) > 0)) out.vol = Object.assign({}, out.vol, { m5: raw.volM5 });
  if (raw.chgM5 != null && out.chg?.m5 == null) out.chg = Object.assign({}, out.chg, { m5: raw.chgM5, h1: out.chg?.h1 ?? raw.chgH1 });
  if ((raw.buysM5 != null || raw.sellsM5 != null) && !(num(out.tx?.m5?.buys) > 0)) {
    out.tx = Object.assign({}, out.tx, { m5: Object.assign({}, out.tx?.m5, { buys: raw.buysM5 ?? out.tx?.m5?.buys, sells: raw.sellsM5 ?? out.tx?.m5?.sells }) });
  }
  if (!out.createdAt && raw.createdAt) out.createdAt = typeof raw.createdAt === "number" ? new Date(raw.createdAt).toISOString() : raw.createdAt;
  return out;
}
function earlyCandidatePool() {
  const byId = new Map();
  const add = (list, win) => {
    (list || []).forEach((t, i) => {
      if (!t || !t.address || (t.network || "solana") !== "solana") return;
      const id = "solana:" + t.address;
      const age = poolAgeMs(t);
      if (age != null && age > EARLY_MAX_AGE_MS) return;
      const cur = byId.get(id);
      const rank = (t.trendRank && t.trendRank[win]) || (win === "5m" ? i + 1 : null);
      if (!cur) {
        const row = Object.assign({}, t, { trendRank: Object.assign({}, t.trendRank) });
        if (win && rank) row.trendRank[win] = rank;
        byId.set(id, row);
      } else {
        if (win && rank && !cur.trendRank[win]) cur.trendRank[win] = rank;
        if ((num(t.liquidity) || 0) > (num(cur.liquidity) || 0)) {
          const ranks = Object.assign({}, cur.trendRank, t.trendRank);
          if (win && rank) ranks[win] = rank;
          byId.set(id, Object.assign({}, t, { trendRank: ranks }));
        }
      }
    });
  };
  add(trendingList("5m"), "5m");
  add(trendingList("1h"), "1h");
  add(state.newPools, null);
  return [...byId.values()].map(applyDsEnrich);
}
function earlyCheapPass(tok) {
  const reasons = [];
  const mc = tokenCap(tok);
  const liq = num(tok.liquidity) || 0;
  const vol5 = num(tok.vol?.m5) || 0;
  const age = poolAgeMs(tok);
  const inTrend = !!(tok.trendRank && (tok.trendRank["5m"] || tok.trendRank["1h"]));
  if (mc == null || mc < EARLY_MIN_MC) reasons.push("MC " + (mc == null ? "—" : formatUsd(mc, "size")) + " (need $40K)");
  if (liq < EARLY_MIN_LIQ) reasons.push("Liq " + formatUsd(liq, "size") + " (need $8K)");
  if (vol5 < EARLY_MIN_VOL5) reasons.push("5m vol " + formatUsd(vol5, "size") + " (need $20K)");
  if (age == null) reasons.push("age unknown");
  else if (age > EARLY_YOUNG_MS && !inTrend) reasons.push("older than 30m and not trending");
  else if (age > EARLY_MAX_AGE_MS) reasons.push("older than 6h");
  return { ok: reasons.length === 0, reasons, mc, liq, vol5, age, inTrend };
}
function earlySig04(tok, cheap) {
  const w = tok.tx?.m5 || {};
  const buys = num(w.buys);
  const sells = num(w.sells);
  const uniq = num(w.buyers);
  const r = ratio(buys, sells);
  const buyCount = uniq != null && uniq > 0 ? uniq : buys;
  const reasons = [];
  if (!cheap.ok) return { ok: false, reasons: cheap.reasons, ratio: r, buys, uniq };
  if (r == null || r < EARLY_MIN_RATIO) reasons.push("5m buy/sell " + (r == null ? "—" : formatRatio(buys, sells)) + " (need 1.2×)");
  if (buyCount == null || buyCount < EARLY_MIN_BUYS) reasons.push((uniq != null ? "unique buyers " : "5m buys ") + (buyCount == null ? "—" : String(buyCount)) + " (need 100)");
  return { ok: reasons.length === 0, reasons, ratio: r, buys, uniq, buyCount };
}
function earlyVel(tok) {
  const v = num(tok.chg?.m5);
  return v;
}
function earlySmartCount(tok) {
  const addr = tok.address;
  const wallets = new Set();
  const add = (wallet, side) => {
    if (!wallet || side === "sell") return;
    const e = trackedEntryFor(wallet);
    if (e) wallets.add(e._full || wallet);
  };
  if (typeof whale !== "undefined") {
    for (const r of whale.trades.values()) {
      if (r.address === addr && r.network === (tok.network || "solana")) add(r.wallet, r.side);
    }
  }
  if (typeof tracked !== "undefined") {
    for (const r of tracked.hits.values()) {
      if (r.mint === addr || r.address === addr) add(r.wallet, r.side);
    }
  }
  return wallets.size;
}
function earlyGate01(tok, metrics) {
  if (!metrics) return { ok: null, reason: "RugCheck pending", lpPct: null };
  if (metrics.mintRevoked === false) return { ok: false, reason: "mint authority still active", lpPct: metrics.lpPct };
  if (metrics.freezeRevoked === false) return { ok: false, reason: "freeze authority still active", lpPct: metrics.lpPct };
  if (metrics.mintRevoked == null || metrics.freezeRevoked == null) return { ok: null, reason: "mint/freeze unknown", lpPct: metrics.lpPct };
  const pumpOk = !!(metrics.pumpLaunch || metrics.hasPumpMarket || isPumpToken(tok));
  const lpPct = metrics.lpPct;
  if (lpPct != null && lpPct >= 60) return { ok: true, reason: null, lpPct, pumpOk };
  if (pumpOk) return { ok: true, reason: null, lpPct, pumpOk: true };
  if (lpPct == null) return { ok: false, reason: "LP lock unknown (need 60%)", lpPct };
  return { ok: false, reason: "LP locked " + trimNum(lpPct) + "% (need 60%)", lpPct };
}
function earlyGate02(tok, metrics) {
  if (!metrics) return { ok: null, reason: "RugCheck pending", approx: false };
  if (metrics.bundle) return { ok: false, reason: "bundle / insider-network flag", approx: false };
  const sniper = metrics.sniperPct;
  const approx = !!metrics.sniperApprox;
  const label = approx ? "insiders ~" : "snipers ";
  if (sniper != null && sniper >= 20) return { ok: false, reason: label + trimNum(sniper) + "% (need under 20%)", approx };
  if (metrics.top10Pct != null && metrics.top10Pct >= 30) return { ok: false, reason: "top 10 " + trimNum(metrics.top10Pct) + "% (need under 30%)", approx };
  if (metrics.top1Pct != null && metrics.top1Pct >= 10) return { ok: false, reason: "largest holder " + trimNum(metrics.top1Pct) + "% (need under 10%)", approx };
  if (metrics.top10Pct == null && metrics.top1Pct == null) return { ok: null, reason: "holder split unknown", approx };
  return { ok: true, reason: null, approx };
}
function earlyScore(row) {
  let s = 0;
  if (row.gate01?.ok) s += 20;
  if (row.gate02?.ok) s += 20;
  if (row.sig04?.ok) s += 25;
  if (row.smartCount >= 3) s += 15;
  else if (row.smartCount >= 1) s += 8;
  if (row.rank5m && row.rank5m <= 10) s += 12 - row.rank5m;
  if (row.vel5m != null && row.vel5m >= EARLY_MIN_VEL) s += 10;
  if (row.alertable) s += 30;
  return s;
}
function evaluateEarly(tok) {
  const cheap = earlyCheapPass(tok);
  const sig04 = earlySig04(tok, cheap);
  const vel5m = earlyVel(tok);
  const rank5m = tok.trendRank && tok.trendRank["5m"];
  const smartCount = earlySmartCount(tok);
  const risk = riskCache[riskKey(tok)];
  const metrics = risk && !risk.loading ? risk.data?.metrics : null;
  const pendingRug = cheap.ok && (!risk || risk.loading || !metrics);
  const gate01 = earlyGate01(tok, metrics);
  const gate02 = earlyGate02(tok, metrics);
  const extras = [];
  if (smartCount >= 1) extras.push("smart");
  if (rank5m && rank5m <= 10) extras.push("rank");
  if (vel5m != null && vel5m >= EARLY_MIN_VEL) extras.push("vel");
  const gatesOk = gate01.ok === true && gate02.ok === true;
  const alertable = gatesOk && sig04.ok && extras.length >= 1;
  const filteredReasons = [];
  if (gate01.ok === false) filteredReasons.push("01 " + gate01.reason);
  if (gate02.ok === false) filteredReasons.push("02 " + gate02.reason);
  if (!sig04.ok) filteredReasons.push(...sig04.reasons);
  if (sig04.ok && extras.length === 0) filteredReasons.push("no extra signal (smart wallet, 5m top 10, or +50% 5m)");
  return {
    tok, cheap, sig04, vel5m, rank5m, smartCount, extras,
    gate01, gate02, pendingRug, gatesOk, alertable,
    filteredReasons, score: 0,
    mc: cheap.mc, liq: cheap.liq, vol5: cheap.vol5, age: cheap.age,
  };
}
function maybeQueueRug(tok, cheap) {
  if (!cheap.ok || !tok.address) return;
  const key = riskKey(tok);
  const c = riskCache[key];
  if (c && (c.loading || Date.now() - c.at < RISK_TTL)) return;
  if (early.rugQueue.some((t) => riskKey(t) === key)) return;
  early.rugQueue.push(tok);
  flushEarlyRug();
}
async function flushEarlyRug() {
  if (early.rugBusy) return;
  const tok = early.rugQueue.shift();
  if (!tok) return;
  early.rugBusy = true;
  try { await loadRisk(tok); }
  finally { early.rugBusy = false; }
  rebuildEarly({ skipFetch: true });
  if (early.rugQueue.length) setTimeout(flushEarlyRug, 400);
}
function rebuildEarly(opts) {
  const raw = earlyCandidatePool();
  if (!opts || !opts.skipFetch) requestCaps(raw);
  const rows = raw.map((t) => {
    const row = evaluateEarly(t);
    row.score = earlyScore(row);
    maybeQueueRug(t, row.cheap);
    return row;
  });
  rows.sort((a, b) => (b.alertable - a.alertable) || (b.score - a.score) || ((b.vol5 || 0) - (a.vol5 || 0)));
  early.rows = rows;
  early.at = new Date();
  maybeAlertEarly(rows);
  if (onEarlyView()) {
    const body = document.getElementById("early-body");
    if (body) {
      const st = body.scrollTop;
      clear(body);
      body.append(earlyBody());
      body.scrollTop = st;
      const up = document.getElementById("early-updated");
      if (up) up.textContent = stamp("LIVE", early.at, early.err);
    } else renderWorkspace();
  }
}
function maybeAlertEarly(rows) {
  if (inQuietHours()) return;
  for (const row of rows) {
    if (!row.alertable) continue;
    const id = (row.tok.network || "solana") + ":" + row.tok.address;
    const last = early.fired[id] || 0;
    if (Date.now() - last < EARLY_ALERT_GAP_MS) continue;
    early.fired[id] = Date.now();
    saveEarlyFired();
    const bits = [row.tok.symbol || row.tok.name, formatCap(row.tok), formatAge(row.tok.createdAt)];
    if (row.rank5m) bits.push("5m #" + row.rank5m);
    if (row.smartCount) bits.push("smart ×" + row.smartCount);
    if (row.vel5m != null) bits.push(formatPct(row.vel5m) + " 5m");
    notifyAlert("early", "Early Runner", bits.filter(Boolean).join(" · "));
    break; // one per throttle window; notifyAlert also throttles by kind
  }
}
function earlyGateChip(num, gate, label) {
  const cls = gate.ok === true ? "gate-ok" : gate.ok === false ? "gate-bad" : "gate-wait";
  const mark = gate.ok === true ? "✓" : gate.ok === false ? "✗" : "…";
  const title = (gate.reason || (gate.ok ? "passed" : "pending")) + (gate.lpPct != null ? " · LP " + trimNum(gate.lpPct) + "%" : "") + (gate.approx ? " (approx)" : "");
  return h("span", { class: "chip " + cls, title, text: num + " " + mark + (label ? " " + label : "") });
}
function earlyBody() {
  const box = h("div");
  const live = early.rows.filter((r) => r.alertable || (r.gatesOk && r.sig04.ok) || (r.pendingRug && r.cheap.ok));
  const flagged = early.rows.filter((r) => r.alertable);
  const pending = early.rows.filter((r) => r.pendingRug && r.cheap.ok && !r.alertable);
  const passed = early.rows.filter((r) => !r.alertable && r.gatesOk && r.sig04.ok && r.extras.length === 0);
  const shown = [];
  const seen = new Set();
  for (const r of [...flagged, ...pending, ...passed, ...early.rows]) {
    const id = r.tok.address;
    if (seen.has(id)) continue;
    seen.add(id);
    shown.push(r);
    if (shown.length >= 40) break;
  }
  if (!shown.length) {
    box.append(h("div", { class: "empty", text: trendingList("5m").length || state.newPools.length ? "No young pools currently pass the volume prefilter. Waiting for 5m trending, 1h trending, or new pools." : "Loading 5m trending…" }));
    return box;
  }
  const passRows = shown.filter((r) => r.alertable || (r.gatesOk && r.cheap.ok));
  const filtRows = shown.filter((r) => !passRows.includes(r));
  if (isMobile()) {
    for (const r of passRows) box.append(earlyCard(r));
    if (filtRows.length) {
      box.append(h("div", { class: "panel-note", text: "Filtered (" + filtRows.length + ")" }));
      for (const r of filtRows.slice(0, 15)) box.append(earlyCard(r));
    }
    return box;
  }
  const table = h("table", { class: "data early-table" });
  table.append(h("thead", {}, h("tr", {},
    h("th", { text: "Token" }), h("th", { text: "Age" }), h("th", { text: "Gates" }),
    h("th", { text: "Signals" }), h("th", { class: "num", text: "5m vol" }), h("th", { text: "Links" })
  )));
  const tb = h("tbody");
  const addRows = (list, filtered) => {
    for (const r of list) {
      const tok = r.tok;
      const tr = h("tr", { class: r.alertable ? "early-hit" : (filtered ? "early-filtered" : ""), style: { cursor: "pointer" }, onclick: () => { onPickCoin(tok); state.nav = "terminal"; if (isMobile()) state.mobileTab = "charts"; renderAll(); } });
      const lpLabel = r.gate01.lpPct != null ? trimNum(r.gate01.lpPct) + "%" : "";
      tr.append(
        h("td", {}, h("strong", { text: tok.symbol || tok.name || "—" }), " ", capInline(tok), h("div", { class: "sub", text: tok.name && tok.name !== tok.symbol ? tok.name : shortCa(tok.address) })),
        h("td", { class: "num", text: formatAge(tok.createdAt) }),
        h("td", {}, earlyGateChip("01", r.gate01, lpLabel), " ", earlyGateChip("02", r.gate02, r.gate02.approx && r.gate02.ok ? "≈" : "")),
        h("td", {}, earlySignalChips(r)),
        h("td", { class: "num", text: formatUsd(r.vol5, "size") }),
        h("td", {}, earlyLinks(tok))
      );
      if (filtered && r.filteredReasons.length) {
        tr.append(); // keep columns; reason in title
        tr.title = r.filteredReasons.join(" · ");
      }
      tb.append(tr);
    }
  };
  addRows(passRows, false);
  if (filtRows.length) {
    tb.append(h("tr", {}, h("td", { colSpan: "6", class: "sub", style: { paddingTop: "10px" }, text: "Filtered · " + filtRows.length + " (hover a row for the reason)" })));
    addRows(filtRows.slice(0, 20), true);
  }
  table.append(tb);
  box.append(table);
  return box;
}
function earlySignalChips(r) {
  const frag = h("span", { style: { display: "inline-flex", gap: "6px", flexWrap: "wrap" } });
  if (r.sig04.ok) frag.append(h("span", { class: "chip gate-ok", text: "04 vol" }));
  else frag.append(h("span", { class: "chip", text: "04 —" }));
  if (r.smartCount) frag.append(h("span", { class: "chip " + (r.smartCount >= 3 ? "gate-ok" : "tracked"), text: "smart ×" + r.smartCount + (r.smartCount >= 3 ? " strong" : "") }));
  if (r.rank5m && r.rank5m <= 10) frag.append(h("span", { class: "chip gate-ok", text: "5m #" + r.rank5m }));
  if (r.vel5m != null && r.vel5m >= EARLY_MIN_VEL) frag.append(h("span", { class: "chip gate-ok", text: formatPct(r.vel5m) + " 5m" }));
  else if (r.vel5m != null) frag.append(h("span", { class: "chip", text: formatPct(r.vel5m) + " 5m" }));
  if (!r.alertable && r.filteredReasons[0]) frag.append(h("span", { class: "sub", text: r.filteredReasons[0] }));
  return frag;
}
function earlyLinks(tok) {
  const f = h("span", { style: { display: "inline-flex", gap: "8px", flexWrap: "wrap" } });
  f.append(h("a", { href: dsUrl(tok.network, tok.address), target: "_blank", rel: "noreferrer", onclick: (e) => e.stopPropagation(), text: "DexScreener" }));
  const g = gmgnUrl(tok.network || "solana", tok.address);
  if (g) f.append(h("a", { href: g, target: "_blank", rel: "noreferrer", onclick: (e) => e.stopPropagation(), text: "GMGN" }));
  return f;
}
function earlyCard(r) {
  const tok = r.tok;
  return h("div", { class: "token-card" + (r.alertable ? " early-hit" : ""), style: { marginBottom: "8px" }, onclick: () => { onPickCoin(tok); state.nav = "terminal"; state.mobileTab = "charts"; renderAll(); } },
    h("div", { class: "top" },
      h("div", {},
        h("div", { class: "name-row" }, h("span", { class: "sym", text: tok.symbol || "—" }), capInline(tok)),
        h("div", { class: "sub" }, formatAge(tok.createdAt), " · ", tok.name || shortCa(tok.address))
      ),
      h("div", { class: "right" }, h("div", { class: "mono", text: formatUsd(r.vol5, "size") }))
    ),
    h("div", { class: "stat-row" }, earlyGateChip("01", r.gate01, r.gate01.lpPct != null ? trimNum(r.gate01.lpPct) + "%" : ""), earlyGateChip("02", r.gate02, r.gate02.approx && r.gate02.ok ? "≈" : ""), earlySignalChips(r)),
    r.filteredReasons.length && !r.alertable ? h("div", { class: "sub", text: r.filteredReasons.join(" · ") }) : null,
    h("div", { class: "actions", onclick: (e) => e.stopPropagation() }, earlyLinks(tok))
  );
}
function renderEarly() {
  const wrap = h("div", { class: "stack", style: { maxWidth: "1200px" } });
  wrap.append(h("h1", { class: "page-head", text: "Early Runner" }));
  wrap.append(h("p", { class: "page-lead", text: "Young Solana pools from 5-minute and 1-hour GeckoTerminal trending, plus new pools. Safety gates 01 (mint/freeze revoked, LP locked ≥ 60% or a pump.fun graduate) and 02 (no bundles, snipers/insiders under 20%, top 10 under 30%, largest holder under 10%) must both pass. Alerts fire when 04 (real 5m volume) plus at least one extra signal (a smart-wallet buy, 5m top-10 rank, or +50% 5m) also line up. Quiet from midnight to 8 AM ET. Each token alerts at most once per 2 hours." }));
  wrap.append(renderNotifyPanel());
  const panel = h("div", { class: "panel" });
  panel.append(
    h("div", { class: "panel-head" },
      h("h2", { text: "Candidates" }),
      h("span", { class: "pill live" }, h("span", { class: "pulse" }), "LIVE"),
      h("span", { class: "panel-updated", id: "early-updated", text: stamp("LIVE", early.at, early.err) })
    ),
    h("div", { class: "panel-note", text: "RugCheck is requested only after the volume / market-cap prefilter, and cached for 5 minutes. Sniper % is used when RugCheck exposes it; otherwise insider % in the top holders is shown as approximate." }),
    h("div", { class: "panel-body", id: "early-body" }, earlyBody())
  );
  wrap.append(panel);
  if (early.rows.length) requestCaps(early.rows.map((r) => r.tok));
  return wrap;
}



function startPollers() {
  for (const p of pollers) clearInterval(p);
  pollers = [];
  const every = (fn, ms) => {
    pollers.push(setInterval(() => {
      if (document.hidden) return;
      fn();
    }, ms));
  };
  every(loadMajors, INTERVAL.majors);
  every(loadTrendingCycle, INTERVAL.trending);
  every(() => { if (state.listTab === "new" || onEarlyView()) loadNewPools(); }, INTERVAL.newPools);
  every(() => { if (state.listTab === "boosted") loadBoosts(); }, INTERVAL.boosts);
  every(loadSmartMoney, INTERVAL.smartMoney);
  every(loadHlSmart, INTERVAL.smartMoney);
  every(loadChainVolume, INTERVAL.smartMoney);
  every(loadBigBuys, INTERVAL.smartMoney);
  every(loadWhaleServer, INTERVAL.smartMoney);
  every(loadWatchlist, INTERVAL.watchlist);
  every(() => { if (chartVisible()) loadCandles(tokenAbort?.signal); }, INTERVAL.candles);
  every(() => { if (chartVisible()) loadTrades(tokenAbort?.signal); }, INTERVAL.trades);
}

function init() {
  applyHash();
  renderAll();
  Promise.all([
    loadMajors(), loadSmartMoney(), loadHlSmart(), loadChainVolume(), loadBigBuys(), loadTokenAges(), loadWhaleServer(), loadTrendingCycle(), loadWatchlist(),
  ]).then(() => {
    if (state.selected) {
      if (tokenAbort) tokenAbort.abort();
      tokenAbort = new AbortController();
      return Promise.all([loadCandles(tokenAbort.signal), loadTrades(tokenAbort.signal)]);
    }
  });
  startPollers();
  startWhalePollers();
  startTrackedPollers();
  startFibPollers();
  mq.addEventListener("change", () => renderAll());
  window.addEventListener("hashchange", () => { applyHash(); renderAll(); });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      loadMajors();
      loadTrendingCycle();
      loadChainVolume();
      loadBigBuys();
      loadWhaleServer();
      loadHlSmart();
      if (state.selected) {
        loadCandles(tokenAbort?.signal);
        loadTrades(tokenAbort?.signal);
      }
    }
  });
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
