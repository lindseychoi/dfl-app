import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, ElementRef, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { TERMS } from '../../models/glossary';
import { FoldScore, ModelReport, RankedObject, ScoreName, SliceScores } from '../../models/ml.model';
import { MlService } from '../../services/ml.service';

/** Names for report.json's kind keys: the trash kinds in the order the trash rule lists them, then working satellites. */
const KINDS: Record<string, string> = {
  debris: 'Debris',
  rocketBody: 'Rocket bodies',
  deadPayload: 'Dead satellites',
  workingPayload: 'Working satellites',
};
const WORKING_KIND = 'workingPayload';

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

/** The comparison models, in the order report.json lists them. Any others follow. */
const MODEL_ORDER = ['baseline', 'naive_bayes', 'naive_bayes_no_period', 'logistic_regression', 'random_forest'];

/** The page's tabs. The selected one is in the URL (?tab=metrics), so a link can open it; Summary is the default. */
const TABS = [
  { id: 'summary', label: 'Summary' },
  { id: 'metrics', label: 'Metrics' },
  { id: 'models', label: 'Models' },
  { id: 'robustness', label: 'Robustness' },
  { id: 'unknowns', label: 'Unknowns' },
  { id: 'method', label: 'Method' },
] as const;
type TabId = (typeof TABS)[number]['id'];
const toTab = (value: string | null): TabId => TABS.find((t) => t.id === value)?.id ?? 'summary';

/** Rates print as percentages; AUCs and the Brier score as decimals, the way they're usually reported. */
type Format = 'pct' | 'dec';

/** The model comparison's columns, read from each model's grouped cross-validation. */
const COMPARE: { key: ScoreName; label: string; format: Format; lowerIsBetter?: boolean }[] = [
  { key: 'balancedAccuracy', label: 'Balanced acc.', format: 'pct' },
  { key: 'trashPrecision', label: 'Precision', format: 'pct' },
  { key: 'trashRecall', label: 'Recall', format: 'pct' },
  { key: 'notTrashRecall', label: 'Specificity', format: 'pct' },
  { key: 'rocAuc', label: 'ROC-AUC', format: 'dec' },
  { key: 'prAuc', label: 'PR-AUC', format: 'dec' },
  { key: 'brierScore', label: 'Brier', format: 'dec', lowerIsBetter: true },
];

const pct = (x: number | null | undefined, digits = 1) => (x === null || x === undefined ? '—' : `${(x * 100).toFixed(digits)}%`);
const dec = (x: number | null | undefined, digits = 3) => (x === null || x === undefined ? '—' : x.toFixed(digits));
const fmt = (x: number | null | undefined, format: Format) => (format === 'pct' ? pct(x) : dec(x));
/** A standard deviation beside its mean: in points for percentages. */
const spread = (sd: number, format: Format) => (format === 'pct' ? `±${(sd * 100).toFixed(1)}` : `±${sd.toFixed(3)}`);
const ratio = (a: number, b: number) => (b ? a / b : null);

interface Tile {
  label: string;
  tip: string;
  format: Format;
  score: FoldScore | null;
  note: string;
}

interface ScoreRow {
  name: string;
  what: string;
  formula?: string;
  format: Format;
  /** null when cross-validation didn't record it */
  cv: FoldScore | null;
  test: number | null;
  headline?: boolean;
}

interface CheckRow {
  name: string;
  what: string;
  size: string;
  trashShare: number | null;
  scores: Partial<SliceScores>;
  reference?: boolean;
}

/** How well the model works. Every number comes from the live model's report.json (GET /report). */
@Component({
  selector: 'app-findings',
  template: `
    <header>
      <div>
        <span class="eyebrow">
          @if (report(); as r) {
            Model {{ r.modelVersion }} · {{ r.model.label }}
          } @else {
            Model report
          }
        </span>
        <h1>Findings</h1>
      </div>
      @if (report(); as r) {
        <p class="dim meta">
          Trained {{ date(r.trainedAt) }}<br />
          {{ r.snapshot.source }} {{ r.snapshot.file }}
        </p>
      }
    </header>

    @if (report(); as r) {
      <div #tabBar class="tab-bar" role="tablist" aria-label="Findings">
        @for (t of tabs; track t.id) {
          <button
            type="button"
            role="tab"
            class="chip"
            [id]="'tab-' + t.id"
            [class.active]="tab() === t.id"
            [attr.aria-selected]="tab() === t.id"
            [attr.aria-controls]="tab() === t.id ? 'tab-panel' : null"
            [tabIndex]="tab() === t.id ? 0 : -1"
            (click)="select(t.id)"
            (keydown)="onTabKey($event)"
          >
            {{ t.label }}
          </button>
        }
      </div>

      <div #panel id="tab-panel" class="tab-panel" role="tabpanel" tabindex="0" [attr.aria-labelledby]="'tab-' + tab()">
        @switch (tab()) {
          @case ('summary') {
            <p class="muted lede">
              The model reads four numbers about an orbit ({{ featureList() }}) and says whether the object is trash:
              {{ r.definition.toLowerCase() }}. It learned from {{ r.splitDetails.trainRows.toLocaleString() }} objects whose
              answer the catalog knows, and was tested on objects from launches it had never seen. Trash is the positive class
              in every score below.
            </p>
            <section class="summary" aria-labelledby="summary-title">
              <h2 id="summary-title" class="visually-hidden">Summary</h2>
              <p class="dim caption">
                Cross-validated: the mean of 5 rounds, each tested on launches the model never saw.
              </p>
              <div class="tiles">
                @for (t of tiles(); track t.label) {
                  <div class="panel tile">
                    <span class="muted"><span class="tip" tabindex="0" [attr.data-tip]="t.tip">{{ t.label }}</span></span>
                    <!-- No whitespace before the sd: a space at this font size is a wide gap -->
                    <span class="value"
                      >{{ fmt(t.score?.mean, t.format) }}@if (t.score) {<span class="sd">{{ spread(t.score.std, t.format) }}</span>}</span
                    >
                    <span class="dim">{{ t.note }}</span>
                  </div>
                }
              </div>

              <div class="panel findings">
                <h2>Key findings</h2>
                <ul>
                  @if (hardest(); as hard) {
                    @if (easiest(); as easy) {
                      @if (easy.key !== hard.key) {
                        <li>
                          It catches <strong>{{ pct(easy.value) }} of {{ easy.name.toLowerCase() }}</strong>
                          {{ easy.value - hard.value >= 0.03 ? 'but only' : 'and' }}
                          <strong>{{ pct(hard.value) }} of {{ hard.name.toLowerCase() }}</strong>.
                          @if (hard.key === 'deadPayload') {
                            A satellite that stops working usually stays in the orbit it worked in, so its orbit looks the
                            same either way.
                          }
                        </li>
                      }
                    }
                  }
                  @if (withoutEasy(); as w) {
                    <li>
                      Without the easiest objects, balanced accuracy drops from {{ pct(w.full) }} on the final test to
                      <strong>{{ pct(w.starlink) }}</strong> without Starlink and <strong>{{ pct(w.fengyun) }}</strong> without
                      the Fengyun-1C debris cloud.
                    </li>
                  }
                  @if (rareTrash(); as rare) {
                    <li>
                      Precision falls to <strong>{{ pct(rare.precision) }}</strong> on {{ rare.scoredOn }}, where only
                      {{ pct(rare.trashShare) }} of objects are trash. Recall there is {{ pct(rare.recall) }}.
                    </li>
                  }
                  <li>
                    <strong>{{ r.unknowns.predictedTrash.toLocaleString() }} of {{ r.unknowns.count.toLocaleString() }}</strong>
                    objects the catalog can't label ({{ pct(unknownShare(), 0) }}) look like trash to the model.
                  </li>
                </ul>
              </div>
            </section>
          }

          @case ('metrics') {
            <section class="panel scorecard-panel">
              <h2>Evaluation metrics</h2>
              <p class="dim intro">
                Every score for the deployed model, cross-validated and on the final held-out test. Trash is the positive
                class.
              </p>
              <div class="table-scroll">
                <table class="data-table scorecard">
                  <thead>
                    <tr>
                      <th scope="col">Metric</th>
                      <th scope="col" class="col-what">What it measures</th>
                      <th scope="col" class="col-formula">Formula</th>
                      <th scope="col" class="num">Cross-validated<span class="sub">mean ± sd, 5 folds</span></th>
                      <th scope="col" class="num">Final test<span class="sub">{{ r.splitDetails.testRows.toLocaleString() }} objects</span></th>
                    </tr>
                  </thead>
                  @for (g of scoreGroups(); track g.title) {
                    <tbody>
                      <tr class="group">
                        <th scope="rowgroup" colspan="5">{{ g.title }} <span class="dim">{{ g.note }}</span></th>
                      </tr>
                      @for (row of g.rows; track row.name) {
                        <tr [class.hl]="row.headline">
                          <th scope="row">
                            <span class="metric">
                              {{ row.name }}
                              @if (row.headline) {
                                <span class="tag">Headline</span>
                              }
                            </span>
                            <!-- Narrow panels hide the two columns below and show this instead -->
                            <span class="what-inline">
                              {{ row.what }}
                              @if (row.formula) {
                                <span class="formula-inline">{{ row.formula }}</span>
                              }
                            </span>
                          </th>
                          <td class="desc">{{ row.what }}</td>
                          <td class="formula">{{ row.formula ?? '' }}</td>
                          <td class="num">
                            @if (row.cv) {
                              {{ fmt(row.cv.mean, row.format) }}<span class="sd">{{ spread(row.cv.std, row.format) }}</span>
                            } @else {
                              <span class="dim" aria-label="Not recorded">—</span>
                            }
                          </td>
                          <td class="num">{{ fmt(row.test, row.format) }}</td>
                        </tr>
                      }
                    </tbody>
                  }
                </table>
              </div>
              <p class="dim note">
                Accuracy and F1 weren't recorded per fold, so they come from the final test only.
                @if (r.metrics.balancedAccuracy > r.metrics.groupedCvBalancedAccuracy) {
                  The final test is one draw of {{ r.splitDetails.testLaunches.toLocaleString() }} launches, and it lands a
                  little above the cross-validated mean.
                }
              </p>
            </section>

            <div class="row">
              @if (matrix(); as mx) {
                <section class="panel" aria-labelledby="matrix-title">
                  <h2 id="matrix-title"><span class="tip" tabindex="0" [attr.data-tip]="tips.matrix">Confusion matrix</span></h2>
                  <p class="dim intro">Every object in the final test, by what the catalog says and what the model said.</p>
                  <div class="table-scroll">
                    <table class="matrix">
                      <thead>
                        <tr>
                          <td></td>
                          <th scope="col">Predicted not trash</th>
                          <th scope="col">Predicted trash</th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (row of mx.rows; track row.label) {
                          <tr>
                            <th scope="row">Actually {{ row.label }}</th>
                            @for (cell of row.cells; track cell.abbr) {
                              <td [class.correct]="cell.correct">
                                <span class="count">{{ cell.count.toLocaleString() }}</span>
                                <span class="term">{{ cell.term }} <span class="dim">({{ cell.abbr }})</span></span>
                                <span class="dim">{{ pct(cell.share) }} of {{ row.of }}</span>
                              </td>
                            }
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                  <table class="data-table formulas">
                    <caption class="visually-hidden">How the scores come from the matrix</caption>
                    <tbody>
                      @for (f of mx.formulas; track f.name) {
                        <tr>
                          <th scope="row">{{ f.name }}</th>
                          <td class="formula">{{ f.formula }} = {{ f.worked }}</td>
                          <td class="num">{{ pct(f.value) }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                  <p class="dim note">
                    Highlighted boxes are right answers. A false positive is a false alarm: a working object called trash. A
                    false negative is a miss: trash let through.
                  </p>
                </section>
              }

              <section class="panel">
                <h2>Right answers, by kind</h2>
                <p class="dim intro">Of each kind of object in the final test, the share the model labeled correctly.</p>
                <ul class="meter-list">
                  @for (k of kinds(); track k.key) {
                    <li>
                      <span class="bar-label">
                        {{ k.name }}
                        @if (k.rows !== null) {
                          <span class="dim">{{ k.rows.toLocaleString() }} in test</span>
                        }
                      </span>
                      <span class="meter"><span [style.width.%]="k.value * 100"></span></span>
                      <span class="num">{{ pct(k.value) }}</span>
                    </li>
                  }
                </ul>
                <p class="dim note">
                  For trash this is recall: the share caught. For working satellites it is specificity: the share left alone.
                </p>
              </section>
            </div>
          }

          @case ('models') {
            <section class="panel">
              <h2>Model comparison</h2>
              <p class="dim intro">
                Every model we tried, scored the same way: the mean of 5 cross-validation rounds grouped by launch.
              </p>
              <div class="table-scroll">
                <table class="data-table compare">
                  <thead>
                    <tr>
                      <th scope="col">Model</th>
                      <th scope="col" class="meter-col"><span class="visually-hidden">Balanced accuracy, as a bar</span></th>
                      @for (c of compareColumns; track c.key) {
                        <th scope="col" class="num">{{ c.label }}{{ c.lowerIsBetter ? ' ↓' : '' }}</th>
                      }
                    </tr>
                  </thead>
                  <tbody>
                    @for (m of models(); track m.key) {
                      <tr [class.hl]="m.chosen">
                        <th scope="row">
                          {{ m.label }}
                          @if (m.chosen) {
                            <span class="tag">Deployed</span>
                          }
                        </th>
                        <td class="meter-col" aria-hidden="true">
                          <span class="meter"><span [style.width.%]="(m.balanced ?? 0) * 100"></span></span>
                        </td>
                        @for (cell of m.cells; track cell.key) {
                          <td class="num" [class.best]="cell.best">{{ cell.text }}</td>
                        }
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <p class="dim note">
                Bold marks the best trained model in each column (the baseline always answers "not trash", so it is left out).
                Brier ↓: lower is better. Naive Bayes assumes the four numbers are unrelated, but period follows from perigee
                and apogee. Logistic regression draws one straight boundary, so it can't wrap tightly around debris clouds the
                way trees can.
              </p>
            </section>
            <section class="panel">
              <h2>What the model relies on</h2>
              <p class="dim intro">How much balanced accuracy drops when each input is scrambled.</p>
              <ul class="meter-list">
                @for (f of importances(); track f.name) {
                  <li>
                    <span class="bar-label">{{ f.name }}</span>
                    <span class="meter"><span [style.width.%]="f.width"></span></span>
                    <span class="num">{{ (f.value * 100).toFixed(1) }} pts</span>
                  </li>
                }
              </ul>
              <p class="dim note">
                Scrambling period barely matters: it follows from the orbit's size, so perigee and apogee already carry it.
                This shows what the model leans on, not what makes something trash.
              </p>
            </section>
          }

          @case ('robustness') {
            <section class="panel">
              <h2>Robustness checks</h2>
              <p class="dim intro">The same model, scored in ways that are harder to look good on.</p>
              <div class="table-scroll">
                <table class="data-table checks">
                  <thead>
                    <tr>
                      <th scope="col">Test set</th>
                      <th scope="col" class="num">Size</th>
                      <th scope="col" class="num">Trash share</th>
                      <th scope="col" class="num">Balanced acc.</th>
                      <th scope="col" class="num">Precision</th>
                      <th scope="col" class="num">Recall</th>
                      <th scope="col" class="num">Specificity</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (c of checks(); track c.name) {
                      <tr [class.hl]="c.reference">
                        <th scope="row">
                          <span class="metric">{{ c.name }}</span>
                          <span class="what">{{ c.what }}</span>
                        </th>
                        <td class="num dim">{{ c.size }}</td>
                        <td class="num dim">{{ pct(c.trashShare) }}</td>
                        <td class="num">{{ pct(c.scores.balancedAccuracy) }}</td>
                        <td class="num">{{ pct(c.scores.trashPrecision) }}</td>
                        <td class="num">{{ pct(c.scores.trashRecall) }}</td>
                        <td class="num">{{ pct(c.scores.notTrashRecall) }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <div class="notes">
                @if (rareTrash(); as rare) {
                  <p class="dim">
                    <strong class="muted">Why precision falls on the newest launches.</strong> Only
                    {{ pct(rare.trashShare) }} of those objects are trash. With so few real trash objects, a
                    {{ pct(rare.falseAlarmRate) }} false-alarm rate on working ones is enough to pull precision down to
                    {{ pct(rare.precision) }}.
                  </p>
                }
                <p class="dim">
                  <strong class="muted">Why we split by launch.</strong> Splitting at random instead would score
                  {{ pct(r.metrics.randomSplitBalancedAccuracy) }}, {{ leakGap() }} points above the honest
                  {{ pct(r.metrics.groupedCvBalancedAccuracy) }}: pieces of one breakup would land on both sides, so the test
                  would include near-copies of objects the model trained on. Per launch has no precision: it averages each
                  launch's share right within each class, which gives only recall and specificity.
                </p>
              </div>
            </section>
            <section class="panel" aria-labelledby="mistakes-title">
              <h2 id="mistakes-title">Most confident mistakes</h2>
              <p class="dim intro">
                Final-test objects the model got wrong while being surest. Confidence is the share of the forest's votes for the
                answer it gave: a vote share, not a calibrated probability.
              </p>
              <div class="table-scroll">
                <table class="data-table mistakes">
                  <thead>
                    <tr>
                      <th scope="col">Object</th>
                      <th scope="col">Kind</th>
                      <th scope="col">Catalog says</th>
                      <th scope="col">Model says</th>
                      <th scope="col" class="num">Confidence</th>
                      <th scope="col" class="num">Orbit</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (o of mistakes(); track o.noradId) {
                      <tr>
                        <td>{{ o.name }} <span class="dim mono">#{{ o.noradId }}</span></td>
                        <td class="dim">{{ o.kind }}</td>
                        <td><i class="swatch" [class.trash]="o.label === 'trash'" [class.ok]="o.label !== 'trash'"></i>{{ o.label }}</td>
                        <td><i class="swatch" [class.trash]="o.predicted === 'trash'" [class.ok]="o.predicted !== 'trash'"></i>{{ o.predicted }}</td>
                        <td class="num">{{ pct(o.confidence) }}</td>
                        <td class="num dim">{{ orbit(o) }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <p class="dim note">
                A dead satellite parked in a working geostationary slot looks exactly like a working one. A working satellite in
                an orbit full of old debris looks like debris. Orbit alone can't tell these apart.
              </p>
            </section>
          }

          @case ('unknowns') {
            <section class="panel">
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
                They're left out of training because there's no answer to learn from, so these predictions can't be scored.
                Predicting them is what the model is for. Almost all are satellites launched before 2000 whose status was never
                recorded.
              </p>
            </section>
          }

          @case ('method') {
            <div class="row">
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
                  <dd>
                    {{ r.split }}: {{ r.splitDetails.trainRows.toLocaleString() }} objects from
                    {{ r.splitDetails.trainLaunches.toLocaleString() }} launches to train,
                    {{ r.splitDetails.testRows.toLocaleString() }} from {{ r.splitDetails.testLaunches.toLocaleString() }} to test.
                    Every piece of a launch or breakup is on one side.
                  </dd>
                  <dt>Evaluation</dt>
                  <dd>
                    Models compared and tuned by 5-fold cross-validation grouped by launch, then scored once on the held-out
                    test. Trash is the positive class{{
                      r.model.threshold !== undefined ? ', called at a trash score of ' + r.model.threshold + ' or more' : ''
                    }}.
                  </dd>
                  <dt>Model</dt>
                  <dd>
                    {{ r.model.label }}: {{ r.model.trees }} decision trees, at most {{ r.model.params.max_depth ?? 'unlimited' }}
                    questions deep, at least {{ r.model.params.min_samples_leaf }} objects behind every answer{{
                      r.model.classWeight === 'balanced' ? ', classes weighted equally' : ''
                    }}. These settings were picked by cross-validation from 9 candidates, preferring the simplest that scored
                    about as well as the best.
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
                    Starlink is {{ starlinkShare() }} of the working objects in the test. Without it, balanced accuracy drops to
                    {{ pct(r.metrics.excludingStarlink.balancedAccuracy) }}.
                  </li>
                  @if (rareTrash(); as rare) {
                    <li>
                      Where trash is rare, as on {{ rare.scoredOn }}, many of its trash calls are false alarms (precision
                      {{ pct(rare.precision) }}).
                    </li>
                  }
                  <li>Typed-in orbits far from any real object get unreliable answers.</li>
                  <li>Unknown-type objects are left out of training, so their predictions can't be scored.</li>
                  <li>Confidence is the average vote of the model's decision trees. It's a vote share, not a guarantee.</li>
                </ul>
              </section>
            </div>
          }
        }
      </div>

      <p class="dim mono">Generated from the live model's report.json · release {{ r.releaseId }}</p>
    } @else if (error()) {
      <div class="placeholder error" role="alert">Couldn't load the model report: {{ error() }}</div>
    } @else {
      <div class="placeholder" role="status">Loading the model report…</div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 20px;
      width: 100%;
      max-width: 1280px;
    }
    header {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      justify-content: space-between;
      gap: 8px 24px;
    }
    h1 {
      margin-top: 6px;
      font-size: 40px;
    }
    p {
      margin: 0;
    }
    .meta,
    .mono {
      font-family: var(--mono);
      font-size: 12px;
    }
    .meta {
      line-height: 1.6;
      text-align: right;
    }
    .lede {
      max-width: 780px;
      line-height: 1.6;
    }

    /*
     * The selected tab's cards. The scroll margin is the tab bar's height plus the gap, for scrolling back to the top.
     * The min-height keeps the page at least a screen taller than the panel's top: while one tab's cards swap for
     * another's, the panel can be empty for a frame, and a shorter page would make the browser clamp the scroll to 0.
     */
    .tab-panel {
      display: flex;
      flex-direction: column;
      gap: 20px;
      min-height: calc(100vh - 80px);
      scroll-margin-top: 80px;
    }

    .summary {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    /* Four tiles in a row, or two by two: never three and one. */
    .summary .tiles {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
    .sd {
      margin-left: 6px;
      color: var(--text-dim);
      font: 400 12px var(--mono);
    }
    .findings ul {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 12px 28px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .findings li {
      padding-left: 16px;
      background: radial-gradient(circle, var(--cyan) 3px, transparent 3.5px) 0 0.25em / 7px 1em no-repeat;
      color: var(--text-muted);
      font-size: 14px;
      line-height: 1.55;
    }
    .findings strong {
      color: var(--text);
    }

    .row {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 400px), 1fr));
      align-items: start;
      gap: 16px;
    }
    .intro {
      margin: -6px 0 14px;
    }
    .note,
    .notes {
      margin-top: 14px;
      line-height: 1.55;
    }
    .notes {
      display: grid;
      gap: 10px;
      max-width: 900px;
    }

    /* Tables: the base look is .data-table in _components.scss */
    .sub {
      display: block;
      font-size: 11px;
      font-weight: 400;
    }
    .metric {
      display: flex;
      align-items: center;
      gap: 8px;
      color: var(--text);
      font-size: 14px;
    }
    .what,
    .what-inline,
    .desc,
    .formula {
      color: var(--text-dim);
      font-weight: 400;
      line-height: 1.45;
    }
    .what {
      display: block;
    }
    .desc {
      min-width: 260px;
    }
    .formula {
      font: 12px var(--mono);
      white-space: nowrap;
    }
    .scorecard th,
    .compare th {
      white-space: nowrap;
    }
    .scorecard td.num,
    .checks td.num:not(.dim) {
      color: var(--text);
    }
    .scorecard .group th {
      color: var(--cyan);
      font: 500 11px var(--mono);
      letter-spacing: 0.12em;
      text-transform: uppercase;
    }
    .scorecard tbody + tbody .group th {
      padding-top: 18px;
    }
    .group .dim {
      margin-left: 6px;
      font-family: var(--font);
      letter-spacing: 0;
      text-transform: none;
    }
    /* A narrow scorecard moves each description under its metric's name. */
    .scorecard-panel {
      container-type: inline-size;
    }
    .what-inline {
      display: none;
    }
    @container (max-width: 760px) {
      .scorecard .col-what,
      .scorecard .col-formula,
      .scorecard .desc,
      .scorecard .formula {
        display: none;
      }
      .scorecard th {
        white-space: normal;
      }
      .what-inline,
      .formula-inline {
        display: block;
      }
      .formula-inline {
        font: 11px var(--mono);
      }
    }
    /* The row a table is about: the headline score, the deployed model, the reference test */
    .hl {
      background: linear-gradient(90deg, var(--cyan-bg), transparent);
    }
    .hl th {
      box-shadow: inset 2px 0 0 var(--cyan);
      padding-left: 10px;
    }

    /* Confusion matrix */
    .matrix {
      width: calc(100% + 12px);
      margin: -6px;
      border-spacing: 6px;
      font-size: 13px;
    }
    .matrix th {
      padding: 0 4px;
      color: var(--text-dim);
      font-weight: 500;
      text-align: left;
    }
    .matrix tbody th {
      width: 96px;
    }
    .matrix tbody td {
      padding: 12px;
      border-radius: var(--radius-sm);
      background: var(--field);
    }
    .matrix .correct {
      background: var(--cyan-bg);
    }
    .matrix td > span {
      display: block;
    }
    .count {
      font: 700 22px var(--mono);
    }
    .formulas {
      margin-top: 14px;
    }
    .formulas th {
      width: 96px;
    }
    .formulas tr:last-child > * {
      border-bottom: 0;
    }

    /* Model comparison: the deployed model in cyan, the rest in gray */
    .meter-col {
      width: 18%;
      min-width: 100px;
      vertical-align: middle !important;
    }
    .compare td.num {
      color: var(--text-muted);
    }
    .compare td.best {
      color: var(--text);
      font-weight: 700;
    }
    .compare .tag {
      margin-left: 8px;
    }
    .compare tr:not(.hl) .meter > span {
      background: var(--text-dim);
      opacity: 0.55;
    }
    .checks th:first-child {
      min-width: 240px;
    }

    .bar-label .dim {
      display: block;
      font-size: 12px;
    }

    /* Mistakes and unknowns */
    .mistakes td {
      white-space: nowrap;
    }
    .mistakes td:first-child {
      white-space: normal;
      min-width: 180px;
    }
    .swatch {
      display: inline-block;
      width: 8px;
      height: 8px;
      margin-right: 7px;
      border-radius: 50%;
    }
    .trash {
      background: var(--trash);
    }
    .ok {
      background: var(--ok);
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
      height: 8px;
    }
    .part {
      min-width: 4px;
      border-radius: 4px;
    }
    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: 6px 20px;
      margin-top: 10px;
    }
    .unknown-types,
    .limits {
      margin: 12px 0 0;
      padding-left: 18px;
      line-height: 1.7;
    }
    .limits {
      margin: 0;
      font-size: 14px;
    }

    /* Method */
    dl {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 8px 14px;
      margin: 0;
      font-size: 13px;
    }
    dt {
      color: var(--text-dim);
    }
    dd {
      margin: 0;
    }

    @media (max-width: 1200px) {
      .summary .tiles {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    @media (max-width: 800px) {
      h1 {
        font-size: 32px;
      }
      .meta {
        text-align: left;
      }
    }
    @media (max-width: 520px) {
      .summary .tiles {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  `,
})
export class Findings {
  private readonly ml = inject(MlService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly tabBar = viewChild<ElementRef<HTMLElement>>('tabBar');
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');

  protected readonly report = signal<ModelReport | null>(null);
  protected readonly error = signal('');
  protected readonly pct = pct;
  protected readonly fmt = fmt;
  protected readonly spread = spread;
  protected readonly tabs = TABS;
  protected readonly compareColumns = COMPARE;
  protected readonly tab = toSignal(this.route.queryParamMap.pipe(map((params) => toTab(params.get('tab')))), {
    initialValue: 'summary' as TabId,
  });

  /** Tooltips come from the shared glossary, the same text as the Glossary page. */
  protected readonly tips = {
    balancedAccuracy: TERMS.balancedAccuracy.definition,
    precision: TERMS.precision.definition,
    recall: TERMS.recall.definition,
    rocAuc: TERMS.rocAuc.definition,
    matrix: TERMS.confusionMatrix.definition,
  };

  /** The deployed model's entry in the comparison, which holds its cross-validation and test scores. */
  private readonly chosenKey = computed(() => this.report()?.model.key ?? 'random_forest');
  private readonly chosen = computed(() => this.report()?.comparison[this.chosenKey()] ?? null);

  /** One cross-validated score of the deployed model. Balanced accuracy falls back to the headline fields. */
  private cv(name: ScoreName): FoldScore | null {
    const score = this.chosen()?.groupedCv[name];
    if (score) {
      return score;
    }
    const m = this.report()?.metrics;
    return name === 'balancedAccuracy' && m ? { mean: m.groupedCvBalancedAccuracy, std: m.groupedCvBalancedAccuracyStd } : null;
  }

  protected readonly tiles = computed((): Tile[] => {
    const r = this.report();
    if (!r) {
      return [];
    }
    return [
      {
        label: 'Balanced accuracy',
        tip: this.tips.balancedAccuracy,
        format: 'pct',
        score: this.cv('balancedAccuracy'),
        note: `Always guessing scores ${pct(r.metrics.baselineBalancedAccuracy, 0)}`,
      },
      {
        label: 'Precision',
        tip: this.tips.precision,
        format: 'pct',
        score: this.cv('trashPrecision'),
        note: 'Of objects it calls trash, the share that are',
      },
      {
        label: 'Recall',
        tip: this.tips.recall,
        format: 'pct',
        score: this.cv('trashRecall'),
        note: 'Of real trash, the share it catches',
      },
      {
        label: 'ROC-AUC',
        tip: this.tips.rocAuc,
        format: 'dec',
        score: this.cv('rocAuc'),
        note: 'How well it ranks trash above working objects. Guessing scores 0.500',
      },
    ];
  });

  /** Every score for the deployed model. Accuracy and F1 aren't in the report, so they come from the test's confusion matrix. */
  protected readonly scoreGroups = computed((): { title: string; note: string; rows: ScoreRow[] }[] => {
    const r = this.report();
    if (!r) {
      return [];
    }
    const m = r.metrics;
    const [[tn, fp], [fn, tp]] = m.confusionMatrix;
    const total = tn + fp + fn + tp;
    return [
      {
        title: 'Yes/no answers',
        note: `trash at a trash score of ${r.model.threshold ?? 0.5} or more`,
        rows: [
          {
            name: 'Balanced accuracy',
            what: 'Mean of recall and specificity, so both classes count equally. Always guessing scores 50%.',
            format: 'pct',
            cv: this.cv('balancedAccuracy'),
            test: m.balancedAccuracy,
            headline: true,
          },
          {
            name: 'Accuracy',
            what: 'Share of all objects labeled correctly.',
            formula: '(TP + TN) ÷ all',
            format: 'pct',
            cv: null,
            test: ratio(tp + tn, total),
          },
          {
            name: 'Precision',
            what: 'Of objects called trash, the share that are.',
            formula: 'TP ÷ (TP + FP)',
            format: 'pct',
            cv: this.cv('trashPrecision'),
            test: m.trashPrecision,
          },
          {
            name: 'Recall',
            what: 'Of real trash, the share caught. Also called sensitivity.',
            formula: 'TP ÷ (TP + FN)',
            format: 'pct',
            cv: this.cv('trashRecall'),
            test: m.trashRecall,
          },
          {
            name: 'F1 score',
            what: 'Harmonic mean of precision and recall.',
            formula: '2TP ÷ (2TP + FP + FN)',
            format: 'pct',
            cv: null,
            test: ratio(2 * tp, 2 * tp + fp + fn),
          },
          {
            name: 'Specificity',
            what: 'Of working objects, the share left alone.',
            formula: 'TN ÷ (TN + FP)',
            format: 'pct',
            cv: this.cv('notTrashRecall'),
            test: m.notTrashRecall,
          },
        ],
      },
      {
        title: 'Probability scores',
        note: 'the trash score itself, before any cutoff',
        rows: [
          {
            name: 'ROC-AUC',
            what: 'Chance a random trash object scores higher than a random working one. Guessing scores 0.500.',
            format: 'dec',
            cv: this.cv('rocAuc'),
            test: m.rocAuc,
          },
          {
            name: 'PR-AUC',
            what: `Average precision over every cutoff. Guessing scores the trash share, ${dec(ratio(fn + tp, total))}.`,
            format: 'dec',
            cv: this.cv('prAuc'),
            test: m.prAuc,
          },
          {
            name: 'Brier score',
            what: 'Mean squared gap between the trash score and the answer. Lower is better; always saying 0.5 scores 0.250.',
            formula: 'mean (score − answer)²',
            format: 'dec',
            cv: this.cv('brierScore'),
            test: this.chosen()?.test?.brierScore ?? null,
          },
        ],
      },
    ];
  });

  protected readonly matrix = computed(() => {
    const m = this.report()?.metrics;
    if (!m) {
      return null;
    }
    const [[tn, fp], [fn, tp]] = m.confusionMatrix;
    const n = (x: number) => x.toLocaleString();
    return {
      rows: [
        {
          label: 'not trash',
          of: 'working objects',
          cells: [
            { abbr: 'TN', term: 'True negatives', count: tn, share: ratio(tn, tn + fp), correct: true },
            { abbr: 'FP', term: 'False positives', count: fp, share: ratio(fp, tn + fp), correct: false },
          ],
        },
        {
          label: 'trash',
          of: 'trash',
          cells: [
            { abbr: 'FN', term: 'False negatives', count: fn, share: ratio(fn, fn + tp), correct: false },
            { abbr: 'TP', term: 'True positives', count: tp, share: ratio(tp, fn + tp), correct: true },
          ],
        },
      ],
      formulas: [
        { name: 'Precision', formula: 'TP ÷ (TP + FP)', worked: `${n(tp)} ÷ ${n(tp + fp)}`, value: ratio(tp, tp + fp) },
        { name: 'Recall', formula: 'TP ÷ (TP + FN)', worked: `${n(tp)} ÷ ${n(tp + fn)}`, value: ratio(tp, tp + fn) },
        { name: 'Specificity', formula: 'TN ÷ (TN + FP)', worked: `${n(tn)} ÷ ${n(tn + fp)}`, value: ratio(tn, tn + fp) },
      ],
    };
  });

  /** Every model in the comparison, scored by grouped cross-validation, with the best trained model per column marked. */
  protected readonly models = computed(() => {
    const comparison = this.report()?.comparison ?? {};
    const keys = [
      ...MODEL_ORDER.filter((key) => key in comparison),
      ...Object.keys(comparison).filter((key) => !MODEL_ORDER.includes(key)),
    ];
    const best = new Map(
      COMPARE.map((c) => {
        const values = keys
          .filter((key) => key !== 'baseline')
          .map((key) => comparison[key].groupedCv[c.key]?.mean)
          .filter((v): v is number => v !== undefined && v !== null);
        return [c.key, values.length ? (c.lowerIsBetter ? Math.min(...values) : Math.max(...values)) : null];
      }),
    );
    return keys.map((key) => ({
      key,
      label: comparison[key].label,
      chosen: key === this.chosenKey(),
      balanced: comparison[key].groupedCv.balancedAccuracy?.mean ?? null,
      cells: COMPARE.map((c) => {
        const value = comparison[key].groupedCv[c.key]?.mean ?? null;
        return { key: c.key, text: fmt(value, c.format), best: key !== 'baseline' && value !== null && value === best.get(c.key) };
      }),
    }));
  });

  /** The final test, then slices of it and the newest-launch retrain. */
  protected readonly checks = computed((): CheckRow[] => {
    const r = this.report();
    if (!r) {
      return [];
    }
    const m = r.metrics;
    const objects = (s: { notTrash: number; trash: number }) => `${(s.trash + s.notTrash).toLocaleString()} objects`;
    const share = (s: { notTrash: number; trash: number }) => ratio(s.trash, s.trash + s.notTrash);
    const rows: CheckRow[] = [
      {
        name: 'Final held-out test',
        what: `${r.splitDetails.testLaunches.toLocaleString()} launches kept aside from the start and used once`,
        size: objects(m.support),
        trashShare: share(m.support),
        scores: m,
        reference: true,
      },
      {
        name: 'Without Starlink',
        what: 'Thousands of near-identical working satellites that are easy to get right',
        size: objects(m.excludingStarlink.support),
        trashShare: share(m.excludingStarlink.support),
        scores: m.excludingStarlink,
      },
      {
        name: 'Without Fengyun-1C',
        what: 'Leaves out the biggest debris cloud, from a 2007 anti-satellite test',
        size: objects(m.excludingFengyun1c.support),
        trashShare: share(m.excludingFengyun1c.support),
        scores: m.excludingFengyun1c,
      },
      {
        name: 'Per launch',
        what: 'Each launch counts once, however many pieces it left',
        size: `${r.splitDetails.testLaunches.toLocaleString()} launches`,
        trashShare: null,
        scores: this.chosen()?.test?.launchWeighted ?? { balancedAccuracy: m.launchWeightedBalancedAccuracy },
      },
    ];
    const year = r.sensitivity?.launchYear;
    const yearBalanced = year?.balancedAccuracy ?? m.launchYearBalancedAccuracy;
    if (year && !year.skipped && yearBalanced !== null && yearBalanced !== undefined) {
      rows.push({
        name: 'Newest launches',
        what: `Retrained on ${year.trainedOn ?? 'older launches'}, tested on ${year.scoredOn ?? 'the newest year'}`,
        size: year.support ? objects(year.support) : '—',
        trashShare: year.support ? share(year.support) : null,
        scores: { ...year, balancedAccuracy: yearBalanced },
      });
    }
    return rows;
  });

  /** Precision on the newest launches, where trash is rare. Only when it falls well below the final test's. */
  protected readonly rareTrash = computed(() => {
    const r = this.report();
    const year = r?.sensitivity?.launchYear;
    if (!r || !year || year.skipped || !year.support || year.trashPrecision == null || year.notTrashRecall == null) {
      return null;
    }
    const total = year.support.trash + year.support.notTrash;
    if (!total || year.trashPrecision > r.metrics.trashPrecision - 0.1) {
      return null;
    }
    return {
      scoredOn: year.scoredOn ?? 'the newest launches',
      precision: year.trashPrecision,
      recall: year.trashRecall ?? null,
      trashShare: year.support.trash / total,
      falseAlarmRate: 1 - year.notTrashRecall,
    };
  });

  /** Balanced accuracy without the two easiest groups, next to the full final test. */
  protected readonly withoutEasy = computed(() => {
    const m = this.report()?.metrics;
    const starlink = m?.excludingStarlink.balancedAccuracy;
    const fengyun = m?.excludingFengyun1c.balancedAccuracy;
    return m && starlink != null && fengyun != null ? { full: m.balancedAccuracy, starlink, fengyun } : null;
  });

  /** Random split vs. split by launch, both cross-validated, so the gap is like for like. */
  protected readonly leakGap = computed(() => {
    const m = this.report()?.metrics;
    return m ? ((m.randomSplitBalancedAccuracy - m.groupedCvBalancedAccuracy) * 100).toFixed(1) : '';
  });

  protected readonly kinds = computed(() => {
    const byKind = this.report()?.metrics.recallByKind ?? {};
    const counts = this.chosen()?.correctByKind ?? {};
    return Object.keys(KINDS)
      .filter((key) => key in byKind)
      .map((key) => ({ key, name: KINDS[key], value: byKind[key], rows: counts[key]?.rows ?? null }));
  });
  private readonly trashKinds = computed(() => this.kinds().filter((k) => k.key !== WORKING_KIND));
  protected readonly hardest = computed(() => [...this.trashKinds()].sort((a, b) => a.value - b.value)[0] ?? null);
  protected readonly easiest = computed(() => [...this.trashKinds()].sort((a, b) => b.value - a.value)[0] ?? null);

  protected readonly importances = computed(() => {
    const entries = Object.entries(this.report()?.permutationImportances ?? {})
      .map(([key, v]) => [key, Math.max(v.mean, 0)] as const)
      .sort((a, b) => b[1] - a[1]);
    const max = entries[0]?.[1] || 1;
    return entries.map(([key, value]) => ({ name: FEATURES[key] ?? key, value, width: (value / max) * 100 }));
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
  /** The inputs as a sentence: "perigee, apogee, inclination and period". */
  protected readonly featureList = computed(() => {
    const names = (this.report()?.features ?? []).map((f) => (FEATURES[f] ?? f).toLowerCase());
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
  });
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

  /** Shows a tab and puts it in the URL. Replaces the history entry, like the Data page's filters. */
  protected select(id: TabId) {
    if (id === this.tab()) {
      return;
    }
    // Scrolled down past the start of the cards, with the tab bar stuck to the top: go back to the start, so the new tab
    // opens at its first card instead of partway down.
    const bar = this.tabBar()?.nativeElement;
    const panel = this.panel()?.nativeElement;
    if (bar && panel && panel.getBoundingClientRect().top < bar.getBoundingClientRect().bottom) {
      panel.scrollIntoView({ block: 'start' });
    }
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: id === 'summary' ? null : id },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Arrow keys, Home and End move between tabs and select them, the usual keyboard pattern for tabs. */
  protected onTabKey(event: KeyboardEvent) {
    const buttons = Array.from(this.tabBar()?.nativeElement.querySelectorAll<HTMLElement>('[role="tab"]') ?? []);
    const i = buttons.indexOf(event.currentTarget as HTMLElement);
    const last = buttons.length - 1;
    const moves: Record<string, number> = { ArrowRight: i === last ? 0 : i + 1, ArrowLeft: i === 0 ? last : i - 1, Home: 0, End: last };
    const next = moves[event.key];
    if (i < 0 || next === undefined) {
      return;
    }
    event.preventDefault();
    buttons[next].focus();
    this.select(TABS[next].id);
  }

  protected date(iso: string) {
    return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  protected orbit(o: RankedObject) {
    return `${Math.round(o.perigee).toLocaleString()}–${Math.round(o.apogee).toLocaleString()} km · ${o.inclination.toFixed(1)}°`;
  }
}
