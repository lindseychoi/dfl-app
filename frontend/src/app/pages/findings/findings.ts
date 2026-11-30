import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { ModelReport, RankedObject } from '../../models/ml.model';
import { MlService } from '../../services/ml.service';

/** Names for report.json's kind keys, in the order the trash rule lists them. */
const KINDS: Record<string, string> = {
  debris: 'Debris',
  rocketBody: 'Rocket bodies',
  deadPayload: 'Dead satellites',
};

/** The model's inputs, as people say them. */
const FEATURES: Record<string, string> = {
  PERIGEE: 'Perigee',
  APOGEE: 'Apogee',
  INCLINATION: 'Inclination',
  PERIOD: 'Period',
};

/** Why the catalog can't label an unknown (report.json unknowns.byType). */
const UNKNOWN_TYPES: Record<string, string> = {
  payloadBlankStatus: 'Satellites with no recorded status',
  payloadUnrecognizedStatus: 'Satellites with an unrecognized status',
  unknownType: 'Objects of unknown type',
  otherType: 'Other',
};

/** The comparison models, in the order report.json lists them. */
const MODEL_ORDER = ['baseline', 'naive_bayes', 'naive_bayes_no_period', 'logistic_regression', 'random_forest'];

const pct = (x: number | null | undefined, digits = 1) => (x === null || x === undefined ? '—' : `${(x * 100).toFixed(digits)}%`);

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
          {{ r.population.labeled.training.toLocaleString() }} labeled objects
        </p>
      </header>
      <p class="muted lede">
        The model sees only four numbers about each orbit: perigee, apogee, inclination and period. It learned from
        {{ r.splitDetails.trainRows.toLocaleString() }} objects whose answer the catalog already knows, then was tested on
        {{ r.splitDetails.testRows.toLocaleString() }} objects from {{ r.splitDetails.testLaunches.toLocaleString() }}
        launches it had never seen. "Trash" means {{ r.definition.toLowerCase() }}.
      </p>

      <div class="tiles">
        <div class="panel tile">
          <span class="muted"><span class="tip" tabindex="0" [attr.data-tip]="tips.accuracy">Accuracy</span></span>
          <span class="value">{{ pct(r.metrics.groupedCvBalancedAccuracy) }}</span>
          <span class="dim">
            Averaged over 5 rounds of testing on launches it never saw (±{{ pct(r.metrics.groupedCvBalancedAccuracyStd) }}).
            Always guessing scores {{ pct(r.metrics.baselineBalancedAccuracy, 0) }}.
          </span>
        </div>
        <div class="panel tile">
          <span class="muted"><span class="tip" tabindex="0" [attr.data-tip]="tips.trashRecall">Trash caught</span></span>
          <span class="value">{{ pct(r.metrics.trashRecall) }}</span>
          <span class="dim">{{ caught().toLocaleString() }} of {{ r.metrics.support.trash.toLocaleString() }} on the final test</span>
        </div>
        <div class="panel tile">
          <span class="muted"><span class="tip" tabindex="0" [attr.data-tip]="tips.notTrashRecall">Working objects right</span></span>
          <span class="value">{{ pct(r.metrics.notTrashRecall) }}</span>
          <span class="dim">{{ falseAlarms().toLocaleString() }} working objects called trash on the final test</span>
        </div>
        <div class="panel tile">
          <span class="muted"><span class="tip" tabindex="0" [attr.data-tip]="tips.randomSplit">If we'd tested carelessly</span></span>
          <span class="value">{{ pct(r.metrics.randomSplitBalancedAccuracy) }}</span>
          <span class="dim">{{ leakGap() }} points higher, because the test would include pieces of breakups it already saw</span>
        </div>
      </div>

      <div class="sections">
        <section class="panel wide">
          <h2>Tougher tests</h2>
          <p class="dim intro">The same model, scored in ways that are harder to look good on.</p>
          <div class="tough">
            <div>
              <span class="tip" tabindex="0" [attr.data-tip]="tips.finalTest">Final held-out test</span>
              <strong>{{ pct(r.metrics.balancedAccuracy) }}</strong>
              <span class="dim">One untouched set of {{ r.splitDetails.testLaunches.toLocaleString() }} launches, used once</span>
            </div>
            <div>
              <span class="tip" tabindex="0" [attr.data-tip]="tips.noStarlink">Without Starlink</span>
              <strong>{{ pct(r.metrics.excludingStarlink.balancedAccuracy) }}</strong>
              <span class="dim">Starlinks are easy, so they lift the score</span>
            </div>
            <div>
              <span class="tip" tabindex="0" [attr.data-tip]="tips.noFengyun">Without Fengyun-1C</span>
              <strong>{{ pct(r.metrics.excludingFengyun1c.balancedAccuracy) }}</strong>
              <span class="dim">Leaves out the biggest debris cloud</span>
            </div>
            <div>
              <span class="tip" tabindex="0" [attr.data-tip]="tips.launchWeighted">Per launch</span>
              <strong>{{ pct(r.metrics.launchWeightedBalancedAccuracy) }}</strong>
              <span class="dim">Every launch counts once, however many pieces it left</span>
            </div>
            @if (r.metrics.launchYearBalancedAccuracy !== null) {
              <div>
                <span class="tip" tabindex="0" [attr.data-tip]="tips.launchYear">Newest launches</span>
                <strong>{{ pct(r.metrics.launchYearBalancedAccuracy) }}</strong>
                <span class="dim">Trained on {{ r.sensitivity.launchYear.trainedOn }}, tested on {{ r.sensitivity.launchYear.scoredOn }}</span>
              </div>
            }
          </div>
        </section>

        <section class="panel">
          <h2>Why a random forest</h2>
          <p class="dim intro">Accuracy of each model we tried, averaged over the same 5 rounds of testing.</p>
          <ul class="bars">
            @for (m of models(); track m.key) {
              <li [class.chosen]="m.key === 'random_forest'">
                <span class="bar-label">{{ m.label }}</span>
                <span class="track"><span class="fill" [style.width.%]="m.value * 100"></span></span>
                <span class="bar-value">{{ pct(m.value) }}</span>
              </li>
            }
          </ul>
          <p class="dim note">
            Naive Bayes assumes the four numbers are unrelated, but period follows from perigee and apogee. A straight-line
            model (logistic regression) can't draw the tight boundaries around debris clouds that trees can.
          </p>
        </section>

        <section class="panel">
          <h2><span class="tip" tabindex="0" [attr.data-tip]="tips.matrix">Confusion matrix</span></h2>
          <p class="dim intro">Every object in the final test, sorted by what the catalog says and what the model said.</p>
          <table class="matrix">
            <thead>
              <tr>
                <th></th>
                <th scope="col">Model says not trash</th>
                <th scope="col">Model says trash</th>
              </tr>
            </thead>
            <tbody>
              @for (row of matrixRows(); track row.label) {
                <tr>
                  <th scope="row">Catalog says {{ row.label }}</th>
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
            The highlighted boxes are right answers. A false alarm is a working object the model calls trash; a miss is
            trash it lets through.
          </p>
        </section>

        <section class="panel">
          <h2>Which numbers matter most</h2>
          <p class="dim intro">How much accuracy drops when each number is scrambled.</p>
          <ul class="bars">
            @for (f of importances(); track f.name) {
              <li>
                <span class="bar-label">{{ f.name }}</span>
                <span class="track"><span class="fill" [style.width.%]="f.width"></span></span>
                <span class="bar-value">{{ (f.value * 100).toFixed(1) }} pts</span>
              </li>
            }
          </ul>
          <p class="dim note">
            Scrambling period barely matters: it follows from the orbit's size, so perigee and apogee already carry it.
            This shows what the model relies on, not what makes something trash.
          </p>
        </section>

        <section class="panel">
          <h2>Trash caught, by kind</h2>
          <p class="dim intro">Of each kind of trash in the final test, the share the model caught.</p>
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

        <section class="panel wide">
          <h2>Most confident mistakes</h2>
          <p class="dim intro">Test objects the model got wrong while being surest. Most have a reason.</p>
          <table class="mistakes">
            <thead>
              <tr>
                <th scope="col">Object</th>
                <th scope="col">Catalog says</th>
                <th scope="col">Model says</th>
                <th scope="col" class="num">Confidence</th>
                <th scope="col" class="num">Orbit</th>
              </tr>
            </thead>
            <tbody>
              @for (o of mistakes(); track o.noradId) {
                <tr>
                  <td>{{ o.name }} <span class="dim">{{ o.noradId }} · {{ o.kind }}</span></td>
                  <td>{{ o.label }}</td>
                  <td [class.trash-text]="o.predicted === 'trash'">{{ o.predicted }}</td>
                  <td class="num">{{ pct(o.confidence) }}</td>
                  <td class="num dim">{{ orbit(o) }}</td>
                </tr>
              }
            </tbody>
          </table>
          <p class="dim note">
            A dead satellite parked in a working geostationary slot looks exactly like a working one. A working satellite
            in an orbit full of old debris looks like debris. Orbit alone can't tell these apart.
          </p>
        </section>

        <section class="panel wide">
          <h2>The unknowns</h2>
          <p class="unknown-line">
            <span class="big">{{ r.unknowns.predictedTrash.toLocaleString() }}</span>
            of {{ r.unknowns.count.toLocaleString() }} objects the catalog can't label ({{ pct(unknownShare(), 0) }}) look
            like trash to the model.
          </p>
          <div class="split" role="img" [attr.aria-label]="splitLabel()">
            <span class="part trash" [style.flex-grow]="r.unknowns.predictedTrash"></span>
            <span class="part ok" [style.flex-grow]="r.unknowns.count - r.unknowns.predictedTrash"></span>
          </div>
          <div class="legend dim">
            <span><i class="swatch trash"></i>Predicted trash {{ r.unknowns.predictedTrash.toLocaleString() }}</span>
            <span><i class="swatch ok"></i>Predicted not trash {{ (r.unknowns.count - r.unknowns.predictedTrash).toLocaleString() }}</span>
          </div>
          <ul class="unknown-types dim">
            @for (u of unknownTypes(); track u.name) {
              <li>{{ u.name }}: {{ u.predictedTrash.toLocaleString() }} of {{ u.rows.toLocaleString() }} predicted trash</li>
            }
          </ul>
          <p class="dim note">
            They're left out of training because there's no answer to learn from. Predicting them is what the model is
            for. Almost all are satellites launched before 2000 whose status was never recorded.
          </p>
        </section>

        <section class="panel">
          <h2>Method</h2>
          <dl>
            <dt>Training data</dt>
            <dd>{{ r.snapshot.file }}: {{ r.population.snapshotRows.toLocaleString() }} catalog rows, frozen so every run is comparable</dd>
            <dt>Rows used</dt>
            <dd>
              {{ r.population.labeled.training.toLocaleString() }} labeled objects in Earth orbit with all four values;
              {{ r.population.unknown.scoreable.toLocaleString() }} unknowns predicted afterwards
            </dd>
            <dt>Inputs</dt>
            <dd>{{ featureNames() }}. Never names or IDs: debris names contain "DEB".</dd>
            <dt>Split</dt>
            <dd>{{ r.split }}: every piece of a launch or breakup is on one side</dd>
            <dt>Model</dt>
            <dd>
              Random forest: {{ r.model.trees }} decision trees, at most {{ r.model.params.max_depth ?? 'unlimited' }} questions
              deep, at least {{ r.model.params.min_samples_leaf }} objects behind every answer. These settings were picked
              by cross-validation from 9 candidates, preferring the simplest that scored about as well as the best.
            </dd>
            <dt>Release</dt>
            <dd class="mono">{{ r.releaseId }}</dd>
          </dl>
        </section>

        <section class="panel">
          <h2>Limitations</h2>
          <ul class="muted limits">
            <li>A categorizer, not a detection system: it estimates a catalog label and doesn't find new debris.</li>
            <li>Operational status in the catalog can lag reality.</li>
            <li>
              Starlink is {{ starlinkShare() }} of the working objects in the test. Without it the score drops to
              {{ pct(r.metrics.excludingStarlink.balancedAccuracy) }}.
            </li>
            <li>Typed-in orbits far from any real object get unreliable answers.</li>
            <li>Unknown-type objects are left out of training, so their predictions can't be scored.</li>
            <li>Confidence is the average vote of the model's decision trees. It's a vote share, not a guarantee.</li>
          </ul>
        </section>
      </div>

      <p class="dim footer">Generated from the live model's report.json · release {{ r.releaseId }}</p>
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
    .meta,
    .mono {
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
    .intro {
      margin: -6px 0 14px;
    }
    .note {
      margin-top: 14px;
      line-height: 1.5;
    }
    .tough {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 16px;
    }
    .tough div {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 13px;
      color: var(--text-muted);
    }
    .tough strong {
      font: 700 24px var(--mono);
      color: var(--text);
    }
    .matrix,
    .mistakes {
      width: 100%;
      font-size: 13px;
    }
    .matrix {
      border-collapse: separate;
      border-spacing: 6px;
    }
    .matrix th,
    .mistakes th {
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
    .mistakes {
      border-collapse: collapse;
    }
    .mistakes th,
    .mistakes td {
      padding: 7px 10px 7px 0;
      border-bottom: 1px solid var(--line);
    }
    .mistakes .num {
      text-align: right;
      font-family: var(--mono);
      font-variant-numeric: tabular-nums;
    }
    .trash-text {
      color: var(--trash-text);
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
      grid-template-columns: 150px 1fr 64px;
      align-items: center;
      gap: 12px;
      font-size: 13px;
      color: var(--text-muted);
    }
    .bars li.chosen {
      color: var(--text);
      font-weight: 600;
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
    .unknown-types {
      margin: 12px 0 0;
      padding-left: 18px;
      font-size: 13px;
      line-height: 1.7;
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
    accuracy: 'Balanced accuracy, cross-validated: the training launches were split into 5 groups, and the model was trained on 4 and tested on the 5th, five times over. This is the average. Balanced means "trash caught" and "working objects right" count equally, so always giving the same answer scores 50%.',
    trashRecall: 'Recall on trash: of the final-test objects the catalog says are trash, the share the model also called trash.',
    notTrashRecall: 'Recall on not trash: of the final-test objects the catalog says are working, the share the model also called not trash.',
    randomSplit: 'Random split: testing on random objects instead of whole launches. A breakup leaves hundreds of near-identical pieces, so the model would be tested on pieces it practically saw in training. That makes the score look better than it is.',
    finalTest: 'A set of launches kept aside from the start and used once, after the model was finished. It lands a little above the 5-round average by luck of which launches it holds.',
    noStarlink: 'Starlink is thousands of working satellites in a few nearly identical orbits, so they are easy to get right. This leaves them out.',
    noFengyun: 'Fengyun-1C, a satellite destroyed by a 2007 anti-satellite test, left over 2,000 pieces in one tight cloud. This leaves them out.',
    launchWeighted: 'Accuracy where each launch counts once instead of each object. A typical launch is harder than a typical object, because big debris clouds are easy.',
    launchYear: 'Trained only on older launches, then tested on the newest year. Checks whether the model still works as the satellites in orbit change.',
    matrix: 'A confusion matrix is a scorecard: each test object lands in one of four boxes, depending on what the catalog says and what the model said. The name comes from showing which answers the model mixes up.',
  };

  protected readonly caught = computed(() => this.report()?.metrics.confusionMatrix[1][1] ?? 0);
  protected readonly falseAlarms = computed(() => this.report()?.metrics.confusionMatrix[0][1] ?? 0);
  /** Random split vs. split by launch, both cross-validated, so the gap is like for like. */
  protected readonly leakGap = computed(() => {
    const m = this.report()?.metrics;
    return m ? ((m.randomSplitBalancedAccuracy - m.groupedCvBalancedAccuracy) * 100).toFixed(1) : '';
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

  protected readonly models = computed(() => {
    const comparison = this.report()?.comparison ?? {};
    return MODEL_ORDER.filter((key) => comparison[key]?.groupedCv.balancedAccuracy).map((key) => ({
      key,
      label: comparison[key].label,
      value: comparison[key].groupedCv.balancedAccuracy!.mean,
    }));
  });

  protected readonly importances = computed(() => {
    const entries = Object.entries(this.report()?.permutationImportances ?? {})
      .map(([key, v]) => [key, Math.max(v.mean, 0)] as const)
      .sort((a, b) => b[1] - a[1]);
    const max = entries[0]?.[1] || 1;
    return entries.map(([key, value]) => ({ name: FEATURES[key] ?? key, value, width: (value / max) * 100 }));
  });

  protected readonly kinds = computed(() => {
    const byKind = this.report()?.metrics.recallByKind ?? {};
    return Object.keys(KINDS)
      .filter((key) => key in byKind)
      .map((key) => ({ name: KINDS[key], value: byKind[key] }));
  });
  protected readonly hardest = computed(() => [...this.kinds()].sort((a, b) => a.value - b.value)[0] ?? null);

  /** The page title, written from the numbers so it stays true after a retrain. */
  protected readonly headline = computed(() => {
    const debris = this.kinds().find((k) => k.name === KINDS['debris']);
    const hardest = this.hardest();
    if (!debris || !hardest || hardest === debris) {
      return 'How well can orbit alone spot trash?';
    }
    return `Orbit alone spots debris well (${pct(debris.value, 0)} caught). ${hardest.name} are harder (${pct(hardest.value, 0)}).`;
  });

  protected readonly mistakes = computed(() => this.report()?.mostConfidentMistakes.slice(0, 8) ?? []);

  protected readonly unknownShare = computed(() => {
    const u = this.report()?.unknowns;
    return u && u.count ? u.predictedTrash / u.count : 0;
  });
  protected readonly unknownTypes = computed(() =>
    Object.entries(this.report()?.unknowns.byType ?? {})
      .filter(([, b]) => b.rows > 0)
      .map(([key, b]) => ({ name: UNKNOWN_TYPES[key] ?? key, ...b })),
  );
  protected readonly splitLabel = computed(() => {
    const u = this.report()?.unknowns;
    return u ? `${u.predictedTrash} of ${u.count} unknowns predicted trash, ${u.count - u.predictedTrash} not trash` : '';
  });
  protected readonly featureNames = computed(() =>
    (this.report()?.features ?? []).map((f) => FEATURES[f] ?? f).join(', '),
  );
  /** Starlink's share of the working objects in the test: the gap between the two slices' not-trash counts. */
  protected readonly starlinkShare = computed(() => {
    const m = this.report()?.metrics;
    if (!m || !m.support.notTrash) {
      return '';
    }
    return pct(1 - m.excludingStarlink.support.notTrash / m.support.notTrash, 0);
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

  protected orbit(o: RankedObject) {
    return `${Math.round(o.perigee).toLocaleString()}–${Math.round(o.apogee).toLocaleString()} km · ${o.inclination.toFixed(1)}°`;
  }
}
