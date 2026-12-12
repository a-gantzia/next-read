"""Bar chart of offline results for the README."""

import json
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

report = json.loads(Path(sys.argv[1] if len(sys.argv) > 1 else "reports/metrics.json").read_text())
res = report["results"]
names = ["popularity", "item_knn", "ease", "ease_sparse"]
labels = ["Most popular", "Item kNN", "EASE", "EASE, 60 links\n(shipped)"]
vals = [res[n]["recall@20"] * 100 for n in names]
colors = ["#b9b1a8", "#d8a586", "#b5562e", "#7a3418"]

fig, ax = plt.subplots(figsize=(7, 3.6))
bars = ax.bar(labels, vals, color=colors)
ax.bar_label(bars, fmt="%.1f%%", padding=3)
ax.set_ylabel("Recall@20 (%)")
ax.set_title(f"Hidden favourites found in the top 20, {report['held_out_users']:,} unseen readers")
ax.set_ylim(0, max(vals) * 1.2)
for side in ("top", "right"):
    ax.spines[side].set_visible(False)
fig.tight_layout()
fig.savefig("reports/recall.png", dpi=150)
