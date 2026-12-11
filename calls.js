/* WickHound Terminal — Call log, smart-money chart overlay, unified alert feed.
   Loaded after app.js and shares its globals (state, h, formatUsd, ...).
   Free data only: data/calls.json and data/smart-chart.json are built from the
   hourly GMGN captures plus public GeckoTerminal candles; live market caps come
   from DexScreener. Nothing here places trades. */
"use strict";

const CALLS_JSON = "data/calls.json";
const SMART_CHART_JSON = "data/smart-chart.json";
const LS_CALLS_LOCAL = "smt-calls-local-v1";
const LS_CALLS_LIVE = "smt-calls-live-v1";
const LS_LAST_VISIT = "smt-last-visit-v1";
const LS_FEED_TYPES = "smt-feed-types-v1";
const LS_SMART_OVERLAY = "smt-smart-overlay-v1";

const CALL_TYPES = {
  cluster: { label: "Smart cluster", short: "Cluster" },
  bigbuy: { label: "Big Buy", short: "Big Buy" },
  tracked: { label: "Tracked wallet buy", short: "Tracked" },
  whale: { label: "Whale buy", short: "Whale" },
  early: { label: "Early Runner", short: "Early" },
  fib: { label: "Fib pullback", short: "Fib" },
  price: { label: "Price alert", short: "Price" },
};

const callLog = {
  server: null, serverErr: null, serverAt: null,
  local: (loadJson(LS_CALLS_LOCAL, []) || []).map((c) => (c && c.calledTs > 1e11 ? Object.assign({}, c, { calledTs: Math.round(c.calledTs / 1000) }) : c)),
  live: loadJson(LS_CALLS_LIVE, {}),   // id -> { mc, price, at, peakMc, supply }
  smart: null, smartErr: null, smartAt: null, smartLoading: false,
  prevVisit: loadJson(LS_LAST_VISIT, null),
  recapDismissed: false,
  filter: "all",
  sort: "new",
  feedTypes: Object.assign({}, loadJson(LS_FEED_TYPES, {})),
  overlay: loadJson(LS_SMART_OVERLAY, true) !== false,
  liveAt: null, liveErr: null,
};

/* ---------------------------------------------------------------- helpers */
function callTypeLabel(t) { return (CALL_TYPES[t] || { label: t }).label; }
function fmtMult(x) {
  if (x == null || !Number.isFinite(x)) return "—";
  if (x >= 100) return Math.round(x) + "x";
  if (x >= 10) return x.toFixed(1) + "x";
  return x.toFixed(2) + "x";
}
function multClass(x) {
  if (x == null || !Number.isFinite(x)) return "";
  return x >= 1 ? "up" : "down";
}
function fmtMcShort(v) { return v == null || !(v > 0) ? "—" : formatUsd(v, "size"); }
function saveLocalCalls() {
  // keep at most 500 browser-logged calls
  if (callLog.local.length > 500) callLog.local = callLog.local.slice(-500);
  saveJson(LS_CALLS_LOCAL, callLog.local);
}

/* Record a browser alert as a call. mc = market cap when the alert fired (may be null). */
function logLocalCall(type, info) {
  try {
    if (!info || !info.mint) return;
    const ts = info.ts || Date.now();
    const id = "local:" + type + ":" + info.mint + ":" + Math.floor(ts / 60000);
    if (callLog.local.some((c) => c.id === id)) return;
    // same token + type within 30 min = same call
    if (callLog.local.some((c) => c.type === type && c.mint === info.mint && Math.abs(c.calledTs * 1000 - ts) < 30 * 60000)) return;
    const mc = num(info.mc) > 0 ? num(info.mc) : (num(info.fdv) > 0 ? num(info.fdv) : null);
    callLog.local.push({
      id, type, mint: info.mint, chain: info.chain || "solana", symbol: info.symbol || "",
      calledTs: Math.round(ts / 1000), mcAtCall: mc ? Math.round(mc) : null,
      mcBasis: mc ? "market cap shown in the terminal when the alert fired" : null,
      priceAtCall: num(info.price) > 0 ? num(info.price) : null,
      pool: info.pool || "", reason: info.reason || "", score: info.score ?? null,
      usd: info.usd ?? null, wallets: info.wallets ?? null, local: true, backfilled: false,
    });
    saveLocalCalls();
    if (onCallsView() || onFeedView()) renderWorkspace();
  } catch { /* never break alerts */ }
}

/* ---------------------------------------------------------------- loading */
async function loadCallsServer() {
  try {
    const d = await fetchJson(CALLS_JSON, { cacheBust: true });
    callLog.server = d; callLog.serverErr = null; callLog.serverAt = new Date();
  } catch (e) { callLog.serverErr = e.message; }
  if (onCallsView() || onFeedView()) renderWorkspace();
  refreshCallLive();
}
async function loadSmartChart() {
  if (callLog.smartLoading) return;
  callLog.smartLoading = true;
  try {
    const d = await fetchJson(SMART_CHART_JSON, { cacheBust: true });
    callLog.smart = d; callLog.smartErr = null; callLog.smartAt = new Date();
  } catch (e) { callLog.smartErr = e.message; }
  callLog.smartLoading = false;
  if (document.getElementById("chart-el")) { paintChart(); updateSmartPanels(); }
}

function allCalls() {
  const out = [];
  for (const c of (callLog.server && callLog.server.calls) || []) out.push(c);
  for (const c of callLog.local) out.push(c);
  return out;
}

/* Live market caps for called tokens (DexScreener, 30 per request). */
let callLiveBusy = false;
async function refreshCallLive() {
  if (callLiveBusy || document.hidden) return;
  const calls = allCalls().filter((c) => (c.chain || "solana") === "solana");
  const mints = [...new Set(calls.map((c) => c.mint))];
  if (!mints.length) return;
  callLiveBusy = true;
  try {
    for (let i = 0; i < mints.length; i += 30) {
      const batch = mints.slice(i, i + 30);
      const pairs = await fetchJson(DS + "/tokens/v1/solana/" + batch.join(","));
      const best = {};
      for (const p of Array.isArray(pairs) ? pairs : []) {
        const a = p.baseToken && p.baseToken.address;
        if (!a) continue;
        const liq = num(p.liquidity && p.liquidity.usd) || 0;
        if (!best[a] || liq > best[a].liq) best[a] = { liq, mc: num(p.marketCap), fdv: num(p.fdv), price: num(p.priceUsd) };
      }
      const now = Date.now();
      for (const m of batch) {
        const b = best[m];
        const prev = callLog.live[m] || {};
        if (!b) { callLog.live[m] = Object.assign({}, prev, { checkedAt: now, missing: true }); continue; }
        const mc = b.mc > 0 ? b.mc : (b.fdv > 0 ? b.fdv : null);
        callLog.live[m] = {
          mc, price: b.price, at: now, missing: false,
          peakMc: Math.max(prev.peakMc || 0, mc || 0) || null,
        };
      }
    }
    callLog.liveAt = new Date(); callLog.liveErr = null;
    saveJson(LS_CALLS_LIVE, callLog.live);
  } catch (e) { callLog.liveErr = e.message; }
  callLiveBusy = false;
  if (onCallsView()) refreshCallsBody();
  updateRecapBanner();
}

/* Compute display metrics for one call. */
function callMetrics(c) {
  const r = c.result || null;
  const live = callLog.live[c.mint] || null;
  const mcAt = num(c.mcAtCall) > 0 ? num(c.mcAtCall) : null;
  let since = null, sinceSrc = null, nowMc = null;
  if (mcAt && live && live.mc > 0 && !live.missing) {
    since = live.mc / mcAt; sinceSrc = "live"; nowMc = live.mc;
  } else if (r && r.sinceMult != null) {
    since = r.sinceMult; sinceSrc = r.stale ? "last trade" : "candles";
    nowMc = r.lastMc ?? (mcAt ? mcAt * since : null);
  } else if (!mcAt && c.priceAtCall && live && live.price > 0) {
    since = live.price / c.priceAtCall; sinceSrc = "live price";
  }
  let peak = r && r.peakMult != null ? r.peakMult : null;
  let peakMc = r && r.peakMc != null ? r.peakMc : (mcAt && peak ? mcAt * peak : null);
  if (mcAt && live && live.peakMc > 0) {
    const lp = live.peakMc / mcAt;
    if (peak == null || lp > peak) { peak = lp; peakMc = live.peakMc; }
  }
  if (since != null && (peak == null || since > peak)) { peak = since; if (nowMc) peakMc = nowMc; }
  if (peak == null && since != null) peak = since;
  const hit2x = peak != null ? peak >= 2 : null;
  return { mcAt, since, sinceSrc, nowMc, peak, peakMc, hit2x, result: r };
}

/* ---------------------------------------------------------------- score + conviction */
function callScore(c) {
  if (c.score != null && Number.isFinite(c.score)) return Math.round(c.score);
  const usd = num(c.usd) || 0;
  const w = num(c.wallets) || 0;
  let s;
  if (c.type === "cluster") s = 45 + Math.min(30, w * 2.5) + Math.min(20, usd / 250);
  else if (c.type === "bigbuy") s = 40 + Math.min(30, usd / 100) + (w > 1 ? 10 : 0);
  else if (c.type === "tracked") s = 50 + Math.min(25, usd / 200);
  else if (c.type === "whale") s = 30 + Math.min(30, usd / 500);
  else if (c.type === "early") s = 55;
  else if (c.type === "fib") s = 45;
  else s = 35;
  return Math.round(Math.max(0, Math.min(100, s)));
}
function convictionOf(score) {
  if (score >= 75) return { label: "High", cls: "conv-high" };
  if (score >= 55) return { label: "Medium", cls: "conv-med" };
  return { label: "Low", cls: "conv-low" };
}
function callReason(c) {
  if (c.reason) return c.reason;
  return callTypeLabel(c.type) + " alert on " + (c.symbol || shortCa(c.mint)) + ".";
}

/* ---------------------------------------------------------------- views */
function onCallsView() { return isMobile() ? state.mobileTab === "calls" : state.nav === "calls"; }
function onFeedView() { return isMobile() ? state.mobileTab === "feed" : state.nav === "feed"; }

function feedTypeOn(t) { return callLog.feedTypes[t] !== false; }

function callsSummary(list) {
  const graded = list.map((c) => callMetrics(c));
  const withPeak = graded.filter((m) => m.peak != null);
  const hit = withPeak.filter((m) => m.hit2x).length;
  const peaks = withPeak.map((m) => m.peak).sort((a, b) => a - b);
  const median = peaks.length ? (peaks.length % 2 ? peaks[(peaks.length - 1) / 2] : (peaks[peaks.length / 2 - 1] + peaks[peaks.length / 2]) / 2) : null;
  const sinceVals = graded.map((m) => m.since).filter((x) => x != null).sort((a, b) => a - b);
  const medSince = sinceVals.length ? (sinceVals.length % 2 ? sinceVals[(sinceVals.length - 1) / 2] : (sinceVals[sinceVals.length / 2 - 1] + sinceVals[sinceVals.length / 2]) / 2) : null;
  return { n: list.length, graded: withPeak.length, hit, median, medSince, up: graded.filter((m) => m.since != null && m.since >= 1).length };
}

function renderCalls() {
  const wrap = h("div", { class: "stack calls-page" });
  wrap.append(h("h1", { class: "page-head", text: "Calls" }));
  wrap.append(h("p", { class: "page-lead", text: "Every alert logged as a call, with the market cap when it was called and how the token has done since: since-call multiple, peak multiple, and whether it hit 2x." }));
  wrap.append(h("div", { class: "panel-body", id: "calls-body" }, callsBody()));
  return wrap;
}

function callsBody() {
  const frag = document.createDocumentFragment();
  const all = allCalls().filter((c) => feedTypeOn(c.type));
  const sum = callsSummary(all);
  const cards = h("div", { class: "calls-summary" });
  const card = (k, v, d) => h("div", { class: "score-card" }, h("div", { class: "k", text: k }), h("div", { class: "v", text: v }), h("div", { class: "d", text: d || "" }));
  cards.append(
    card("Calls logged", String(sum.n), sum.n - sum.graded > 0 ? (sum.n - sum.graded) + " not graded yet" : "all graded"),
    card("Hit 2x", sum.graded ? sum.hit + " / " + sum.graded : "—", sum.graded ? Math.round(100 * sum.hit / sum.graded) + "% of graded calls reached 2x at peak" : ""),
    card("Median peak", fmtMult(sum.median), "best multiple after the call"),
    card("Median now", fmtMult(sum.medSince), sum.up + " calls at or above the call market cap now"),
  );
  frag.append(cards);

  const tools = h("div", { class: "calls-tools" });
  const seg = h("div", { class: "seg" });
  const types = ["all", ...Object.keys(CALL_TYPES).filter((t) => allCalls().some((c) => c.type === t))];
  for (const t of types) {
    seg.append(h("button", { type: "button", class: callLog.filter === t ? "active" : "", onclick: () => { callLog.filter = t; refreshCallsBody(); } }, t === "all" ? "All" : CALL_TYPES[t].short));
  }
  tools.append(seg);
  const sortSeg = h("div", { class: "seg" });
  for (const [k, lbl] of [["new", "Newest"], ["peak", "Best peak"], ["since", "Best now"]]) {
    sortSeg.append(h("button", { type: "button", class: callLog.sort === k ? "active" : "", onclick: () => { callLog.sort = k; refreshCallsBody(); } }, lbl));
  }
  tools.append(sortSeg);
  tools.append(h("span", { class: "panel-updated", text: (callLog.liveAt ? "Live MC from DexScreener · " + formatEtClock(callLog.liveAt) : "Live MC loading…") + (callLog.liveErr ? " · " + callLog.liveErr : "") }));
  frag.append(tools);

  let list = all.filter((c) => callLog.filter === "all" || c.type === callLog.filter);
  const met = new Map(list.map((c) => [c.id, callMetrics(c)]));
  if (callLog.sort === "peak") list.sort((a, b) => (met.get(b.id).peak ?? -1) - (met.get(a.id).peak ?? -1));
  else if (callLog.sort === "since") list.sort((a, b) => (met.get(b.id).since ?? -1) - (met.get(a.id).since ?? -1));
  else list.sort((a, b) => b.calledTs - a.calledTs);

  if (callLog.serverErr && !callLog.server) frag.append(h("div", { class: "err", text: "Call log file: " + callLog.serverErr }));
  if (!list.length) frag.append(h("div", { class: "empty", text: "No calls logged yet for this filter." }));
  else {
    const table = h("table", { class: "data calls-table" });
    table.append(h("thead", {}, h("tr", {},
      h("th", { text: "Called (ET)" }), h("th", { text: "Token" }), h("th", { text: "Type" }),
      h("th", { class: "num", text: "MC at call" }), h("th", { class: "num", text: "MC now" }),
      h("th", { class: "num", text: "Since call" }), h("th", { class: "num", text: "Peak" }), h("th", { text: "2x" }),
      h("th", { class: "num", text: "Score" }),
    )));
    const tb = h("tbody");
    for (const c of list) {
      const m = met.get(c.id);
      const score = callScore(c);
      const tokCell = h("td", {},
        h("button", { class: "link-btn", type: "button", title: "Open chart", onclick: () => openCallChart(c) }, c.symbol || shortCa(c.mint)),
        c.backfilled ? h("span", { class: "chip backfilled", title: "Rebuilt from alert history recorded before the Calls tab existed" }, "backfilled") : null,
        c.local ? h("span", { class: "chip", title: "Logged in this browser when the alert fired" }, "this browser") : null,
      );
      const peakTitle = m.result ? (m.result.method === "captures-hourly" ? "Peak from hourly GMGN snapshots" : "Peak from GeckoTerminal " + (m.result.method === "candles-m5" ? "5-minute" : "hourly") + " candles") + (m.result.peakFrom ? "; hourly snapshots showed a higher peak" : "") : "";
      tb.append(h("tr", {},
        h("td", { class: "mono", text: formatET(new Date(c.calledTs * 1000)) }),
        tokCell,
        h("td", {}, h("span", { class: "chip call-" + c.type, text: callTypeLabel(c.type) })),
        h("td", { class: "num", title: c.mcBasis || "Market cap at the call was not recorded", text: fmtMcShort(m.mcAt) }),
        h("td", { class: "num", title: m.sinceSrc === "live" ? "Live DexScreener market cap" : m.sinceSrc ? "Last candle close, scaled to the call market cap" : "", text: fmtMcShort(m.nowMc) + (m.sinceSrc && m.sinceSrc !== "live" ? "*" : "") }),
        h("td", { class: "num " + multClass(m.since), text: fmtMult(m.since) }),
        h("td", { class: "num " + multClass(m.peak), title: peakTitle + (m.peakMc ? " · peak MC " + fmtMcShort(m.peakMc) : ""), text: fmtMult(m.peak) }),
        h("td", {}, m.hit2x == null ? "—" : h("span", { class: "chip " + (m.hit2x ? "hit2x" : "miss2x"), text: m.hit2x ? "2x ✓" : "no" })),
        h("td", { class: "num", text: String(score) }),
      ));
    }
    table.append(tb);
    frag.append(h("div", { class: "table-scroll" }, table));
  }
  const srv = callLog.server;
  frag.append(h("div", { class: "panel-note calls-note" },
    "Backfilled = rebuilt from alert history recorded before this tab existed (smart-cluster alerts and Big Buys). ",
    "MC at call is the market cap recorded at the alert; — means it was not recorded, and no price is estimated. ",
    "Peak and since-call multiples come from public GeckoTerminal candles (5-minute for recent calls, hourly for older ones), anchored to the GMGN snapshot at the call; a peak marked from hourly candles can miss moves inside the call hour. * = not live: last traded candle. ",
    "While the site is open, current market caps refresh from DexScreener about every 5 minutes, and the highest live market cap seen is counted toward the peak. ",
    "Whale, tracked-wallet, Early Runner, Fib and price alerts are logged only while this site is open in this browser. ",
    srv && srv.updatedET ? "Call log file updated " + srv.updatedET + "." : ""));
  return frag;
}
function refreshCallsBody() {
  const body = document.getElementById("calls-body");
  if (!body) { if (onCallsView()) renderWorkspace(); return; }
  clear(body); body.append(callsBody());
}
function openCallChart(c) {
  state.nav = "terminal";
  if (isMobile()) state.mobileTab = "charts";
  renderNav(); renderMobileTabs();
  resolveAndSelect(c.chain || "solana", c.mint);
}

/* ---------------------------------------------------------------- recap banner */
function recapData() {
  const since = callLog.prevVisit && callLog.prevVisit.at ? callLog.prevVisit.at : null;
  const calls = allCalls();
  const fresh = since ? calls.filter((c) => c.calledTs * 1000 > since) : calls.filter((c) => Date.now() - c.calledTs * 1000 < 24 * 3600000);
  const freshHit = fresh.filter((c) => callMetrics(c).hit2x).length;
  // calls from before the last visit that reached 2x since then (peak time after last visit)
  const newlyHit = since ? calls.filter((c) => c.calledTs * 1000 <= since && c.result && c.result.peakTs && c.result.peakTs * 1000 > since && callMetrics(c).hit2x).length : 0;
  return { since, fresh: fresh.length, freshHit, newlyHit, total: calls.length };
}
function recapBanner() {
  if (callLog.recapDismissed) return null;
  const r = recapData();
  const box = h("div", { class: "recap-banner", id: "recap-banner" });
  const lead = r.since ? "Since you were here (" + formatET(new Date(r.since)) + ")" : "In the last 24 hours";
  const bits = [r.fresh + " new call" + (r.fresh === 1 ? "" : "s"), r.freshHit + " hit 2x"];
  if (r.newlyHit) bits.push(r.newlyHit + " earlier call" + (r.newlyHit === 1 ? "" : "s") + " reached 2x");
  box.append(
    h("span", { class: "recap-text" }, h("strong", { text: lead + ": " }), bits.join(", ") + "."),
    h("button", { class: "btn sm", type: "button", onclick: () => goNav("calls") }, "Open Calls"),
    h("button", { class: "recap-close", type: "button", "aria-label": "Dismiss recap", onclick: () => { callLog.recapDismissed = true; updateRecapBanner(); } }, "×"),
  );
  return box;
}
function updateRecapBanner() {
  const ws = document.getElementById("workspace");
  if (!ws) return;
  const old = document.getElementById("recap-banner");
  const fresh = recapBanner();
  if (old && fresh) old.replaceWith(fresh);
  else if (old && !fresh) old.remove();
  else if (!old && fresh) ws.prepend(fresh);
}
let visitSaveTimer = null;
function markVisit() {
  clearTimeout(visitSaveTimer);
  visitSaveTimer = setTimeout(() => saveJson(LS_LAST_VISIT, { at: Date.now() }), 1500);
}

/* ---------------------------------------------------------------- unified feed */
function renderFeed() {
  const wrap = h("div", { class: "stack feed-page" });
  wrap.append(h("h1", { class: "page-head", text: "Alert Feed" }));
  wrap.append(h("p", { class: "page-lead", text: "All logged alerts in one list, newest first. Each has a plain-English reason, a score from 0 to 100 and a conviction tag. Switches are saved in this browser and also filter the Calls tab." }));
  const toggles = h("div", { class: "feed-toggles" });
  for (const [t, meta] of Object.entries(CALL_TYPES)) {
    const id = "feed-t-" + t;
    const inp = h("input", { type: "checkbox", id });
    inp.checked = feedTypeOn(t);
    inp.addEventListener("change", (e) => { callLog.feedTypes[t] = e.target.checked; saveJson(LS_FEED_TYPES, callLog.feedTypes); renderWorkspace(); });
    const n = allCalls().filter((c) => c.type === t).length;
    toggles.append(h("label", { class: "toggle", for: id }, inp, " " + meta.label + " (" + n + ")"));
  }
  wrap.append(h("div", { class: "panel" }, h("div", { class: "panel-head" }, h("h2", { text: "Alert types" })), toggles));

  const list = allCalls().filter((c) => feedTypeOn(c.type)).sort((a, b) => b.calledTs - a.calledTs);
  const panel = h("div", { class: "panel" });
  panel.append(h("div", { class: "panel-head" }, h("h2", { text: "Feed" }), h("span", { class: "panel-updated", text: list.length + " alerts" })));
  if (!list.length) panel.append(h("div", { class: "empty", text: "No alerts to show. Turn a type back on above, or wait for new alerts." }));
  const ul = h("div", { class: "feed-list" });
  for (const c of list) {
    const m = callMetrics(c);
    const score = callScore(c);
    const conv = convictionOf(score);
    ul.append(h("div", { class: "feed-item" },
      h("div", { class: "feed-score" }, h("div", { class: "v", text: String(score) }), h("span", { class: "chip " + conv.cls, text: conv.label })),
      h("div", { class: "feed-main" },
        h("div", { class: "feed-title" },
          h("button", { class: "link-btn", type: "button", onclick: () => openCallChart(c) }, c.symbol || shortCa(c.mint)),
          h("span", { class: "chip call-" + c.type, text: callTypeLabel(c.type) }),
          c.backfilled ? h("span", { class: "chip backfilled", text: "backfilled" }) : null,
          h("span", { class: "sub", text: formatET(new Date(c.calledTs * 1000)) }),
        ),
        h("div", { class: "feed-reason", text: callReason(c) }),
        h("div", { class: "feed-meta mono" },
          "MC at call " + fmtMcShort(m.mcAt) + " · now " + fmtMult(m.since) + " · peak " + fmtMult(m.peak) + (m.hit2x ? " · hit 2x" : "")),
      ),
    ));
  }
  panel.append(ul);
  wrap.append(panel);
  wrap.append(h("div", { class: "panel-note", text: "Score: Smart cluster = 45 + 2.5 per smart wallet (max 30) + $250 bought per point (max 20). Big Buy = 40 + $100 bought per point (max 30) + 10 if several wallets. Tracked-wallet buy = 50 + $200 per point (max 25). Whale buy = 30 + $500 per point (max 30). Early Runner 55, Fib pullback 45, price alert 35. Conviction: 75+ High, 55–74 Medium, under 55 Low. Scores rank alerts against each other; they are not a prediction." }));
  return wrap;
}

/* ---------------------------------------------------------------- smart money on the chart */
let smartAvgLine = null;
function smartTokenData(tok) {
  if (!tok || !callLog.smart || !callLog.smart.tokens) return null;
  if ((tok.network || "solana") !== "solana") return null;
  return callLog.smart.tokens[tok.address] || null;
}
function smartWalletAddr(i) { return (callLog.smart && callLog.smart.wallets && callLog.smart.wallets[i]) || ""; }
function supplyOf(tok, t) {
  if (t && t.supply > 0) return t.supply;
  if (tok && tok.price > 0 && tok.mc > 0) return tok.mc / tok.price;
  if (tok && tok.price > 0 && tok.fdv > 0) return tok.fdv / tok.price;
  return null;
}
function bucketTime(ts, candles) {
  // snap a marker time to the candle that contains it
  if (!candles.length) return null;
  let best = null;
  for (const c of candles) { if (c.time <= ts) best = c.time; else break; }
  if (best == null) return null;
  return best;
}
// Combine markers that land on the same candle and side into one, so labels don't pile up.
function mergeMarkers(list) {
  const groups = new Map();
  for (const m of list) {
    const key = m.time + "|" + m.position + "|" + (m.text.startsWith("Call:") ? "call" : m.text.startsWith("S ") ? "smart" : "live");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }
  const out = [];
  for (const g of groups.values()) {
    if (g.length === 1) { out.push(g[0]); continue; }
    const first = g[0];
    let text;
    if (first.text.startsWith("Call:")) {
      text = "Calls: " + [...new Set(g.map((m) => m.text.replace(/^Call: /, "")))].join(", ");
    } else {
      const usd = g.reduce((a, m) => a + (parseUsdLabel(m.text) || 0), 0);
      const label = first.text.replace(/ \$[\d.,]+[KMB]?$/, "").replace(/ bought .*$/, " bought").replace(/ sold .*$/, " sold");
      text = g.length + "x " + label + (usd ? " " + formatUsd(usd, "size") : "");
    }
    out.push({ ...first, text });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}
function parseUsdLabel(text) {
  const m = /\$([\d.,]+)([KMB]?)/.exec(text || "");
  if (!m) return 0;
  const n = parseFloat(m[1].replace(/,/g, ""));
  return n * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2]] || 1);
}

function applySmartOverlay() {
  if (!candleSeries || !state.candles.length) return;
  const tok = state.selected;
  const t = smartTokenData(tok);
  try { candleSeries.setMarkers([]); } catch { /* older lib */ }
  if (smartAvgLine) { try { candleSeries.removePriceLine(smartAvgLine); } catch { /* */ } smartAvgLine = null; }
  if (!callLog.overlay) return;
  const supply = supplyOf(tok, t);
  const markers = [];
  if (t && supply) {
    if (t.avgEntryPx > 0) {
      smartAvgLine = candleSeries.createPriceLine({
        price: t.avgEntryPx, color: "#f5b942", lineWidth: 2, lineStyle: 2, axisLabelVisible: true,
        title: "Smart avg entry",
      });
    }
    for (const m of t.m || []) {
      const bt = bucketTime(m[0], state.candles);
      if (bt == null) continue;
      const side = m[1];
      markers.push({
        time: bt,
        position: side === -1 ? "aboveBar" : "belowBar",
        color: side === 1 ? "#38bdf8" : side === -1 ? "#fb7185" : "#a78bfa",
        shape: side === -1 ? "arrowDown" : side === 2 ? "circle" : "arrowUp",
        text: (side === 1 ? "S buy " : side === -1 ? "S sell " : "S buy/sell ") + formatUsd(m[3], "size"),
      });
    }
  }
  // live tracked-wallet hits and smart-matched whale trades for this token
  const liveHits = [];
  if (typeof tracked !== "undefined" && tok) {
    for (const h0 of tracked.hits.values()) if (h0.mint === tok.address) liveHits.push({ ts: new Date(h0.t).getTime() / 1000, side: h0.side, usd: h0.usd, who: h0.walletAbbr });
  }
  if (typeof whale !== "undefined" && tok) {
    for (const w of whale.trades.values()) if (w.address === tok.address && w.smart) liveHits.push({ ts: new Date(w.t).getTime() / 1000, side: w.side, usd: w.usd, who: shortCa(w.wallet) });
  }
  for (const x of liveHits) {
    const bt = bucketTime(x.ts, state.candles);
    if (bt == null) continue;
    markers.push({
      time: bt, position: x.side === "sell" ? "aboveBar" : "belowBar",
      color: x.side === "sell" ? "#f43f5e" : "#22d3ee", shape: x.side === "sell" ? "arrowDown" : "arrowUp",
      text: (x.who || "smart") + " " + (x.side === "sell" ? "sold " : "bought ") + (x.usd != null ? formatUsd(x.usd, "size") : ""),
    });
  }
  // calls on this token
  if (tok) {
    for (const c of allCalls()) {
      if (c.mint !== tok.address) continue;
      const bt = bucketTime(c.calledTs, state.candles);
      if (bt == null) continue;
      markers.push({ time: bt, position: "belowBar", color: "#facc15", shape: "circle", text: "Call: " + callTypeLabel(c.type) });
    }
  }
  // Small token prices (e.g. $0.0009) otherwise show as "0.00" on the price axis.
  const refPx = state.candles[state.candles.length - 1].close;
  if (refPx > 0) {
    let precision = 2;
    while (precision < 12 && refPx * Math.pow(10, precision - 2) < 1) precision++;
    precision = Math.min(12, precision + 2);
    try { candleSeries.applyOptions({ priceFormat: { type: "price", precision, minMove: Math.pow(10, -precision) } }); } catch { /* */ }
  }
  try { candleSeries.setMarkers(mergeMarkers(markers)); } catch { /* */ }
}

function smartOverlayToggle() {
  const id = "smart-overlay-toggle";
  const inp = h("input", { type: "checkbox", id });
  inp.checked = callLog.overlay;
  inp.addEventListener("change", (e) => { callLog.overlay = e.target.checked; saveJson(LS_SMART_OVERLAY, callLog.overlay); paintChart(); updateSmartPanels(); });
  return h("label", { class: "toggle", for: id, title: "Smart-money average entry line, smart-wallet buy/sell markers and call markers" }, inp, " Smart money");
}

function smartHoldersPanel() {
  const tok = state.selected;
  const panel = h("div", { class: "panel smart-holders-panel", id: "smart-holders" });
  const t = smartTokenData(tok);
  panel.append(h("div", { class: "panel-head" }, h("h2", { text: "Smart-money holders" }),
    h("span", { class: "pill snap", text: callLog.smart ? "SNAPSHOT as of " + callLog.smart.updatedET : (callLog.smartErr ? "smart-chart.json: " + callLog.smartErr : "loading…") })));
  if (!tok) { panel.append(h("div", { class: "empty", text: "Select a token." })); return panel; }
  if (!callLog.smart) { panel.append(h("div", { class: "empty", text: callLog.smartErr || "Loading smart-wallet data…" })); return panel; }
  if (!t) { panel.append(h("div", { class: "empty", text: "No smart-wallet activity for this token in the hourly GMGN captures (last " + (callLog.smart.keepDays || 7) + " days, plus called tokens)." })); return panel; }
  const supply = supplyOf(tok, t);
  const liveePx = tok.price > 0 ? tok.price : t.px;
  const held = (t.w || []).filter((r) => r[9]);
  const summary = h("div", { class: "panel-note" });
  summary.append(
    held.length + " of " + t.walletCount + " smart wallets seen on this token were still holding at their last snapshot. ",
    t.avgEntryPx ? "Average entry of holders: " + formatUsd(t.avgEntryPx) + (t.avgEntryMc ? " (~" + fmtMcShort(t.avgEntryMc) + " MC)" : "") + ". " : "No average entry could be worked out from the captures. ",
    "Balances are from each wallet's last appearance on the GMGN Smart Inflow board.",
  );
  panel.append(summary);
  if (!(t.w || []).length) return panel;
  const table = h("table", { class: "data" });
  table.append(h("thead", {}, h("tr", {},
    h("th", { text: "Wallet" }), h("th", { text: "Status" }), h("th", { class: "num", text: "Position" }),
    h("th", { class: "num", text: "Avg entry" }), h("th", { class: "num", text: "Up / down" }),
    h("th", { class: "num", text: "Bought / sold" }), h("th", { text: "Last seen" }))));
  const tb = h("tbody");
  for (const r of t.w) {
    const addr = smartWalletAddr(r[0]);
    const entry = r[3];
    const pnl = entry && liveePx ? liveePx / entry - 1 : null;
    const entryMc = entry && supply ? entry * supply : null;
    tb.append(h("tr", { class: r[9] ? "" : "muted-row" },
      h("td", { class: "mono" }, h("a", { href: "https://gmgn.ai/sol/address/" + addr, target: "_blank", rel: "noreferrer", text: abbrOf(addr) }), " ", h("span", { class: "sub", text: (r[10] || []).join(", ") })),
      h("td", {}, h("span", { class: "chip " + (r[9] ? "up" : ""), text: r[9] ? "holding" : "sold / empty" })),
      h("td", { class: "num", text: r[9] ? fmtMcShort(tok.price > 0 ? r[1] * tok.price : r[2]) : "—" }),
      h("td", { class: "num", title: r[4] || "entry not known", text: entry ? formatUsd(entry) + (entryMc ? " · " + fmtMcShort(entryMc) : "") + (r[4] && r[4].startsWith("approx") ? " ~" : "") : "—" }),
      h("td", { class: "num " + pctClass(pnl), text: r[9] && pnl != null ? formatPct(pnl * 100) : "—" }),
      h("td", { class: "num", text: fmtMcShort(r[5]) + " / " + fmtMcShort(r[6]) }),
      h("td", { class: "mono", text: formatET(new Date(r[8] * 1000)) }),
    ));
  }
  table.append(tb);
  panel.append(h("div", { class: "table-scroll" }, table));
  panel.append(h("div", { class: "panel-note", text: "Avg entry comes from GMGN windows where the wallet only bought (USD bought / tokens received). \"~\" = approximate, from net USD over net tokens. Up / down compares the live price with that entry. Smart wallets = GMGN smart tags (smart_degen, app_smart_money, launchpad_smart, pump_smart) excluding bots, plus our tracked wallets." }));
  return panel;
}
function updateSmartPanels() {
  const el = document.getElementById("smart-holders");
  if (el) el.replaceWith(smartHoldersPanel());
  const lg = document.getElementById("smart-legend");
  if (lg) { clear(lg); lg.append(smartLegendBody()); }
}
function smartLegendBody() {
  const t = smartTokenData(state.selected);
  const frag = document.createDocumentFragment();
  if (!callLog.overlay) { frag.append(h("span", { class: "sub", text: "Smart-money overlay off" })); return frag; }
  frag.append(
    h("span", {}, h("span", { class: "swatch", style: { background: "#f5b942" } }), " Smart avg entry" + (t && t.avgEntryPx ? " " + formatUsd(t.avgEntryPx) : "")),
    h("span", {}, h("span", { class: "swatch", style: { background: "#38bdf8" } }), " Smart buy"),
    h("span", {}, h("span", { class: "swatch", style: { background: "#fb7185" } }), " Smart sell"),
    h("span", {}, h("span", { class: "swatch", style: { background: "#facc15" } }), " Call"),
  );
  if (state.selected && callLog.smart && !t) frag.append(h("span", { class: "sub", text: "no smart-wallet snapshot for this token" }));
  return frag;
}

/* ---------------------------------------------------------------- hooks into app.js */
(function hookCalls() {
  NAV.splice(1, 0, { id: "calls", label: "Calls", kind: "snap" });
  NAV.splice(2, 0, { id: "feed", label: "Alert Feed", kind: "snap" });
  MOBILE_TABS.splice(3, 0, { id: "calls", label: "Calls" });
  MOBILE_TABS.splice(4, 0, { id: "feed", label: "Feed" });

  const _goNav = goNav;
  goNav = function (id) {
    if (id === "calls" || id === "feed") {
      state.nav = id; state.mobileTab = id;
      renderAll();
      return;
    }
    _goNav(id);
  };
  const applyCallsHash = () => {
    const tab = (location.hash || "").replace(/^#/, "").split("/")[0];
    if (tab === "calls" || tab === "feed") { state.nav = tab; state.mobileTab = tab; }
  };
  applyCallsHash();
  window.addEventListener("hashchange", () => { applyCallsHash(); renderAll(); });
  const _goNav2 = goNav;
  goNav = function (id) {
    _goNav2(id);
    const want = id === "calls" || id === "feed" ? "#" + id : null;
    if (want && location.hash !== want) history.replaceState(null, "", want);
    else if (!want && ["#calls", "#feed"].includes(location.hash)) history.replaceState(null, "", location.pathname + location.search);
  };
  const _renderMobileTabs = renderMobileTabs;
  renderMobileTabs = function () {
    _renderMobileTabs();
    const nav = document.getElementById("mobile-tabs");
    [...nav.children].forEach((btn) => {
      const label = btn.textContent;
      if (label === "Calls" || label === "Feed") {
        const id = label === "Calls" ? "calls" : "feed";
        btn.onclick = () => { state.mobileTab = id; state.nav = id; renderAll(); };
      }
    });
  };
  const _renderWorkspace = renderWorkspace;
  renderWorkspace = function () {
    const ws = document.getElementById("workspace");
    const view = isMobile() ? state.mobileTab : state.nav;
    if (view === "calls" || view === "feed") {
      const scrollTop = ws.scrollTop;
      clear(ws);
      destroyChart();
      ws.append(view === "calls" ? renderCalls() : renderFeed());
      ws.scrollTop = scrollTop;
    } else {
      _renderWorkspace();
    }
    const banner = recapBanner();
    if (banner) ws.prepend(banner);
  };

  const _paintChart = paintChart;
  paintChart = function () { _paintChart(); applySmartOverlay(); };

  const _renderChartPanel = renderChartPanel;
  renderChartPanel = function () {
    const panel = _renderChartPanel();
    if (state.selected) {
      const tools = panel.querySelector(".chart-tools");
      if (tools) tools.append(smartOverlayToggle());
      const legend = h("div", { class: "chart-legend smart-legend", id: "smart-legend" }, smartLegendBody());
      // Float the legend over the top-left of the chart so the chart panel height (and the chart) stays unchanged.
      const chartEl = panel.querySelector("#chart-el");
      if (chartEl) { legend.classList.add("smart-legend-float"); chartEl.append(legend); }
    }
    return panel;
  };
  const _renderTerminal = renderTerminal;
  renderTerminal = function (view) {
    const old = document.querySelector(".smart-holders-wrap");
    if (old) old.remove();
    const wrap = _renderTerminal(view);
    if (view !== "m-trending" && state.selected) {
      // Below the terminal grid, so the grid layout is unchanged.
      const holderWrap = h("div", { class: "smart-holders-wrap" }, smartHoldersPanel());
      requestAnimationFrame(() => { if (wrap.isConnected && !document.querySelector(".smart-holders-wrap")) wrap.after(holderWrap); });
    }
    return wrap;
  };
  const _selectToken = selectToken;
  selectToken = async function (token, opts) {
    const p = _selectToken(token, opts);
    if (!callLog.smart && !callLog.smartLoading) loadSmartChart();
    return p;
  };

  // Browser alerts -> calls
  const _notifyAlert = notifyAlert;
  let pendingCall = null;
  notifyAlert = function (kind, title, body) {
    if (pendingCall && pendingCall.type === kind) { logLocalCall(kind, pendingCall.info); pendingCall = null; }
    return _notifyAlert(kind, title, body);
  };

  const _addTrackedHit = addTrackedHit;
  addTrackedHit = function (hit) {
    const isNew = !tracked.hits.has(hit.key);
    const res = _addTrackedHit(hit);
    if (isNew && hit.side === "buy" && new Date(hit.t).getTime() > PAGE_START - 60000) {
      logLocalCall("tracked", {
        mint: hit.mint, symbol: hit.symbol, mc: hit.mc, fdv: hit.fdv, pool: hit.pool, usd: hit.usd,
        ts: new Date(hit.t).getTime() || Date.now(),
        reason: (hit.entry && hit.entry.top ? "Top-15 profitable wallet " : "Tracked smart wallet ") + (hit.walletAbbr || "") + " bought" + (hit.usd != null ? " about " + formatUsd(hit.usd, "size") : "") + ".",
      });
    }
    return res;
  };

  // whale / early / fib / price: capture details right before their notifyAlert call
  const _maybeAlertEarly = maybeAlertEarly;
  maybeAlertEarly = function (rows) {
    const before = JSON.stringify(early.fired);
    const res = _maybeAlertEarly(rows);
    if (JSON.stringify(early.fired) !== before) {
      for (const row of rows) {
        const id = (row.tok.network || "solana") + ":" + row.tok.address;
        if (early.fired[id] && Date.now() - early.fired[id] < 5000) {
          const why = [];
          if (row.rank5m) why.push("5m trending #" + row.rank5m);
          if (row.smartCount) why.push(row.smartCount + " smart wallets");
          if (row.vel5m != null) why.push(formatPct(row.vel5m) + " in 5m");
          logLocalCall("early", { mint: row.tok.address, chain: row.tok.network, symbol: row.tok.symbol, mc: row.tok.mc, fdv: row.tok.fdv, price: row.tok.price, pool: row.tok.pool,
            score: row.score != null ? Math.min(100, Math.round(row.score)) : null,
            reason: "Early Runner: passed the safety gates with strong 5m volume" + (why.length ? " (" + why.join(", ") + ")" : "") + "." });
          break;
        }
      }
    }
    return res;
  };
  const _fibCheckAlerts = fibCheckAlerts;
  fibCheckAlerts = function (row) {
    const before = JSON.stringify(fib.fired);
    const res = _fibCheckAlerts(row);
    try {
      const prev = JSON.parse(before || "{}");
      for (let i = 0; i < row.levels.length; i++) {
        const lv = row.levels[i];
        const key = row.id + ":" + lv.ratio;
        if (!prev[key] && fib.fired[key] && row.currentMc <= lv.mc) {
          const next = row.levels[i + 1];
          if (next && row.currentMc <= next.mc) continue;
          logLocalCall("fib", { mint: row.tok && row.tok.address, chain: row.tok && row.tok.network, symbol: row.tok && row.tok.symbol, mc: row.currentMc, pool: row.tok && row.tok.pool,
            reason: "Pulled back to the " + lv.label + " fib level at " + fmtMcShort(row.currentMc) + " MC (ATH " + fmtMcShort(row.athMc) + ")." });
        }
      }
    } catch { /* */ }
    return res;
  };
  const _checkCustomAlerts = checkCustomAlerts;
  checkCustomAlerts = function (tokens) {
    const before = Object.keys(state.firedAlerts).length;
    const res = _checkCustomAlerts(tokens);
    if (Object.keys(state.firedAlerts).length !== before) {
      for (const a of state.customAlerts) {
        if (!state.firedAlerts[a.id] || a._logged) continue;
        a._logged = true;
        const t = (tokens || []).find((x) => (x.network || "solana") + ":" + x.address === (a.chain || "solana") + ":" + a.address);
        logLocalCall("price", { mint: a.address, chain: a.chain, symbol: a.symbol, mc: t && t.mc, fdv: t && t.fdv, price: t && t.price,
          reason: "Your price alert: " + a.symbol + " went " + a.condition + " " + formatUsd(a.price) + "." });
      }
    }
    return res;
  };

  function startCallsFeature() {
    if (callLog.started) return;
    callLog.started = true;
    loadCallsServer();
    loadSmartChart();
    setInterval(() => { if (!document.hidden) refreshCallLive(); }, 5 * 60000);
    setInterval(() => { if (!document.hidden) loadCallsServer(); }, 10 * 60000);
    markVisit();
    setInterval(markVisit, 60000);
    document.addEventListener("visibilitychange", () => { if (document.hidden) saveJson(LS_LAST_VISIT, { at: Date.now() }); else refreshCallLive(); });
    window.addEventListener("pagehide", () => saveJson(LS_LAST_VISIT, { at: Date.now() }));
    renderAll();
  }
  const _init = init;
  init = function () {
    _init();
    startCallsFeature();
  };
  // app.js is deferred and may already have called init() before this file ran.
  if (document.readyState !== "loading") startCallsFeature();
})();

/* Whale buys: wrap after whale helpers exist (function declarations are hoisted). */
(function hookWhale() {
  if (typeof whaleTick !== "function") return;
  const _whaleTick = whaleTick;
  whaleTick = async function () {
    const before = typeof whale !== "undefined" ? new Set(whale.trades.keys()) : new Set();
    const res = await _whaleTick();
    try {
      for (const [k, w] of whale.trades) {
        if (before.has(k) || w.side === "sell") continue;
        if (new Date(w.t).getTime() <= Math.max(PAGE_START, Date.now() - 180000)) continue;
        logLocalCall("whale", { mint: w.address, chain: w.network, symbol: w.symbol, mc: w.mc, fdv: w.fdv, price: w.price, pool: w.pool, usd: w.usd,
          ts: new Date(w.t).getTime(),
          reason: "Whale buy of " + formatUsd(w.usd, "size") + " by " + shortCa(w.wallet || "") + (w.smart ? " (tracked smart wallet)" : "") + " in a trending pool." });
      }
    } catch { /* */ }
    return res;
  };
})();
