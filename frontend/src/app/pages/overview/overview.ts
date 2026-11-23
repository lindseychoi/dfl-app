import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CatalogSummary } from '../../models/catalog.model';
import { AuthService } from '../../services/auth.service';
import { CatalogService } from '../../services/catalog.service';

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
        <span class="dim">{{ count(summary()?.labels?.trash) }} objects, by catalog label</span>
      </a>
      <div class="panel tile">
        <span class="muted">Balanced accuracy</span>
        <span class="value">—</span>
        <span class="dim">Once the model is trained</span>
      </div>
      <a class="panel tile link" routerLink="/data" [queryParams]="{ filter: 'unknown' }">
        <span class="muted">Unknown</span>
        <span class="value unknown">{{ count(summary()?.labels?.unknown) }}</span>
        <span class="dim">No catalog label · Review →</span>
      </a>
    </div>

    <div class="row">
      <section class="panel">
        <h2>Trash share by orbit</h2>
        @for (regime of regimes; track regime) {
          <div class="regime">
            <span>{{ regime }}</span>
            <div class="placeholder-bar"></div>
          </div>
        }
      </section>
      <section class="panel wide">
        <h2>Recent categorizations</h2>
        <div class="placeholder">No categorizations yet.</div>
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
      grid-template-columns: 48px 1fr;
      align-items: center;
      gap: 12px;
      margin-bottom: 14px;
      font-weight: 600;
    }
  `,
})
export class Overview {
  private readonly auth = inject(AuthService);
  private readonly catalog = inject(CatalogService);

  protected readonly name = computed(() => this.auth.email()?.split('@')[0] ?? 'there');
  protected readonly regimes = ['LEO', 'MEO', 'GEO', 'HEO'];

  protected readonly summary = signal<CatalogSummary | null>(null);
  protected readonly error = signal('');
  protected readonly trashShare = computed(() => {
    const s = this.summary();
    return s && s.inOrbit ? `${((s.labels.trash / s.inOrbit) * 100).toFixed(1)}%` : '—';
  });

  constructor() {
    this.catalog.summary().subscribe({
      next: (summary) => this.summary.set(summary),
      error: (error: HttpErrorResponse) => this.error.set(error.error?.message ?? error.message),
    });
  }

  protected count(n: number | undefined) {
    return n === undefined ? '—' : n.toLocaleString();
  }
}
