"""The EDA figures show every object in the training population."""
from matplotlib.axes import Axes

from scripts import explore_catalog
from training.dataset import FEATURES, load_training_set


def test_every_histogram_panel_counts_every_object(tmp_path, monkeypatch):
    totals = []
    original = Axes.hist

    def counting(ax, *args, **kwargs):
        result = original(ax, *args, **kwargs)
        totals.append(int(round(result[0][-1].sum())))  # stacked: the last layer is the running total
        return result

    monkeypatch.setattr(Axes, "hist", counting)
    data = load_training_set()
    explore_catalog.histograms(data, tmp_path)
    assert totals == [len(data)] * len(FEATURES)
