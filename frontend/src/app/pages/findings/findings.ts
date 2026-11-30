import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { ModelReport } from '../../models/ml.model';
import { MlService } from '../../services/ml.service';

/** Names for report.json's recall-by-kind keys, in the order the trash rule lists them. */
const KINDS: Record<string, string> = {
  debris: 'Debris',
  rocketBody: 'Rocket bodies',
  deadPayload: 'Dead satellites',
  blankStatusPayload: 'Blank-status payloads',
};

/** The model's inputs, as people say them. */
const FEATURES: Record<string, string> = {
  PERIGEE: 'Perigee',
  APOGEE: 'Apogee',
  INCLINATION: 'Inclination',
  PERIOD: 'Period',
};

const pct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;

/** How well the model works. Every number comes from the live model's report.json (GET /report). */
@Component({
  selector: 'app-findings',
  template: `
    @if (report(); as r) {
      <header>
        <div>
          <span class="eyebrow">Findings · Model {{ r.modelVersion }}</span>
          <h1>{{ headline() }}</h1>
        </div>
        <p class="dim meta">
          Trained {{ date(r.trainedAt) }} · {{ r.snapshot.source }} {{ r.snapshot.file }} ·
          {{ r.counts.labeled.toLocaleString() }} labeled objects
        </p>
      </header>
      <p class="muted lede">
        A random forest that sees only perigee, apogee, inclination and period, scored on
        {{ r.counts.test.toLocaleString() }} objects from {{ r.counts.testLaunches.toLocaleString() }} launches it never
        saw in training. "Trash" means {{ r.definition.toLowerCase() }}.
      </p>

      <div class="tiles">
        <div class="panel tile">
          <span class="muted"><span class="tip" tabindex="0" [attr.data-tip]="tips.balanced">Balanced accuracy</span></span>
          <span class="value">{{ r.metrics.balancedAccuracy.toFixed(3) }}</span>
          <span class="dim">vs {{ r.metrics.baselineBalancedAccuracy.toFixed(3) }} for always guessing the same answer</span>
        </div>
        <div class="panel tile">
          <span class="muted"><span class="tip" tabindex="0" [attr.data-tip]="tips.trashRecall">Trash recall</span></span>
          <span class="value">{{ pct(r.metrics.trashRecall) }}</span>
          <span class="dim">{{ caught().toLocaleString() }} of {{ trashTested().toLocaleString() }} trash objects caught</span>
        </div>
        <div class="panel tile">
          <span class="muted"><span class="tip" tabindex="0" [attr.data-tip]="tips.notTrashRecall">Not-trash recall</span></span>
          <span class="value">{{ pct(r.metrics.notTrashRecall) }}</span>
          <span class="dim">{{ falseAlarms().toLocaleString() }} working objects called trash</span>
        </div>
        <div class="panel tile">
          <span class="muted"><span class="tip" tabindex="0" [attr.data-tip]="tips.randomSplit">Random-split score</span></span>
          <span class="value">{{ r.metrics.randomSplitBalancedAccuracy.toFixed(3) }}</span>
          <span class="dim">{{ leakGap() }} higher: pieces of one breakup land on both sides</span>
        </div>
        <div class="panel tile">
          <span class="muted"><span class="tip" tabindex="0" [attr.data-tip]="tips.noStarlink">Without Starlink</span></span>
          <span class="value">{{ r.metrics.noStarlinkBalancedAccuracy.toFixed(3) }}</span>
          <span class="dim">The same test set with every Starlink taken out</span>
        </div>
      </div>

      <div class="sections">
        <section class="panel">
          <h2>Confusion matrix</h2>
          <table class="matrix">
            <thead>
              <tr>
                <th></th>
                <th scope="col">Model: not trash</th>
                <th scope="col">Model: trash</th>
              </tr>
            </thead>
            <tbody>
              @for (row of matrixRows(); track row.label) {
                <tr>
                  <th scope="row">Catalog: {{ row.label }}</th>
                  @for (cell of row.cells; track $index) {
                    <td [class.correct]="cell.correct">
                      <span class="count">{{ cell.count.toLocaleString() }}</span>
                      <span class="dim">{{ cell.note }} · {{ pct(cell.share) }}</span>
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
          <p class="dim note">
            Counts from the {{ r.counts.test.toLocaleString() }}-object test set. A false alarm is a working object the
            model calls trash; a miss is trash it lets through.
          </p>
        </section>

        <section class="panel">
          <h2>What the model leans on</h2>
          <ul class="bars">
            @for (f of importances(); track f.name) {
              <li>
                <span class="bar-label">{{ f.name }}</span>
                <span class="track"><span class="fill" [style.width.%]="f.width"></span></span>
                <span class="bar-value">{{ pct(f.value, 0) }}</span>
              </li>
            }
          </ul>
          <p class="dim note">
            Share of the forest's decisions each input drives. It shows what the model uses, not what causes an object
            to be trash. Period follows from the orbit's size, so it overlaps heavily with perigee and apogee.
          </p>
        </section>

        <section class="panel">
          <h2>Recall by kind of trash</h2>
          <ul class="bars">
            @for (k of kinds(); track k.name) {
              <li>
                <span class="bar-label">{{ k.name }}</span>
                <span class="track"><span class="fill" [style.width.%]="k.value * 100"></span></span>
                <span class="bar-value">{{ pct(k.value) }}</span>
              </li>
            }
          </ul>
          @if (hardest(); as k) {
            <p class="dim note">
              {{ k.name }} are the hardest at {{ pct(k.value) }}: a satellite that stopped working usually stays in the
              orbit it worked in, so its orbit alone looks the same either way.
            </p>
          }
        </section>

        <section class="panel">
          <h2>Most confidently trash</h2>
          <ol class="ranked">
            @for (o of r.mostConfidentTrash; track o.noradId) {
              <li>
                <span>{{ o.name }}</span>
                <span class="dim">{{ o.noradId }}</span>
                <span class="conf">{{ pct(o.confidence) }}</span>
              </li>
            }
          </ol>
          <p class="dim note">
            Unknown objects the model is surest are trash. The catalog has no label for them, so these are predictions
            that can't be checked against it.
          </p>
        </section>

        <section class="panel wide">
          <h2>The unknowns</h2>
          <p class="unknown-line">
            <span class="big">{{ r.unknowns.predictedTrash.toLocaleString() }}</span>
            of {{ r.unknowns.count.toLocaleString() }} unknown objects ({{ pct(unknownShare(), 0) }}) look like trash
            to the model.
          </p>
          <div class="split" role="img" [attr.aria-label]="splitLabel()">
            <span class="part trash" [style.flex-grow]="r.unknowns.predictedTrash"></span>
            <span class="part ok" [style.flex-grow]="r.unknowns.count - r.unknowns.predictedTrash"></span>
          </div>
          <div class="legend dim">
            <span><i class="swatch trash"></i>Predicted trash {{ r.unknowns.predictedTrash.toLocaleString() }}</span>
            <span><i class="swatch ok"></i>Predicted not trash {{ (r.unknowns.count - r.unknowns.predictedTrash).toLocaleString() }}</span>
          </div>
          <p class="dim note">
            Unknowns are objects of unknown type, and payloads whose operating status was never recorded (almost all
            launched before 2000). They're left out of training because there's no answer to learn from. Predicting them
            is what the model is for.
          </p>
        </section>

        <section class="panel">
          <h2>Method</h2>
          <dl>
            <dt>Training data</dt>
            <dd>{{ r.snapshot.file }}: {{ r.snapshot.rows.toLocaleString() }} catalog rows, frozen so every run is comparable</dd>
            <dt>Rows used</dt>
            <dd>
              {{ r.counts.withOrbitalValues.toLocaleString() }} objects in Earth orbit with all four orbital values;
              {{ r.counts.labeled.toLocaleString() }} labeled ({{ r.counts.trash.toLocaleString() }} trash,
              {{ r.counts.notTrash.toLocaleString() }} not trash), {{ r.counts.unknown.toLocaleString() }} unknown{{
                r.counts.starlinkLeftOut ? ', ' + r.counts.starlinkLeftOut.toLocaleString() + ' Starlink left out' : ''
              }}
            </dd>
            <dt>Inputs</dt>
            <dd>{{ featureNames() }}. Never names or IDs: debris names contain "DEB".</dd>
            <dt>Split</dt>
            <dd>{{ r.split }}: every piece of a launch or breakup is on one side</dd>
            <dt>Model</dt>
            <dd>Random forest, {{ r.settings.trees }} trees, classes weighted equally</dd>
            <dt>Settings</dt>
            <dd>
              Starlink {{ r.settings.starlink === 'include' ? 'trained on' : 'left out' }} · blank-status payloads
              {{ r.settings.blank_status === 'unknown' ? 'unknown' : 'counted as trash' }}
            </dd>
          </dl>
        </section>

        <section class="panel">
          <h2>Limitations</h2>
          <ul class="muted limits">
            <li>A categorizer, not a detection system: it estimates a catalog label and doesn't find new debris.</li>
            <li>Operational status in the catalog can lag reality.</li>
            <li>
              Starlink is {{ starlinkShare() }} of the not-trash objects. Without it the score drops to
              {{ r.metrics.noStarlinkBalancedAccuracy.toFixed(3) }}.
            </li>
            <li>Typed-in orbits far from any real object get unreliable answers.</li>
            <li>Unknown-type objects are left out of training, so their predictions can't be scored.</li>
            <li>Confidence is the forest's vote share, not a calibrated probability.</li>
          </ul>
        </section>
      </div>

      <p class="dim footer">Generated from the live model's report.json · model {{ r.modelVersion }}</p>
    } @else {
      <span class="eyebrow">Findings</span>
      <h1>How well can orbit alone spot trash?</h1>
      @if (error()) {
        <div class="placeholder error" role="alert">Couldn't load the model report: {{ error() }}</div>
      } @else {
        <div class="placeholder">Loading the model report…</div>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    header {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      justify-content: space-between;
      gap: 8px 24px;
    }
    h1 {
      max-width: 820px;
      margin: 6px 0 0;
      font-size: 36px;
      line-height: 1.2;
    }
    p {
      margin: 0;
    }
    .meta {
      font-family: var(--mono);
      font-size: 12px;
    }
    .lede {
      max-width: 760px;
      line-height: 1.6;
    }
    .sections {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
      gap: 16px;
    }
    .sections .wide {
      grid-column: 1 / -1;
    }
    .note {
      margin-top: 14px;
      line-height: 1.5;
    }
    .matrix {
      width: 100%;
      border-collapse: separate;
      border-spacing: 6px;
      font-size: 13px;
    }
    .matrix th {
      color: var(--text-dim);
      font-weight: 500;
      text-align: left;
    }
    .matrix td {
      padding: 12px;
      border-radius: var(--radius-sm);
      background: var(--field);
      vertical-align: top;
    }
    .matrix td.correct {
      background: var(--cyan-bg);
    }
    .matrix .count {
      display: block;
      font: 700 22px var(--mono);
    }
    .bars {
      display: flex;
      flex-direction: column;
      gap: 12px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .bars li {
      display: grid;
      grid-template-columns: 130px 1fr 56px;
      align-items: center;
      gap: 12px;
      font-size: 13px;
    }
    .track {
      height: 8px;
      border-radius: 4px;
      background: var(--line);
    }
    .fill {
      display: block;
      height: 100%;
      border-radius: 4px;
      background: var(--cyan);
    }
    .bar-value {
      font-family: var(--mono);
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .ranked {
      margin: 0;
      padding-left: 22px;
      font-size: 13px;
    }
    .ranked li {
      padding: 5px 0;
      border-bottom: 1px solid var(--line);
    }
    .ranked li span:first-child {
      margin-right: 8px;
    }
    .ranked .conf {
      float: right;
      font-family: var(--mono);
      color: var(--trash-text);
    }
    .unknown-line {
      margin-bottom: 14px;
      color: var(--text-muted);
    }
    .big {
      font: 700 30px var(--mono);
      color: var(--text);
    }
    .split {
      display: flex;
      gap: 2px;
      height: 10px;
    }
    .part {
      min-width: 4px;
      border-radius: 4px;
    }
    .trash {
      background: var(--trash);
    }
    .ok {
      background: var(--ok);
    }
    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: 6px 20px;
      margin-top: 10px;
    }
    .swatch {
      display: inline-block;
      width: 8px;
      height: 8px;
      margin-right: 6px;
      border-radius: 50%;
    }
    dl {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 8px 14px;
      margin: 0;
      font-size: 13px;
      line-height: 1.5;
    }
    dt {
      color: var(--text-dim);
    }
    dd {
      margin: 0;
    }
    .limits {
      margin: 0;
      padding-left: 18px;
      line-height: 1.7;
    }
    .footer {
      font-family: var(--mono);
      font-size: 12px;
    }
  `,
})
export class Findings {
  private readonly ml = inject(MlService);

  protected readonly report = signal<ModelReport | null>(null);
  protected readonly error = signal('');
  protected readonly pct = pct;

  protected readonly tips = {
    balanced: 'The average of trash recall and not-trash recall, so neither side can hide the other. Always giving the same answer scores 0.50.',
    trashRecall: 'Of the test objects the catalog calls trash, the share the model also called trash.',
    notTrashRecall: 'Of the test objects the catalog calls not trash, the share the model also called not trash.',
    randomSplit: 'The same model scored on a random 80/20 split instead of a split by launch. Fragments of one breakup then sit in both train and test, which inflates the score.',
    noStarlink: 'Starlink satellites all sit in nearly the same few orbits, so they are easy. This score leaves them out to show how the model does on everything else.',
  };

  protected readonly trashTested = computed(() => {
    const [, [fn, tp]] = this.report()?.metrics.confusionMatrix ?? [[0, 0], [0, 0]];
    return fn + tp;
  });
  protected readonly caught = computed(() => this.report()?.metrics.confusionMatrix[1][1] ?? 0);
  protected readonly falseAlarms = computed(() => this.report()?.metrics.confusionMatrix[0][1] ?? 0);
  protected readonly leakGap = computed(() => {
    const m = this.report()?.metrics;
    return m ? (m.randomSplitBalancedAccuracy - m.balancedAccuracy).toFixed(3) : '';
  });

  protected readonly matrixRows = computed(() => {
    const matrix = this.report()?.metrics.confusionMatrix;
    if (!matrix) {
      return [];
    }
    const [[tn, fp], [fn, tp]] = matrix;
    return [
      {
        label: 'not trash',
        cells: [
          { count: tn, share: tn / (tn + fp), note: 'right', correct: true },
          { count: fp, share: fp / (tn + fp), note: 'false alarms', correct: false },
        ],
      },
      {
        label: 'trash',
        cells: [
          { count: fn, share: fn / (fn + tp), note: 'missed', correct: false },
          { count: tp, share: tp / (fn + tp), note: 'caught', correct: true },
        ],
      },
    ];
  });

  protected readonly importances = computed(() => {
    const entries = Object.entries(this.report()?.featureImportances ?? {}).sort((a, b) => b[1] - a[1]);
    const max = entries[0]?.[1] || 1;
    return entries.map(([key, value]) => ({ name: FEATURES[key] ?? key, value, width: (value / max) * 100 }));
  });

  protected readonly kinds = computed(() =>
    Object.keys(KINDS)
      .filter((key) => key in (this.report()?.metrics.recallByKind ?? {}))
      .map((key) => ({ name: KINDS[key], value: this.report()!.metrics.recallByKind[key] })),
  );
  protected readonly hardest = computed(() => [...this.kinds()].sort((a, b) => a.value - b.value)[0] ?? null);

  /** The page title, written from the numbers so it stays true after a retrain. */
  protected readonly headline = computed(() => {
    const debris = this.kinds().find((k) => k.name === KINDS['debris']);
    const hardest = this.hardest();
    if (!debris || !hardest || hardest === debris) {
      return 'How well can orbit alone spot trash?';
    }
    return `Orbit alone spots debris well (${pct(debris.value, 0)} caught). Dead satellites are harder (${pct(hardest.value, 0)}).`;
  });

  protected readonly unknownShare = computed(() => {
    const u = this.report()?.unknowns;
    return u && u.count ? u.predictedTrash / u.count : 0;
  });
  protected readonly splitLabel = computed(() => {
    const u = this.report()?.unknowns;
    return u ? `${u.predictedTrash} of ${u.count} unknowns predicted trash, ${u.count - u.predictedTrash} not trash` : '';
  });
  protected readonly featureNames = computed(() =>
    (this.report()?.features ?? []).map((f) => FEATURES[f] ?? f).join(', '),
  );
  protected readonly starlinkShare = computed(() => {
    const c = this.report()?.counts;
    if (!c) {
      return '';
    }
    // With Starlink left out of training, notTrash no longer includes it
    const notTrash = c.notTrash + (c.starlinkLeftOut ?? 0);
    return notTrash ? pct(c.starlinkNotTrash / notTrash, 0) : '';
  });

  constructor() {
    this.ml.report().subscribe({
      next: (report) => this.report.set(report),
      error: (error: HttpErrorResponse) => this.error.set(error.error?.message ?? error.message),
    });
  }

  protected date(iso: string) {
    return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }
}
