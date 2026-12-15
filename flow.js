/* WickHound Terminal — Options Flow tab (#flow).
   Unusual Whales-style view of free Yahoo Finance options-chain data built by
   tools/build_options_flow.py into data/options-flow.json. Snapshot data, not a
   live tape. Nothing here places trades.
   Note: the existing Solana "Flow" nav item keeps its own id; this tab uses the
   id "optflow" internally and the hash #flow. */
"use strict";

const OPTFLOW_JSON = "data/options-flow.json";
const optFlow = {
  data: null, err: null, at: null, loading: false,
  sortKey: "totalVolume", sortDir: -1,
  uSortKey: "premium", uSortDir: -1,
  typeFilter: "all", tickerFilter: "",
};

function onOptFlowView() { return isMobile() ? state.mobileTab === "optflow" : state.nav === "optflow"; }

async function loadOptFlow() {
  if (optFlow.loading) return;
  optFlow.loading = true;
  try {
    const d = await fetchJson(OPTFLOW_JSON, { cacheBust: true });
    optFlow.data = d; optFlow.err = null; optFlow.at = new Date();
  } catch (e) { optFlow.err = e.message; }
  optFlow.loading = false;
  if (onOptFlowView()) renderWorkspace();
}

function ofNum(v) { return v == null || !Number.isFinite(Number(v)) ? "—" : Math.round(Number(v)).toLocaleString("en-US"); }
function ofMoney(v) {
  if (v == null || !Number.isFinite(Number(v))) return "—";
  const n = Number(v);
  if (Math.abs(n) >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (Math.abs(n) >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (Math.abs(n) >= 1e3) return "$" + (n / 1e3).toFixed(0) + "K";
  return "$" + n.toFixed(0);
}
function ofRatio(v, d = 2) { return v == null || !Number.isFinite(Number(v)) ? "—" : Number(v).toFixed(d); }
function ofPct(v) { return v == null || !Number.isFinite(Number(v)) ? "—" : (Number(v) * 100).toFixed(0) + "%"; }
function ofExp(s) {
  try { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }); }
  catch { return s || "—"; }
}

function ofSortRows(rows, key, dir) {
  return rows.slice().sort((a, b) => {
    const x = a[key], y = b[key];
    if (typeof x === "string" || typeof y === "string") return dir * String(x ?? "").localeCompare(String(y ?? ""));
    const xn = x == null ? -Infinity : Number(x), yn = y == null ? -Infinity : Number(y);
    return dir * (xn - yn);
  });
}

function ofHeader(cols, sortKey, sortDir, onSort) {
  const tr = h("tr");
  for (const c of cols) {
    const active = c.key === sortKey;
    tr.append(h("th", {
      class: (c.num ? "num " : "") + "of-sort" + (active ? " active" : ""),
      title: c.title || "Sort by " + c.label,
      onclick: () => onSort(c.key),
    }, c.label + (active ? (sortDir < 0 ? " ▼" : " ▲") : "")));
  }
  return tr;
}

function ofTickerTable(d) {
  const cols = [
    { key: "ticker", label: "Ticker" },
    { key: "price", label: "Price", num: true },
    { key: "callVolume", label: "Call vol", num: true },
    { key: "putVolume", label: "Put vol", num: true },
    { key: "callVolumeVsAvg", label: "Call vol vs avg", num: true, title: "Today's call volume divided by the average of previous stored trading days" },
    { key: "pcVolumeRatio", label: "P/C vol", num: true, title: "Put volume / call volume" },
    { key: "callOI", label: "Call OI", num: true },
    { key: "putOI", label: "Put OI", num: true },
    { key: "pcOIRatio", label: "P/C OI", num: true },
    { key: "volumeOIRatio", label: "Vol/OI", num: true },
    { key: "avgIV", label: "Avg IV", num: true },
    { key: "callPremium", label: "Call premium", num: true },
    { key: "putPremium", label: "Put premium", num: true },
    { key: "totalVolume", label: "Total vol", num: true },
  ];
  const table = h("table", { class: "data static-rows of-table" });
  table.append(h("thead", {}, ofHeader(cols, optFlow.sortKey, optFlow.sortDir, (k) => {
    if (optFlow.sortKey === k) optFlow.sortDir *= -1;
    else { optFlow.sortKey = k; optFlow.sortDir = k === "ticker" ? 1 : -1; }
    renderWorkspace();
  })));
  const tb = h("tbody");
  const rows = ofSortRows((d.tickers || []).filter((r) => !r.error), optFlow.sortKey, optFlow.sortDir);
  const mag7 = new Set(["AAPL", "MSFT", "GOOGL", "AMZN", "META", "NVDA", "TSLA"]);
  for (const r of rows) {
    const vs = r.callVolumeVsAvg;
    tb.append(h("tr", { class: optFlow.tickerFilter === r.ticker ? "of-sel" : "", onclick: () => { optFlow.tickerFilter = optFlow.tickerFilter === r.ticker ? "" : r.ticker; renderWorkspace(); }, title: "Click to filter unusual contracts to " + r.ticker },
      h("td", {}, h("strong", { text: r.ticker }), mag7.has(r.ticker) ? h("span", { class: "chip of-mag", text: "Mag 7" }) : null),
      h("td", { class: "num", text: r.price == null ? "—" : "$" + Number(r.price).toFixed(2) }),
      h("td", { class: "num side-buy", text: ofNum(r.callVolume) }),
      h("td", { class: "num side-sell", text: ofNum(r.putVolume) }),
      h("td", { class: "num" + (vs != null && vs >= 1.5 ? " of-hot" : ""), text: vs == null ? "—" : ofRatio(vs) + "x", title: r.baselineDays ? r.baselineDays + " prior day(s), avg " + ofNum(r.callVolumeAvg) : "baseline builds from tomorrow" }),
      h("td", { class: "num" + (r.pcVolumeRatio != null ? (r.pcVolumeRatio > 1 ? " side-sell" : " side-buy") : ""), text: ofRatio(r.pcVolumeRatio) }),
      h("td", { class: "num", text: ofNum(r.callOI) }),
      h("td", { class: "num", text: ofNum(r.putOI) }),
      h("td", { class: "num", text: ofRatio(r.pcOIRatio) }),
      h("td", { class: "num", text: ofRatio(r.volumeOIRatio) }),
      h("td", { class: "num", text: ofPct(r.avgIV) }),
      h("td", { class: "num", text: ofMoney(r.callPremium) }),
      h("td", { class: "num", text: ofMoney(r.putPremium) }),
      h("td", { class: "num", text: ofNum(r.totalVolume) }),
    ));
  }
  table.append(tb);
  return h("div", { class: "table-scroll" }, table);
}

function ofUnusualTable(d) {
  const cols = [
    { key: "ticker", label: "Ticker" },
    { key: "type", label: "C/P" },
    { key: "strike", label: "Strike", num: true },
    { key: "expiry", label: "Expiry" },
    { key: "otmPct", label: "OTM %", num: true, title: "Positive = out of the money, negative = in the money" },
    { key: "volume", label: "Volume", num: true },
    { key: "openInterest", label: "OI", num: true },
    { key: "volOI", label: "Vol/OI", num: true },
    { key: "last", label: "Last", num: true },
    { key: "bid", label: "Bid", num: true },
    { key: "ask", label: "Ask", num: true },
    { key: "premium", label: "Est. premium", num: true },
    { key: "nearer", label: "Side" },
    { key: "iv", label: "IV", num: true },
  ];
  let list = (d.unusual || []).filter((c) => (optFlow.typeFilter === "all" || c.type === optFlow.typeFilter)
    && (!optFlow.tickerFilter || c.ticker === optFlow.tickerFilter));
  list = ofSortRows(list, optFlow.uSortKey, optFlow.uSortDir).slice(0, 75);
  const table = h("table", { class: "data static-rows of-table" });
  table.append(h("thead", {}, ofHeader(cols, optFlow.uSortKey, optFlow.uSortDir, (k) => {
    if (optFlow.uSortKey === k) optFlow.uSortDir *= -1;
    else { optFlow.uSortKey = k; optFlow.uSortDir = (k === "ticker" || k === "type" || k === "expiry") ? 1 : -1; }
    renderWorkspace();
  })));
  const tb = h("tbody");
  for (const c of list) {
    const isCall = c.type === "call";
    const sideCls = c.nearer === "ask" ? (isCall ? "side-buy" : "side-sell") : c.nearer === "bid" ? (isCall ? "side-sell" : "side-buy") : "";
    tb.append(h("tr", {},
      h("td", {}, h("strong", { text: c.ticker })),
      h("td", {}, h("span", { class: "chip " + (isCall ? "of-call" : "of-put"), text: isCall ? "CALL" : "PUT" })),
      h("td", { class: "num", text: c.strike == null ? "—" : String(c.strike) }),
      h("td", { text: ofExp(c.expiry) }),
      h("td", { class: "num", text: c.otmPct == null ? "—" : (c.otmPct >= 0 ? c.otmPct.toFixed(1) + "%" : c.otmPct.toFixed(1) + "% (ITM)") }),
      h("td", { class: "num", text: ofNum(c.volume) }),
      h("td", { class: "num", text: ofNum(c.openInterest) }),
      h("td", { class: "num", text: c.volOI == null ? (c.openInterest === 0 ? "new" : "—") : ofRatio(c.volOI, 1) + "x" }),
      h("td", { class: "num", text: c.last == null ? "—" : "$" + Number(c.last).toFixed(2) }),
      h("td", { class: "num", text: c.bid == null ? "—" : "$" + Number(c.bid).toFixed(2) }),
      h("td", { class: "num", text: c.ask == null ? "—" : "$" + Number(c.ask).toFixed(2) }),
      h("td", { class: "num", text: ofMoney(c.premium) }),
      h("td", { class: sideCls, text: c.read || "unknown", title: c.nearer === "unknown" ? "" : "last trade position in spread" }),
      h("td", { class: "num", text: ofPct(c.iv) }),
    ));
  }
  if (!list.length) tb.append(h("tr", {}, h("td", { colspan: String(cols.length), class: "empty", text: "No unusual contracts match this filter." })));
  table.append(tb);
  return h("div", { class: "table-scroll" }, table);
}

function renderOptFlow() {
  const wrap = h("div", { class: "stack of-page" });
  const d = optFlow.data;
  wrap.append(h("h1", { class: "page-head" }, "Options Flow ", h("span", { class: "pill snap", text: "Snapshot" })));
  wrap.append(h("p", { class: "page-lead", text: "Unusual Whales-style options activity for the Mag 7 plus your Webull \"Options\" watchlist: call and put volume, open interest, put/call ratios, and unusual contracts where volume is bigger than open interest. Free Yahoo Finance chain data; a snapshot, not a live tape." }));
  if (!d) {
    wrap.append(h("div", { class: "empty", text: optFlow.err ? "Could not load options flow: " + optFlow.err : "Loading options flow…" }));
    if (!optFlow.loading && !optFlow.at) loadOptFlow();
    return wrap;
  }
  const t = d.totals || {};
  const cards = h("div", { class: "calls-summary" });
  const card = (k, v, dd) => h("div", { class: "score-card" }, h("div", { class: "k", text: k }), h("div", { class: "v", text: v }), h("div", { class: "d", text: dd || "" }));
  const okN = (d.tickers || []).filter((r) => !r.error).length;
  cards.append(
    card("Last updated", d.asOfET || "—", optFlow.err ? "refresh failed: " + optFlow.err : "built from Yahoo Finance chains"),
    card("Call volume", ofNum(t.callVolume), okN + " tickers"),
    card("Put volume", ofNum(t.putVolume), "P/C volume " + ofRatio(t.pcVolumeRatio)),
    card("Unusual contracts", ofNum(t.unusualCount), "volume > OI and volume ≥ 500"),
  );
  wrap.append(cards);

  const p1 = h("section", { class: "panel" });
  p1.append(h("div", { class: "panel-head" }, h("h2", { text: "By ticker" }), h("span", { class: "panel-updated", text: "Updated " + (d.asOfET || "—") })));
  p1.append(h("div", { class: "panel-note", text: "Click a column to sort, click a row to filter the unusual list below. \"Call vol vs avg\" compares today's call volume with the average of previous stored trading days" + (d.baselineDaysAvailable ? " (" + d.baselineDaysAvailable + " so far)" : " (no prior days yet; it fills in from the next trading day)") + ". Volume counts only contracts that traded today." }));
  p1.append(ofTickerTable(d));
  wrap.append(p1);

  const p2 = h("section", { class: "panel" });
  p2.append(h("div", { class: "panel-head" }, h("h2", { text: "Top unusual contracts" }), h("span", { class: "panel-updated", text: "Updated " + (d.asOfET || "—") })));
  const tools = h("div", { class: "calls-tools of-tools" });
  const seg = h("div", { class: "seg" });
  for (const [k, lbl] of [["all", "All"], ["call", "Calls"], ["put", "Puts"]]) {
    seg.append(h("button", { type: "button", class: optFlow.typeFilter === k ? "active" : "", onclick: () => { optFlow.typeFilter = k; renderWorkspace(); } }, lbl));
  }
  tools.append(seg);
  if (optFlow.tickerFilter) tools.append(h("button", { type: "button", class: "link-btn", onclick: () => { optFlow.tickerFilter = ""; renderWorkspace(); } }, "Ticker: " + optFlow.tickerFilter + " ✕"));
  p2.append(tools);
  p2.append(h("div", { class: "panel-note", text: "Unusual = contract volume above its open interest, with at least 500 contracts. Est. premium = volume × mid price × 100. Side: last trade near the ask means buyers were aggressive (bullish for calls, bearish for puts); near the bid means sellers were aggressive. Based on the last trade only, so treat it as a hint." }));
  p2.append(ofUnusualTable(d));
  wrap.append(p2);
  if ((d.errors || []).length) wrap.append(h("p", { class: "panel-note", text: "No data this run for: " + d.errors.map((e) => e.ticker).join(", ") }));
  wrap.append(h("p", { class: "calls-note panel-note", text: "Limits: Yahoo quotes can be delayed about 15 minutes; open interest updates once a day (overnight); chains cover the nearest 4 expirations within 45 days. Not financial advice." }));
  return wrap;
}

(function hookOptFlow() {
  const ID = "optflow";
  const feedIdx = NAV.findIndex((n) => n.id === "feed");
  NAV.splice(feedIdx >= 0 ? feedIdx + 1 : 3, 0, { id: ID, label: "Options Flow", kind: "snap" });
  MOBILE_TABS.push({ id: ID, label: "Opt Flow" });

  const isFlowHash = () => (location.hash || "").replace(/^#/, "").split("/")[0] === "flow";
  const applyOptHash = () => { if (isFlowHash()) { state.nav = ID; state.mobileTab = ID; } };
  applyOptHash();
  window.addEventListener("hashchange", () => { applyOptHash(); renderAll(); });

  const _goNav = goNav;
  goNav = function (id) {
    if (id === ID) { state.nav = ID; state.mobileTab = ID; }
    else _goNav(id);
    if (id === ID) {
      if (location.hash !== "#flow") history.replaceState(null, "", "#flow");
      if (!optFlow.data) loadOptFlow();
    } else if (isFlowHash()) {
      history.replaceState(null, "", location.pathname + location.search);
    }
    if (id === ID) renderAll();
  };

  const _renderMobileTabs = renderMobileTabs;
  renderMobileTabs = function () {
    _renderMobileTabs();
    const nav = document.getElementById("mobile-tabs");
    [...nav.children].forEach((btn) => {
      if (btn.textContent === "Opt Flow") {
        btn.classList.toggle("active", state.mobileTab === ID);
        btn.onclick = () => goNav(ID);
      }
    });
  };

  const _renderWorkspace = renderWorkspace;
  renderWorkspace = function () {
    const view = isMobile() ? state.mobileTab : state.nav;
    if (view === ID) {
      const ws = document.getElementById("workspace");
      const scrollTop = ws.scrollTop;
      clear(ws);
      destroyChart();
      ws.append(renderOptFlow());
      ws.scrollTop = scrollTop;
      return;
    }
    _renderWorkspace();
  };

  function start() {
    loadOptFlow();
    setInterval(() => { if (!document.hidden) loadOptFlow(); }, 10 * 60000);
    if (isFlowHash()) renderAll();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
