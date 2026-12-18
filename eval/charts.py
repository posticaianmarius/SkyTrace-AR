"""Slide-ready charts (16:9 PNG, dark night-sky surface) from eval/results/results.json.

    pip install matplotlib
    python eval/charts.py      # -> eval/results/figures/*.png
"""
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch

ROOT = Path(__file__).resolve().parent
R = json.loads((ROOT / "results/results.json").read_text())
OUT = ROOT / "results/figures"
OUT.mkdir(parents=True, exist_ok=True)

SURFACE = "#15142e"
TEXT = "#efefef"
MUTED = "#9c9c9c"
GRID = "#2c2b4a"
BLUE, ORANGE, AQUA = "#338ced", "#e76624", "#00a888"  # validated on SURFACE
PX_PER_DEG = R["calibration"]["assumptions"]["pxPerDeg"]

plt.rcParams.update({
    "font.family": "DejaVu Sans", "font.size": 15, "text.color": TEXT,
    "axes.labelcolor": MUTED, "xtick.color": MUTED, "ytick.color": TEXT,
    "axes.edgecolor": GRID, "figure.facecolor": SURFACE, "axes.facecolor": SURFACE,
})


def fig(title, subtitle):
    f = plt.figure(figsize=(16, 9), dpi=120)
    f.text(0.05, 0.93, title, fontsize=30, weight="bold", color=TEXT, va="top")
    f.text(0.05, 0.855, subtitle, fontsize=16, color=MUTED, va="top")
    f.text(0.95, 0.03, "SkyTrace AR accuracy eval · 2026-12-18 · 6 sites", fontsize=11, color=MUTED, ha="right")
    return f


def clean(ax, grid_axis="x"):
    for s in ["top", "right", "left"]:
        ax.spines[s].set_visible(False)
    ax.spines["bottom"].set_color(GRID)
    ax.grid(axis=grid_axis, color=GRID, linewidth=1)
    ax.set_axisbelow(True)
    ax.tick_params(length=0)


def fmt(d):
    return f"{d:.3f}°" if d < 0.1 else f"{d:.2f}°" if d < 10 else f"{d:.1f}°"


def save(f, name):
    f.savefig(OUT / name, facecolor=SURFACE)
    plt.close(f)
    print(f"saved eval/results/figures/{name}")


# ------------------------------------------------------------ 1. error budget
sat = R["satellites"]
bodies = R["bodies"]
ac = R["aircraft"]["byLatency"][2]  # 10-20 s
cal = R["calibration"]
rows = [  # (label, median deg, group)
    ("Sun, Moon & planets (worst: Saturn)", max(b["median"] for b in bodies.values()), "math"),
    ("Satellites, fresh TLE (ISS, Hubble)", max(s["median"] for s in sat.values()), "math"),
    ("91 calibration stars", R["stars"]["above5deg"]["median"], "math"),
    ("Aircraft, predicted ahead (10–20 s late)", ac["deadReckoned"]["median"], "data"),
    ("Aircraft, NOT predicted (10–20 s late)", ac["noPrediction"]["median"], "data"),
    ("Phone, 2-tap calibration", cal["twoTaps"]["median"], "phone"),
    ("Phone, 1-tap calibration", cal["oneTap"]["median"], "phone"),
    ("Phone, no calibration", cal["uncalibrated"]["median"], "phone"),
    ("Satellite with 25-day-old TLE", R["tleAge"]["angle"]["median"], "data"),
]
colors = {"math": BLUE, "data": ORANGE, "phone": AQUA}
f = fig("Where the error comes from", "Median angular error on the sky, log scale. The sky math is hundreds of times more precise than the phone.")
ax = f.add_axes([0.33, 0.1, 0.62, 0.64])
y = list(range(len(rows)))[::-1]
ax.barh(y, [r[1] - 1e-4 for r in rows], height=0.62, color=[colors[r[2]] for r in rows], left=1e-4)
ax.set_xscale("log")
ax.set_xlim(1e-4, 40)
ax.set_yticks(y, [r[0] for r in rows], fontsize=15)
for yi, r in zip(y, rows):
    ax.text(r[1] * 1.15, yi, fmt(r[1]), va="center", fontsize=14, color=TEXT)
ax.set_xticks([1e-4, 1e-3, 1e-2, 0.1, 1, 10], ["0.0001°", "0.001°", "0.01°", "0.1°", "1°", "10°"])
for x, label in [(1 / PX_PER_DEG, "1 screen pixel"), (0.5, "Moon's width")]:
    ax.axvline(x, color=MUTED, linestyle=(0, (4, 4)), linewidth=1.5)
    ax.text(x, len(rows) - 0.35, label, color=MUTED, fontsize=12, ha="center")
clean(ax)
handles = [plt.Rectangle((0, 0), 1, 1, color=c) for c in colors.values()]
f.legend(handles, ["Sky math", "Live data age", "Phone sensors"], loc="upper left", bbox_to_anchor=(0.045, 0.82), ncol=3, frameon=False, fontsize=15, labelcolor=TEXT)
save(f, "01-error-budget.png")

# ------------------------------------------------------------ 2. calibration
modes = [("No calibration", cal["uncalibrated"]), ("1 tap", cal["oneTap"]), ("2 taps", cal["twoTaps"])]
a = cal["assumptions"]
f = fig("Calibration fixes the compass",
        f"Simulated phone ({a['trials']} sessions): compass off by σ={a['yawSigma']}°, lens FOV ±{int(a['fovSpread']*100)}%, finger tap σ={a['tapSigmaPx']} px. Real app calibration code.")
ax = f.add_axes([0.08, 0.12, 0.86, 0.66])
x = range(len(modes))
w = 0.36
ax.bar([i - w / 2 - 0.01 for i in x], [m[1]["median"] for m in modes], w, color=AQUA, label="Median (typical label)")
ax.bar([i + w / 2 + 0.01 for i in x], [m[1]["p90"] for m in modes], w, color=BLUE, label="90th percentile (bad case)")
for i, (_, s) in enumerate(modes):
    ax.text(i - w / 2 - 0.01, s["median"] + 0.2, fmt(s["median"]), ha="center", fontsize=17, weight="bold")
    ax.text(i + w / 2 + 0.01, s["p90"] + 0.2, fmt(s["p90"]), ha="center", fontsize=17)
ax.set_xticks(list(x), [m[0] for m in modes], fontsize=19)
ax.set_ylabel("Label error (degrees)")
ax.tick_params(axis="y", colors=MUTED)
gain = cal["uncalibrated"]["median"] / cal["twoTaps"]["median"]
ax.text(2, cal["uncalibrated"]["p90"] * 0.8, f"{gain:.1f}× smaller\ntypical error", ha="center", fontsize=20, color=TEXT, weight="bold")
clean(ax, "y")
ax.legend(loc="upper right", frameon=False, fontsize=14, labelcolor=TEXT, bbox_to_anchor=(1, 1.02))
save(f, "02-calibration.png")

# ------------------------------------------------------------ 3. aircraft latency
lat = R["aircraft"]["byLatency"]
air = R["aircraft"]
f = fig("Predicting where planes are now",
        f"Live ADS-B around Frankfurt: {air['aircraftUsed']} aircraft, {sum(b['deadReckoned']['n'] for b in lat):,} checks against the plane's real later position.")
ax = f.add_axes([0.08, 0.14, 0.74, 0.64])
xs = list(range(len(lat)))
none = [b["noPrediction"]["median"] for b in lat]
dr = [b["deadReckoned"]["median"] for b in lat]
ax.plot(xs, none, color=ORANGE, linewidth=2.5, marker="o", markersize=10, markeredgecolor=SURFACE, markeredgewidth=2)
ax.plot(xs, dr, color=AQUA, linewidth=2.5, marker="o", markersize=10, markeredgecolor=SURFACE, markeredgewidth=2)
ax.text(xs[-1] + 0.12, none[-1], f"Label at the old position\n{fmt(none[-1])}", va="center", fontsize=15, color=TEXT)
ax.text(xs[-1] + 0.12, dr[-1] + 0.12, f"Dead-reckoned (SkyTrace)\n{fmt(dr[-1])}", va="bottom", fontsize=15, color=TEXT)
for i in range(len(xs) - 1):
    ax.text(xs[i], none[i] + 0.12, fmt(none[i]), ha="center", fontsize=13, color=MUTED)
ax.set_xticks(xs, [b["latency"] for b in lat], fontsize=16)
ax.set_xlabel("How old the position data is", fontsize=15, labelpad=12)
ax.set_ylabel("Median label error (degrees)")
ax.tick_params(axis="y", colors=MUTED)
ax.set_xlim(-0.3, len(xs) - 0.3)
ax.set_ylim(0, max(none) * 1.15)
clean(ax, "y")
save(f, "03-aircraft-prediction.png")

# ------------------------------------------------------------ 4. key numbers
f = fig("Accuracy at a glance", "Median errors from the SkyTrace eval set (degrees on the sky; the Moon is 0.5° wide)")
tiles = [
    ("≤ 0.005°", "Sky math", "Satellites, Sun, Moon, planets & 91 stars\nvs NASA/JPL Horizons and astropy", BLUE),
    (f"{fmt(ac['noPrediction']['median'])} → {fmt(ac['deadReckoned']['median'])}", "Aircraft", "Dead-reckoning hides the\n10–20 s ADS-B delay", ORANGE),
    (f"{cal['uncalibrated']['median']:.1f}° → {cal['twoTaps']['median']:.1f}°", "Phone compass", "2-tap calibration, simulated\n(biggest error source)", AQUA),
    (f"{R['tleAge']['angle']['median']:.1f}°", "Stale TLE", "ISS with 25-day-old orbit data:\nwhy we refresh every 3 h", ORANGE),
]
for i, (big, head, sub, c) in enumerate(tiles):
    x0 = 0.05 + (i % 2) * 0.46
    y0 = 0.45 - (i // 2) * 0.36
    f.patches.append(FancyBboxPatch((x0, y0), 0.44, 0.32, boxstyle="round,pad=0,rounding_size=0.015",
                                    transform=f.transFigure, facecolor="#1f1e3d", edgecolor=GRID))
    f.patches.append(FancyBboxPatch((x0, y0), 0.008, 0.32, boxstyle="square,pad=0", transform=f.transFigure, facecolor=c))
    f.text(x0 + 0.035, y0 + 0.25, head.upper(), fontsize=15, color=MUTED, weight="bold", va="center")
    f.text(x0 + 0.035, y0 + 0.155, big, fontsize=42, color=TEXT, weight="bold", va="center")
    f.text(x0 + 0.035, y0 + 0.055, sub, fontsize=14, color=MUTED, va="center", linespacing=1.4)
save(f, "04-key-numbers.png")
