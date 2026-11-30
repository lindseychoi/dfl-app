"""Model-report figures (04-08), in the same light style and palette as the EDA figures (01-03).

Series colors are the reference palette's first three categorical slots, validated all-pairs for color
vision deficiency (scripts/validate_palette.js in the dataviz skill): random forest blue, Naive Bayes orange,
logistic regression aqua, the same in every figure. Naive Bayes without period stays out of the curves, where
it overlaps Naive Bayes; it is in figure 04 and the tables. Every figure with two or more series has a legend
and value labels, so identity never depends on color alone.
"""
import matplotlib

matplotlib.use("Agg")  # write files only, no window
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.colors import LinearSegmentedColormap, to_rgb
from sklearn.metrics import precision_recall_curve, roc_curve

SURFACE = "#fcfcfb"
INK = "#0b0b0b"
INK_2 = "#52514e"
GRID = "#e4e3df"
NEUTRAL = "#8a8984"
LIGHT_NEUTRAL = "#c3c2b7"
SERIES = {"random_forest": "#2a78d6", "naive_bayes": "#eb6834", "logistic_regression": "#1baf7a"}
SEQUENTIAL = ["#cde2fb", "#86b6ef", "#3987e5", "#256abf", "#104281"]
CURVE_MODELS = ["random_forest", "logistic_regression", "naive_bayes"]
BAR = 0.3  # bar thickness in category units, about 24 px at 1x for these figure sizes

KIND_LABELS = {"debris": "Debris", "rocketBody": "Rocket bodies", "deadPayload": "Dead payloads",
               "workingPayload": "Working payloads"}


def style():
    plt.rcParams.update({
        "figure.facecolor": SURFACE, "axes.facecolor": SURFACE, "savefig.facecolor": SURFACE,
        "text.color": INK, "axes.labelcolor": INK_2, "xtick.color": INK_2, "ytick.color": INK_2,
        "axes.edgecolor": GRID, "axes.grid": True, "grid.color": GRID, "grid.linewidth": 1,
        "axes.axisbelow": True, "axes.spines.top": False, "axes.spines.right": False,
        "font.size": 10, "axes.titlesize": 11, "axes.titleweight": "bold", "axes.titlelocation": "left",
        "legend.frameon": False, "lines.solid_capstyle": "round", "lines.solid_joinstyle": "round",
    })


def subtitle(ax, text):
    ax.text(0, 1.02, text, transform=ax.transAxes, fontsize=9, color=INK_2, va="bottom")


def bottom_legend(ax):
    """A one-row legend under the x-axis label, clear of the bars."""
    ax.legend(loc="upper left", bbox_to_anchor=(0, -0.2), ncol=3, fontsize=9, labelcolor=INK_2, borderaxespad=0)


def model_comparison(comparison, out):
    """Grouped CV (the honest estimate) next to random-split CV balanced accuracy for each model."""
    keys = ["random_forest", "logistic_regression", "naive_bayes", "naive_bayes_no_period", "baseline"]
    fig, ax = plt.subplots(figsize=(9, 5.8))
    y = np.arange(len(keys))[::-1]
    # Neutrals, not series colors: these bars are split methods, and blue already means the random forest.
    for offset, cv, color, name in ((BAR / 2 + 0.02, "groupedCv", INK_2, "Grouped by launch"),
                                    (-BAR / 2 - 0.02, "randomCv", LIGHT_NEUTRAL, "Random split")):
        means = [comparison[k][cv]["balancedAccuracy"]["mean"] for k in keys]
        stds = [comparison[k][cv]["balancedAccuracy"]["std"] for k in keys]
        ax.barh(y + offset, means, height=BAR, color=color, label=name, edgecolor=SURFACE, linewidth=1)
        ax.errorbar(means, y + offset, xerr=stds, fmt="none", ecolor=INK_2, elinewidth=1, capsize=2)
        for value, std, pos in zip(means, stds, y + offset):
            ax.text(value + std + 0.012, pos, f"{value:.3f}", va="center", fontsize=9, color=INK)
    ax.axvline(0.5, color=INK_2, linewidth=1)
    ax.text(0.51, y[0] + 0.52, "Chance (0.5)", fontsize=9, color=INK_2, va="center")
    ax.set_ylim(y[-1] - 0.6, y[0] + 0.7)
    ax.set_yticks(y, [comparison[k]["label"] for k in keys])
    ax.grid(axis="y", visible=False)
    ax.set_xlim(0, 1.08)
    ax.set_xticks(np.linspace(0, 1, 6))
    ax.set_xlabel("Balanced accuracy, mean of 5 folds (bars: ±1 standard deviation)")
    ax.set_title("Model comparison: cross-validation on the training split", pad=22)
    subtitle(ax, "Grouped by launch is the estimate to quote (the forest's is nested). Random split is shown only "
                 "for comparison.")
    bottom_legend(ax)
    fig.tight_layout()
    fig.savefig(out / "04_model_comparison.png", dpi=200)
    plt.close(fig)


def confusion(matrix, out):
    """Random forest on the test set; cells shaded by share of the actual class."""
    matrix = np.array(matrix)
    shares = matrix / matrix.sum(axis=1, keepdims=True)
    cmap = LinearSegmentedColormap.from_list("seq", SEQUENTIAL)
    fig, ax = plt.subplots(figsize=(6.4, 5.2))
    ax.imshow(shares, cmap=cmap, vmin=0, vmax=1)
    names = ["Not trash", "Trash"]
    for i in range(2):
        for j in range(2):
            r, g, b = to_rgb(cmap(shares[i, j]))
            ink = "#ffffff" if 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5 else INK
            ax.text(j, i, f"{matrix[i, j]:,}\n{shares[i, j]:.1%} of actual {names[i].lower()}",
                    ha="center", va="center", color=ink, fontsize=10)
    ax.set_xticks([0, 1], [f"Predicted {n.lower()}" for n in names])
    ax.set_yticks([0, 1], [f"Actual {n.lower()}" for n in names])
    ax.grid(False)
    for spine in ax.spines.values():
        spine.set_visible(False)
    ax.tick_params(length=0)
    ax.set_title("Random forest: confusion matrix (test set)", pad=22)
    subtitle(ax, f"{matrix.sum():,} held-out objects from launches the model never saw")
    fig.tight_layout()
    fig.savefig(out / "05_confusion_matrix.png", dpi=200)
    plt.close(fig)


def curves(comparison, y_test, test_p, out):
    """ROC and precision-recall curves on the test set; trash is the positive class."""
    fig, (roc_ax, pr_ax) = plt.subplots(1, 2, figsize=(12, 5.4))
    prevalence = float(np.mean(y_test))
    roc_ax.plot([0, 1], [0, 1], color=NEUTRAL, linewidth=1, label="Baseline (AUC 0.50)")
    pr_ax.axhline(prevalence, color=NEUTRAL, linewidth=1, label=f"Baseline ({prevalence:.2f}, the trash share)")
    for key in CURVE_MODELS:
        label, test = comparison[key]["label"], comparison[key]["test"]
        fpr, tpr, _ = roc_curve(y_test, test_p[key])
        precision, recall, _ = precision_recall_curve(y_test, test_p[key])
        roc_ax.plot(fpr, tpr, color=SERIES[key], linewidth=2, label=f"{label} (AUC {test['rocAuc']:.3f})")
        pr_ax.plot(recall, precision, color=SERIES[key], linewidth=2, label=f"{label} (AP {test['prAuc']:.3f})")
    roc_ax.set(xlim=(0, 1), ylim=(0, 1.01), xlabel="False alarm rate (not trash called trash)",
               ylabel="Trash recall")
    roc_ax.set_title("ROC curve (test set)")
    pr_ax.set(xlim=(0, 1), ylim=(0, 1.01), xlabel="Trash recall", ylabel="Trash precision")
    pr_ax.set_title("Precision-recall curve (test set)")
    for ax in (roc_ax, pr_ax):
        ax.legend(loc="lower right" if ax is roc_ax else "lower left", fontsize=9, labelcolor=INK_2)
        ax.set_aspect("equal")
    fig.tight_layout(w_pad=3)
    fig.savefig(out / "06_roc_pr_curves.png", dpi=200)
    plt.close(fig)


def importance(permuted, out):
    """Permutation importance of the random forest on the test set (a single series, so no legend)."""
    items = sorted(permuted.items(), key=lambda kv: kv[1]["mean"])
    names = [name.capitalize() for name, _ in items]
    means = [v["mean"] for _, v in items]
    stds = [v["std"] for _, v in items]
    fig, ax = plt.subplots(figsize=(8, 3.8))
    y = np.arange(len(items))
    ax.barh(y, means, height=BAR * 1.6, color=SERIES["random_forest"])
    ax.errorbar(means, y, xerr=stds, fmt="none", ecolor=INK_2, elinewidth=1, capsize=2)
    for value, std, pos in zip(means, stds, y):
        ax.text(value + std + max(means) * 0.015, pos, f"{value:.3f}", va="center", fontsize=9, color=INK)
    ax.set_yticks(y, names)
    ax.grid(axis="y", visible=False)
    ax.set_xlim(0, max(m + s for m, s in zip(means, stds)) * 1.18)
    ax.set_xlabel("Drop in balanced accuracy when the feature is shuffled (10 repeats, ±1 SD)")
    ax.set_title("Random forest: what the model leans on (test set)", pad=22)
    subtitle(ax, "Not causal. Period is set by perigee and apogee, so these three share credit.")
    fig.tight_layout()
    fig.savefig(out / "07_feature_importance.png", dpi=200)
    plt.close(fig)


def by_kind(comparison, out, note):
    """Share of each kind called correctly by each comparison model on the test set."""
    rf = comparison["random_forest"]["correctByKind"]
    kinds = [k for k in KIND_LABELS if k in rf]
    fig, ax = plt.subplots(figsize=(9, 6))
    y = np.arange(len(kinds))[::-1]
    thin = BAR * 0.8
    for offset, key in ((thin + 0.03, "random_forest"), (0, "logistic_regression"), (-thin - 0.03, "naive_bayes")):
        data = comparison[key]["correctByKind"]
        values = [data[k]["share"] for k in kinds]
        ax.barh(y + offset, values, height=thin, color=SERIES[key], label=comparison[key]["label"],
                edgecolor=SURFACE, linewidth=1)
        for value, pos in zip(values, y + offset):
            ax.text(value + 0.01, pos, f"{value:.0%}", va="center", fontsize=9, color=INK)
    ax.set_yticks(y, [f"{KIND_LABELS[k]}\n(n = {rf[k]['rows']:,})" for k in kinds])
    ax.grid(axis="y", visible=False)
    ax.set_xlim(0, 1.1)
    ax.set_xticks(np.linspace(0, 1, 6), [f"{t:.0%}" for t in np.linspace(0, 1, 6)])
    ax.set_xlabel("Trash kinds count as correct when called trash; working payloads when called not trash")
    ax.set_title("Which objects each model gets right (test set)", pad=22)
    subtitle(ax, note)
    bottom_legend(ax)
    fig.tight_layout()
    fig.savefig(out / "08_correct_by_kind.png", dpi=200)
    plt.close(fig)


def debris_note(test):
    """Says when one breakup dominates the test set's debris, since it then drives the debris bar."""
    debris = test[test["kind"] == "debris"]
    if debris.empty:
        return "Held-out launches only."
    group, rows = next(iter(debris["launch_group"].value_counts().items()))
    if rows / len(debris) < 0.5:
        return "Held-out launches only."
    # A launch group holds pieces of the payload and its rocket, so name it after its most common piece.
    name = debris.loc[debris["launch_group"] == group, "OBJECT_NAME"].mode().iloc[0].removesuffix(" DEB")
    return f"Held-out launches only. {rows:,} of the {len(debris):,} debris pieces come from one breakup ({name})."


def render_all(comparison, test, test_p, permuted, out):
    style()
    model_comparison(comparison, out)
    confusion(comparison["random_forest"]["test"]["confusionMatrix"], out)
    curves(comparison, test["is_trash"].to_numpy(), test_p, out)
    importance(permuted, out)
    by_kind(comparison, out, debris_note(test))
