"""Train a model from the terminal: the same training the Admin page runs (app/training.py).

Run from ml/:
  python scripts/train.py                          v1 with the default settings, saved to models/ (the committed fallback)
  python scripts/train.py --starlink exclude       try a setting
  python scripts/train.py --output /tmp/m.joblib   save somewhere else (report.json goes next to it)
"""
import argparse
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import training  # noqa: E402


def main():
    defaults = training.Settings()
    parser = argparse.ArgumentParser(description="Train the TRASH / NOT TRASH model on the frozen SATCAT snapshot")
    parser.add_argument("--version", default="v1", help="Model version stored in the model and report.json")
    parser.add_argument("--starlink", choices=["include", "exclude"], default=defaults.starlink)
    parser.add_argument("--blank-status", choices=["unknown", "trash"], default=defaults.blank_status,
                        help="Payloads with a blank status: unknown (not trained on) or trash")
    parser.add_argument("--trees", type=int, default=defaults.trees, help="50-500")
    parser.add_argument("--test-share", type=float, default=defaults.test_share, help="Share of launches in the test set, 0.1-0.3")
    parser.add_argument("--output", default=str(training.MODEL_FILE), help="Model file; report.json is written next to it")
    args = parser.parse_args()

    try:
        settings = training.Settings(args.starlink, args.blank_status, args.trees, args.test_share)
        artifact, report = training.train(settings, args.version, on_stage=lambda stage: print(f"  {stage}..."))
    except (ValueError, FileNotFoundError) as exc:
        parser.exit(1, f"Error: {exc}\n")
    training.save(artifact, report, args.output)

    counts, metrics = report["counts"], report["metrics"]
    print(f"\n{report['modelVersion']} on {report['snapshot']['file']}: trained on {counts['labeled']:,} "
          f"(trash {counts['trash']:,}, not trash {counts['notTrash']:,}), {counts['unknown']:,} unknown left out")
    print(f"Split: {report['split']} ({counts['train']:,} train / {counts['test']:,} test, {counts['testLaunches']:,} launches in test)")
    print(f"Balanced accuracy, split by launch:   {metrics['balancedAccuracy']:.3f}")
    print(f"  random split (leaky, comparison):   {metrics['randomSplitBalancedAccuracy']:.3f}")
    print(f"  without Starlink:                   {metrics['noStarlinkBalancedAccuracy']:.3f}")
    print(f"  baseline (most common label):       {metrics['baselineBalancedAccuracy']:.3f}")
    print(f"Trash recall by kind: {metrics['recallByKind']}")
    print(f"Confusion matrix (rows = catalog, columns = model; not trash, then trash): {metrics['confusionMatrix']}")
    print(f"Unknowns predicted trash: {report['unknowns']['predictedTrash']:,} of {report['unknowns']['count']:,}")
    print(f"\nSaved {args.output} and report.json next to it")


if __name__ == "__main__":
    main()
