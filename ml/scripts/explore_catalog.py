"""Exploratory data analysis for the SATCAT training set: histograms, box plots, scatter plots.

Uses the same population as the data report and the model (in Earth orbit, not decayed, labeled trash /
not trash under shared/trash-definition.json, all four orbital measurements present), loaded by
training/dataset.py, and writes three PNGs.

Run (from ml/):  python -m scripts.explore_catalog data/satcat-2026-11-03.csv [--out DIR]
Needs matplotlib (requirements-dev.txt). Figures go to ../resources/figures by default.
"""
import argparse
import math
from pathlib import Path

import matplotlib

matplotlib.use("Agg")  # write files only, no window
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.lines import Line2D
from matplotlib.ticker import FuncFormatter, NullFormatter

from training.dataset import FEATURES, REPO, load_training_set

DEFAULT_OUT = REPO / "resources" / "figures"

TITLES = {
    "PERIGEE": "Perigee altitude (km)",
    "APOGEE": "Apogee altitude (km)",
    "INCLINATION": "Inclination (degrees)",
    "PERIOD": "Orbital period (minutes)",
}
# Right-skewed by several orders of magnitude, so shown on a log axis.
LOG_FEATURES = {"PERIGEE", "APOGEE", "PERIOD"}

# Reference palette, light mode: categorical slots 1 and 2 (validated all-pairs) plus neutral inks.
SURFACE = "#fcfcfb"
INK = "#0b0b0b"
INK_2 = "#52514e"
GRID = "#e4e3df"
NEUTRAL = "#8a8984"
NOT_TRASH = "#2a78d6"
TRASH = "#eb6834"
CLASS_COLORS = {"not trash": NOT_TRASH, "trash": TRASH}


def style():
    plt.rcParams.update({
        "figure.facecolor": SURFACE, "axes.facecolor": SURFACE, "savefig.facecolor": SURFACE,
        "text.color": INK, "axes.labelcolor": INK_2, "xtick.color": INK_2, "ytick.color": INK_2,
        "axes.edgecolor": GRID, "axes.grid": True, "grid.color": GRID, "grid.linewidth": 1,
        "axes.axisbelow": True, "axes.spines.top": False, "axes.spines.right": False,
        "font.size": 10, "axes.titlesize": 11, "axes.titleweight": "bold", "axes.titlelocation": "left",
        "legend.frameon": False,
    })


def plain_number(value, _pos=None):
    return f"{value:,.0f}"


def style_axis(ax, feature, axis="x"):
    """Log scale with plain-number ticks for the skewed features."""
    if feature not in LOG_FEATURES:
        return
    getattr(ax, f"set_{axis}scale")("log")
    target = ax.xaxis if axis == "x" else ax.yaxis
    target.set_major_formatter(FuncFormatter(plain_number))
    target.set_minor_formatter(NullFormatter())


def class_legend(fig, data, extra=()):
    counts = data["label"].value_counts()
    handles = [
        Line2D([], [], marker="s", linestyle="", markersize=9, color=CLASS_COLORS[name],
               label=f"{name.capitalize()} (n = {counts[name]:,})")
        for name in ("not trash", "trash")
    ]
    fig.legend(handles=[*handles, *extra], loc="upper left", ncol=3, bbox_to_anchor=(0.01, 1.0),
               fontsize=10, labelcolor=INK_2, handletextpad=0.3, columnspacing=1.6)


def note(ax, text, xy, xytext, ha="left"):
    ax.annotate(text, xy=xy, xytext=xytext, fontsize=9, color=INK_2, ha=ha, va="center",
                arrowprops={"arrowstyle": "-", "color": INK_2, "linewidth": 1, "shrinkA": 2, "shrinkB": 2})


def histograms(data, out):
    """Frequency of each feature, stacked by class so the bar height is the overall count."""
    fig, axes = plt.subplots(2, 2, figsize=(11, 7.4))
    for ax, feature in zip(axes.flat, FEATURES):
        values = data[feature]
        if feature in LOG_FEATURES:
            bins = np.logspace(np.log10(values.min()), np.log10(values.max()), 50)
            # logspace can land a hair inside the extremes, which would silently drop those objects.
            bins[0], bins[-1] = values.min(), values.max()
        else:
            # 2-degree bins up to 150 degrees, or further if a later catalog has steeper retrograde orbits.
            bins = np.arange(0, max(150, 2 * math.ceil(values.max() / 2)) + 2, 2)
        groups = [data.loc[data["label"] == name, feature] for name in ("not trash", "trash")]
        counts, _, _ = ax.hist(groups, bins=bins, stacked=True, color=[NOT_TRASH, TRASH],
                               edgecolor=SURFACE, linewidth=0.6)
        plotted = int(round(counts[-1].sum()))  # stacked: the last layer holds the running total
        if plotted != len(data):
            raise ValueError(f"{feature} histogram shows {plotted:,} of {len(data):,} objects")
        style_axis(ax, feature)
        ax.set_title(TITLES[feature])
        ax.set_ylabel("Objects")
        ax.yaxis.set_major_formatter(FuncFormatter(plain_number))
        ax.margins(x=0.01)

    # Selective labels for features whose structure is not obvious from the shape alone.
    note(axes[1, 0], "Starlink (53°)", xy=(52, 4700), xytext=(8, 4700))
    note(axes[1, 1], "Geostationary belt\n(about 1,436 min)", xy=(1436, 200), xytext=(2200, 1300))
    fig.tight_layout(rect=(0, 0, 1, 0.94), h_pad=2.2, w_pad=2.2)
    class_legend(fig, data)
    fig.savefig(out / "01_histograms.png", dpi=200)
    plt.close(fig)


def box_stats(data):
    """Tukey rule (1.5 x IQR) outlier counts for all objects and per class."""
    rows = {}
    for feature in FEATURES:
        for name, subset in (("all", data), ("not trash", data[data["label"] == "not trash"]), ("trash", data[data["label"] == "trash"])):
            q1, q3 = subset[feature].quantile([0.25, 0.75])
            fence = 1.5 * (q3 - q1)
            outside = (subset[feature] < q1 - fence) | (subset[feature] > q3 + fence)
            rows[(feature, name)] = int(outside.sum())
    return rows


def boxplots(data, out, outliers):
    """One panel per feature (the scales differ too much to share an axis), boxes for all / each class."""
    fig, axes = plt.subplots(1, 4, figsize=(13, 5.6))
    groups = [("All", data, NEUTRAL, "all"),
              ("Not trash", data[data["label"] == "not trash"], NOT_TRASH, "not trash"),
              ("Trash", data[data["label"] == "trash"], TRASH, "trash")]
    for ax, feature in zip(axes, FEATURES):
        parts = ax.boxplot(
            [g[feature] for _, g, _, _ in groups], widths=0.5, patch_artist=True, whis=1.5,
            flierprops={"marker": "o", "markersize": 2.5, "markeredgewidth": 0, "alpha": 0.3},
            medianprops={"color": INK, "linewidth": 2}, whiskerprops={"linewidth": 1.5}, capprops={"linewidth": 1.5},
        )
        for box, cap_pair, whisker_pair, flier, (_, _, color, _) in zip(
                parts["boxes"], zip(*[iter(parts["caps"])] * 2), zip(*[iter(parts["whiskers"])] * 2),
                parts["fliers"], groups):
            box.set(facecolor=color, alpha=0.35, edgecolor=color, linewidth=1.5)
            for line in (*cap_pair, *whisker_pair):
                line.set_color(color)
            flier.set_markerfacecolor(color)
        ax.set_xticks(range(1, 4), [name for name, *_ in groups])
        ax.grid(axis="x", visible=False)
        style_axis(ax, feature, axis="y")
        ax.set_title(TITLES[feature].replace(" altitude", ""), pad=20)
        n_out = outliers[(feature, "all")]
        ax.text(0, 1.015, f"{n_out:,} outliers ({n_out / len(data):.0%} of all objects)", transform=ax.transAxes,
                fontsize=9, color=INK_2, va="bottom")
    fig.tight_layout(rect=(0, 0, 1, 0.94), w_pad=1.8)
    class_legend(fig, data, extra=[Line2D([], [], marker="o", linestyle="", markersize=4, color=NEUTRAL,
                                          label="Dots beyond the whiskers: outliers (1.5 × IQR)")])
    fig.savefig(out / "02_boxplots.png", dpi=200)
    plt.close(fig)


def scatterplots(data, out):
    """Two views of orbit shape and orbit family. Points are shuffled so neither class is always on top."""
    rng = np.random.default_rng(0)
    shuffled = data.iloc[rng.permutation(len(data))]
    colors = shuffled["label"].map(CLASS_COLORS)
    fig, (left, right) = plt.subplots(1, 2, figsize=(13, 6.2))

    low, high = data["PERIGEE"].min(), data["APOGEE"].max()
    left.plot([low, high], [low, high], color=INK_2, linewidth=1, zorder=1)  # under the points
    left.scatter(shuffled["PERIGEE"], shuffled["APOGEE"], s=5, c=colors, alpha=0.3, linewidths=0,
                 rasterized=True, zorder=2)
    style_axis(left, "APOGEE", axis="y")
    style_axis(left, "PERIGEE", axis="x")
    left.set_xlim(low * 0.9, data["PERIGEE"].max() * 1.3)
    left.set_xlabel("Perigee altitude (km)")
    left.set_ylabel("Apogee altitude (km)")
    left.set_title("Orbit shape: perigee vs. apogee")
    # Both labels sit in the empty region below the line, where apogee < perigee is impossible.
    note(left, "Apogee = perigee\n(circular orbits)", xy=(1000, 1000), xytext=(2500, 200))
    note(left, "Geostationary belt", xy=(35786, 35800), xytext=(12000, 1500))

    right.scatter(shuffled["INCLINATION"], shuffled["PERIOD"], s=5, c=colors, alpha=0.3, linewidths=0, rasterized=True)
    style_axis(right, "PERIOD", axis="y")
    right.set_xlabel("Inclination (degrees)")
    right.set_ylabel("Orbital period (minutes)")
    right.set_title("Orbit family: inclination vs. period")
    right.set_xlim(0, 150)
    note(right, "Geostationary belt", xy=(3, 1436), xytext=(25, 6000))
    note(right, "Sun-synchronous\n(about 98°)", xy=(98, 100), xytext=(100, 450))

    fig.tight_layout(rect=(0, 0, 1, 0.94), w_pad=2.5)
    class_legend(fig, data)
    fig.savefig(out / "03_scatter.png", dpi=200)
    plt.close(fig)


def print_summary(data, outliers):
    print(f"Training candidates: {len(data):,}")
    print(data["label"].value_counts().to_string())
    stats = data[FEATURES].describe(percentiles=[0.25, 0.5, 0.75]).T
    stats["skew"] = data[FEATURES].skew()
    print("\nDescriptive statistics\n" + stats.round(2).to_string())
    print("\nOutliers by the 1.5 x IQR rule (count, % of the group)")
    sizes = {"all": len(data), **data["label"].value_counts().to_dict()}
    for feature in FEATURES:
        cells = "   ".join(f"{name}: {outliers[(feature, name)]:>5,} ({outliers[(feature, name)] / sizes[name]:>4.0%})"
                           for name in ("all", "not trash", "trash"))
        print(f"  {feature:<12} {cells}")
    logged = np.log10(data[FEATURES])
    print("\nCorrelation of log10 values\n" + logged.corr().round(2).to_string())


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("csv", type=Path, help="CelesTrak SATCAT CSV, e.g. data/satcat-2026-11-03.csv")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help=f"output folder (default: {DEFAULT_OUT})")
    args = parser.parse_args()

    data = load_training_set(args.csv)
    args.out.mkdir(parents=True, exist_ok=True)
    style()
    outliers = box_stats(data)
    histograms(data, args.out)
    boxplots(data, args.out, outliers)
    scatterplots(data, args.out)
    print_summary(data, outliers)
    print(f"\nWrote 3 figures to {args.out}")


if __name__ == "__main__":
    main()
