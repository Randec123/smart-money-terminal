#!/usr/bin/env python3
"""Bar chart + table PNG of DEX volume by chain from data/chain-volume.json.
Usage: chain-volume-chart.py [--day YYYY-MM-DD | --partial] [--out PATH]
Default day: latest complete UTC day. --partial: current UTC day so far.
Prints the PNG path on the last line."""
import argparse, json, os, sys
import matplotlib; matplotlib.use("Agg")
import matplotlib.pyplot as plt
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "..", "data", "chain-volume.json")
ap = argparse.ArgumentParser(); ap.add_argument("--day"); ap.add_argument("--partial", action="store_true"); ap.add_argument("--out")
a = ap.parse_args()
d = json.load(open(DATA))
day = a.day or (d["partialDay"] if a.partial else d["latestCompleteDay"])
days = d["days"]; i = days.index(day)
partial = day == d.get("partialDay")
def fmt(v):
    return f"${v/1e9:.2f}B" if v >= 1e9 else f"${v/1e6:.1f}M"
tot, ptot = d["total"][i], d["total"][i-1]
rows = []
for c in d["chains"]:
    vs = d["volume"].get(c["id"]);
    if not vs or vs[i] is None: continue
    v, pv = vs[i] or 0, vs[i-1] or 0
    sh, psh = v/tot*100, (pv/ptot*100 if ptot else 0)
    rows.append((c["name"], v, sh, (v/pv-1)*100 if pv else None, sh-psh))
rows.sort(key=lambda r: -r[1])
hl = {"Robinhood Chain": "#22c55e", "Elysium": "#a855f7"}
fig, (ax, tx) = plt.subplots(1, 2, figsize=(13, 6.2), gridspec_kw={"width_ratios": [1.15, 1]})
fig.patch.set_facecolor("#0f172a")
names = [r[0] for r in rows][::-1]; vals = [r[1]/1e9 for r in rows][::-1]
cols = [hl.get(n, "#38bdf8") for n in names]
ax.barh(names, vals, color=cols); ax.set_facecolor("#0f172a")
for y, v in enumerate(vals): ax.text(v, y, f" {fmt(v*1e9)}", va="center", color="white", fontsize=9)
ax.tick_params(colors="white"); ax.set_xlabel("DEX volume ($B)", color="white")
for s in ax.spines.values(): s.set_color("#334155")
ax.set_xlim(0, max(vals)*1.25)
tx.axis("off")
cell = [[str(k+1), r[0], fmt(r[1]), f"{r[2]:.1f}%", "n/a" if r[3] is None else f"{r[3]:+.1f}%", f"{r[4]:+.2f}"] for k, r in enumerate(rows)]
t = tx.table(cellText=cell, colLabels=["#", "Chain", "Volume", "Share", "D/D", "Share Δ pp"], loc="center", cellLoc="center", colWidths=[0.06,0.27,0.17,0.14,0.15,0.18])
t.auto_set_font_size(False); t.set_fontsize(9.5); t.scale(1, 1.45)
for (r, c), cl in t.get_celld().items():
    cl.set_edgecolor("#334155"); cl.set_facecolor("#1e293b" if r else "#334155"); cl.get_text().set_color("white")
    if r and c in (4, 5):
        txt = cl.get_text().get_text()
        if txt.startswith("+"): cl.get_text().set_color("#4ade80")
        elif txt.startswith("-"): cl.get_text().set_color("#f87171")
    if r and cell[r-1][1] in hl and c == 1: cl.get_text().set_color(hl[cell[r-1][1]])
title = f"DEX volume by chain, {day} UTC{' (partial day so far)' if partial else ''}   All chains {fmt(tot)} ({(tot/ptot-1)*100:+.1f}% d/d)"
fig.suptitle(title, color="white", fontsize=13, weight="bold")
fig.text(0.5, 0.015, f"Source: DefiLlama free API, data as of {d['asOfET']}. Spot DEX only, no perps.", ha="center", color="#94a3b8", fontsize=8)
plt.tight_layout(rect=(0, 0.03, 1, 0.94))
out = a.out or os.path.join(HERE, "..", "data", "chain-charts", f"chain-volume-{day}{'-partial' if partial else ''}.png")
plt.savefig(out, dpi=130, facecolor=fig.get_facecolor()); print(os.path.abspath(out))
