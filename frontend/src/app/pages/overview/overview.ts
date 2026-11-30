import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CatalogSummary, Regime } from '../../models/catalog.model';
import { Categorization, ModelReport } from '../../models/ml.model';
import { AuthService } from '../../services/auth.service';
import { CatalogService } from '../../services/catalog.service';
import { MlService } from '../../services/ml.service';

/** What each orbit regime means (regimeFor in backend/src/app/services/catalog.service.ts). */
const REGIME_NAMES: Record<Regime, string> = {
  LEO: 'Low (LEO)',
  MEO: 'Medium (MEO)',
  GEO: 'Geostationary (GEO)',
  HEO: 'Elliptical (HEO)',
};
const REGIME_TIPS: Record<Regime, string> = {
  LEO: 'Low Earth orbit: the whole orbit below 2,000 km. Home to the ISS, Starlink and most debris.',
  MEO: 'Medium Earth orbit: between 2,000 km and the GEO region. Mostly navigation satellites (GPS, Galileo).',
  GEO: 'Geostationary region, about 35,800 km up, including the graveyard orbits just above it.',
  HEO: 'Highly elliptical: orbits that cross regions, like transfer orbits and Molniya orbits.',
};

/** The first page after login: catalog and model summary. Tiles link to the matching Data view. */
@Component({
  selector: 'app-overview',
  imports: [RouterLink],
  template: `
    <span class="eyebrow">Catalog overview</span>
    <h1>Welcome back, {{ name() }}.</h1>

    @if (error()) {
      <div class="placeholder error">Couldn't load the catalog summary: {{ error() }}</div>
    }

    <div class="tiles">
      <a class="panel tile link" routerLink="/data">
        <span class="muted">Objects in orbit</span>
        <span class="value">{{ count(summary()?.inOrbit) }}</span>
        <span class="dim">of {{ count(summary()?.catalog) }} ever cataloged</span>
      </a>
      <a class="panel tile link" routerLink="/data" [queryParams]="{ filter: 'trash' }">
        <span class="muted">Trash</span>
        <span class="value trash">{{ trashShare() }}</span>
        <span class="dim">{{ count(summary()?.labels?.trash) }} objects the catalog says are trash</span>
      </a>
      <a class="panel tile link" routerLink="/findings">
        <span class="muted">
          <span class="tip" tabindex="0" [attr.data-tip]="accuracyTip">Model accuracy</span>
        </span>
        @if (report(); as r) {
          <span class="value">{{ (r.metrics.groupedCvBalancedAccuracy * 100).toFixed(0) }}%</span>
          <span class="dim">Right on trash and working objects alike, averaged over 5 rounds on launches it never saw</span>
          <span class="dim">
            Always guessing scores {{ (r.metrics.baselineBalancedAccuracy * 100).toFixed(0) }}% · model
            {{ r.modelVersion }} · Findings →
          </span>
        } @else {
          <span class="value">—</span>
          <span class="dim">{{ reportError() ? 'Model service offline' : 'Loading the model report…' }}</span>
        }
      </a>
      <a class="panel tile link" routerLink="/data" [queryParams]="{ filter: 'unknown' }">
        <span class="muted">Unknown</span>
        <span class="value unknown">{{ count(summary()?.labels?.unknown) }}</span>
        <span class="dim">Type or working status never recorded · Review →</span>
      </a>
    </div>

    <div class="row">
      <section class="panel">
        <h2>Trash share by orbit</h2>
        @for (r of regimeRows(); track r.regime) {
          <div class="regime">
            <span class="tip" tabindex="0" [attr.data-tip]="r.tip">{{ r.name }}</span>
            <span class="track"><span class="fill" [style.width.%]="r.share * 100"></span></span>
            <span class="share">{{ (r.share * 100).toFixed(0) }}%</span>
            <span class="dim detail">
              {{ r.trash.toLocaleString() }} of {{ r.total.toLocaleString() }} objects{{
                r.unknown ? ' · ' + r.unknown.toLocaleString() + ' unknown' : ''
              }}
            </span>
          </div>
        } @empty {
          @for (regime of regimes; track regime) {
            <div class="regime">
              <span>{{ regime }}</span>
              <div class="placeholder-bar"></div>
            </div>
          }
        }
        <p class="dim note">What the catalog says, for objects in Earth orbit. Objects with no recorded orbit are left out.</p>
      </section>
      <section class="panel wide">
        <h2>Recent categorizations</h2>
        @if (recent(); as runs) {
          @if (runs.length) {
            <table class="recent">
              <thead>
                <tr>
                  <th scope="col">Object</th>
                  <th scope="col">Model says</th>
                  <th scope="col">Catalog says</th>
                  <th scope="col">Who</th>
                  <th scope="col" class="num">When</th>
                </tr>
              </thead>
              <tbody>
                @for (run of runs; track run.createdAt) {
                  <tr>
                    <td>
                      @if (run.name) {
                        {{ run.name }} <span class="dim">{{ run.noradId }}</span>
                      } @else {
                        Typed-in orbit
                        <span class="dim">{{ run.perigee.toLocaleString() }}–{{ run.apogee.toLocaleString() }} km · {{ run.inclination }}°</span>
                      }
                    </td>
                    <td [class.trash]="run.isTrash" [class.ok]="!run.isTrash">
                      {{ run.isTrash ? 'Trash' : 'Not trash' }}
                      <span class="dim">{{ (run.confidence * 100).toFixed(0) }}%</span>
                    </td>
                    <td>
                      @if (run.catalogLabel; as label) {
                        <span [class.disagrees]="(label === 'trash') !== run.isTrash">
                          {{ label === 'trash' ? 'Trash' : 'Not trash' }}
                          @if ((label === 'trash') !== run.isTrash) {
                            · disagrees
                          }
                        </span>
                      } @else {
                        <span class="dim">{{ run.noradId ? 'Unknown' : '—' }}</span>
                      }
                    </td>
                    <td class="dim">{{ run.userEmail.split('@')[0] }}</td>
                    <td class="num dim">{{ ago(run.createdAt) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          } @else {
            <div class="placeholder">
              No categorizations yet. Open Categorize, pick an object or type in an orbit, and the result shows up here
              for the whole team.
            </div>
          }
        } @else {
          <div class="placeholder">{{ recentError() ? "Couldn't load recent categorizations" : 'Loading…' }}</div>
        }
      </section>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    h1 {
      font-size: 40px;
    }
    .link {
      color: inherit;
      text-decoration: none;
      transition: border-color 0.2s;
    }
    .link:hover,
    .link:focus-visible {
      border-color: var(--line-strong);
    }
    .value.trash {
      color: var(--trash-text);
    }
    .value.unknown {
      color: var(--violet-light);
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: 16px;
    }
    .row .panel {
      flex: 1 1 300px;
    }
    .row .wide {
      flex-grow: 2;
    }
    .regime {
      display: grid;
      grid-template-columns: 132px 1fr 44px;
      align-items: center;
      gap: 4px 12px;
      margin-bottom: 14px;
      font-weight: 600;
    }
    .regime .placeholder-bar {
      grid-column: 2 / -1;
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
      background: var(--trash);
    }
    .share {
      font-family: var(--mono);
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .detail {
      grid-column: 2 / -1;
      font-weight: 400;
      font-size: 12px;
    }
    .note {
      margin: 4px 0 0;
      font-size: 12px;
    }
    .recent {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    .recent th {
      color: var(--text-dim);
      font-weight: 500;
      text-align: left;
    }
    .recent th,
    .recent td {
      padding: 7px 10px 7px 0;
      border-bottom: 1px solid var(--line);
    }
    .recent .num {
      text-align: right;
    }
    .recent .trash,
    .recent .disagrees {
      color: var(--trash-text);
    }
    .recent .ok {
      color: var(--ok);
    }
  `,
})
export class Overview {
  private readonly auth = inject(AuthService);
  private readonly catalog = inject(CatalogService);
  private readonly ml = inject(MlService);

  protected readonly name = computed(() => this.auth.email()?.split('@')[0] ?? 'there');
  protected readonly regimes = ['LEO', 'MEO', 'GEO', 'HEO'];

  protected readonly summary = signal<CatalogSummary | null>(null);
  protected readonly error = signal('');
  protected readonly report = signal<ModelReport | null>(null);
  protected readonly accuracyTip =
    'Balanced accuracy, cross-validated: the average of how much real trash the model catches and how many working objects it gets right, over 5 rounds of training on some launches and testing on others.';
  protected readonly reportError = signal(false);
  protected readonly recent = signal<Categorization[] | null>(null);
  protected readonly recentError = signal(false);
  protected readonly regimeRows = computed(() =>
    (this.summary()?.regimes ?? []).map((r) => ({
      ...r,
      share: r.total ? r.trash / r.total : 0,
      name: REGIME_NAMES[r.regime],
      tip: REGIME_TIPS[r.regime],
    })),
  );
  protected readonly trashShare = computed(() => {
    const s = this.summary();
    return s && s.inOrbit ? `${((s.labels.trash / s.inOrbit) * 100).toFixed(1)}%` : '—';
  });

  constructor() {
    this.catalog.summary().subscribe({
      next: (summary) => this.summary.set(summary),
      error: (error: HttpErrorResponse) => this.error.set(error.error?.message ?? error.message),
    });
    // Separate from the summary: the catalog still shows when the ML service is down
    this.ml.report().subscribe({
      next: (report) => this.report.set(report),
      error: () => this.reportError.set(true),
    });
    this.ml.recentCategorizations().subscribe({
      next: (runs) => this.recent.set(runs),
      error: () => this.recentError.set(true),
    });
  }

  /** "just now", "5 min ago", "3 h ago", then the date. */
  protected ago(iso: string) {
    const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
    if (minutes < 1) {
      return 'just now';
    }
    if (minutes < 60) {
      return `${minutes} min ago`;
    }
    if (minutes < 24 * 60) {
      return `${Math.round(minutes / 60)} h ago`;
    }
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  protected count(n: number | undefined) {
    return n === undefined ? '—' : n.toLocaleString();
  }
}
