import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { CatalogRow, Label, hasPosition } from '../../models/catalog.model';
import { Verdict } from '../../models/ml.model';
import { CatalogService } from '../../services/catalog.service';
import { MlService } from '../../services/ml.service';
import { TERMS } from '../../models/glossary';

/**
 * What opens the dialog prefilled: a catalog row the caller already has (the Data grid), or just a NORAD ID to
 * look up (the globe's selected object). With neither, it opens empty.
 */
export interface CategorizeData {
  row?: CatalogRow;
  noradId?: number;
}

/** What the dialog closes with when someone presses "Show on globe". The opener decides how to get there. */
export interface CategorizeResult {
  showOnGlobe: number;
}

const MAX_MATCHES = 8;

const labelText = (label: Label) => (label === null ? 'Unknown' : label === 'trash' ? 'Trash' : 'Not trash');

/**
 * Pick a catalog object or enter an orbit, and get the model's verdict.
 * Goes Angular → Express → Python ML service and back.
 */
@Component({
  selector: 'app-categorize-dialog',
  imports: [MatDialogModule, MatIconModule, ReactiveFormsModule],
  template: `
    <header>
      <div>
        <span class="eyebrow">Categorization console</span>
        <h2>Is it trash?</h2>
      </div>
      <button type="button" class="close" mat-dialog-close aria-label="Close"><mat-icon>close</mat-icon></button>
    </header>

    <div class="row">
      <form [formGroup]="form" (ngSubmit)="submit()">
        <div class="toggle" role="group" aria-label="Input">
          <button type="button" class="chip" [class.active]="mode() === 'catalog'" (click)="mode.set('catalog')">
            Catalog object
          </button>
          <button type="button" class="chip" [class.active]="mode() === 'orbit'" (click)="enterOrbit()">
            Enter an orbit
          </button>
        </div>

        @if (mode() === 'catalog') {
          <div class="search">
            <label class="field">
              Catalog object
              <input
                class="input"
                type="search"
                placeholder="Search by name or NORAD ID"
                [value]="query()"
                (input)="search($any($event.target).value)"
              />
            </label>
            @if (query() && !picked()) {
              <ul class="matches" role="listbox">
                @if (catalogStatus() === 'loading') {
                  <li class="dim">Loading the catalog…</li>
                } @else if (catalogStatus() === 'error') {
                  <li class="error">Couldn't load the catalog.</li>
                } @else {
                  @for (row of matches(); track row.noradId) {
                    <li>
                      <button type="button" role="option" (click)="pick(row)">
                        <span>{{ row.name }}</span>
                        <span class="dim">{{ row.noradId }} · {{ row.type }}</span>
                      </button>
                    </li>
                  } @empty {
                    <li class="dim">No in-orbit object matches.</li>
                  }
                }
              </ul>
            }
          </div>
        }

        <div class="grid">
          @for (field of fields; track field.name) {
            <label class="field">
              <span class="tip" tabindex="0" [attr.data-tip]="field.tip">{{ field.label }}</span>
              <input class="input" type="number" [formControlName]="field.name" />
            </label>
          }
        </div>
        <button class="btn" type="submit" [disabled]="form.invalid || loading() || picked()?.hasOrbitalValues === false">
          {{ loading() ? 'Categorizing…' : 'Categorize' }}
        </button>
      </form>

      <section class="verdict" aria-live="polite">
        @if (picked(); as row) {
          <div class="object">
            <dl>
              <dt>Object</dt><dd>{{ row.name }} ({{ row.noradId }})</dd>
              <dt>Catalog says</dt><dd>{{ labelText(row.label) }}</dd>
            </dl>
            @if (onGlobe()) {
              <button type="button" class="btn ghost" (click)="showOnGlobe(row)">
                <mat-icon>public</mat-icon>Show on globe
              </button>
            }
          </div>
          @if (!row.hasOrbitalValues) {
            <p class="dim">The catalog has no orbital values for this object, so it can't be categorized.</p>
          }
        }
        @if (error()) {
          <div class="placeholder error" role="alert">{{ error() }}</div>
        } @else if (prediction() === null) {
          <div class="placeholder">
            {{ mode() === 'catalog' && !picked() ? 'Pick a catalog object, or enter an orbit.' : 'Press Categorize.' }}
          </div>
        } @else if (prediction(); as verdict) {
          <div class="result" [class.trash]="verdict.isTrash">
            <span class="output">{{ verdict.isTrash ? 'TRASH' : 'NOT TRASH' }}</span>
            <span class="confidence">
              <span class="tip" tabindex="0" [attr.data-tip]="confidenceTip">Confidence {{ (verdict.confidence * 100).toFixed(0) }}%</span>
            </span>
            @if (picked()?.label; as label) {
              <span class="agreement" [class.disagrees]="(label === 'trash') !== verdict.isTrash">
                {{ (label === 'trash') === verdict.isTrash ? 'Matches the catalog' : 'The catalog says ' + labelText(label).toLowerCase() }}
              </span>
            }
            <span class="dim">Model {{ verdict.modelVersion }} · from the four orbit values alone</span>
          </div>
        }
      </section>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 20px;
      padding: 24px;
      color: var(--text);
    }
    header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
    }
    h2 {
      margin: 6px 0 0;
      font-size: 28px;
    }
    .close {
      display: flex;
      padding: 6px;
      border: 0;
      border-radius: 50%;
      background: transparent;
      color: var(--text-muted);
      cursor: pointer;
    }
    .close:hover {
      color: var(--text);
      background: var(--field);
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: 24px;
    }
    form {
      flex: 1 1 340px;
      display: flex;
      flex-direction: column;
      gap: 18px;
    }
    .toggle {
      display: flex;
      gap: 6px;
    }
    .search {
      position: relative;
    }
    .matches {
      position: absolute;
      left: 0;
      right: 0;
      top: calc(100% + 4px);
      z-index: 2;
      max-height: 280px;
      overflow-y: auto;
      margin: 0;
      padding: 6px;
      list-style: none;
      border: 1px solid var(--line-strong);
      border-radius: var(--radius-sm);
      background: var(--tooltip);
      font-size: 13px;
    }
    .matches li.dim,
    .matches li.error {
      padding: 8px 10px;
    }
    .matches li.error {
      color: var(--trash-text);
    }
    .matches button {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      width: 100%;
      padding: 8px 10px;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: var(--text);
      font: inherit;
      text-align: left;
      cursor: pointer;
    }
    .matches button:hover,
    .matches button:focus-visible {
      background: var(--cyan-bg);
      outline: none;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 16px;
    }
    .verdict {
      flex: 1 1 300px;
      min-height: 300px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .object {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
    }
    .object .btn mat-icon {
      width: 18px;
      height: 18px;
      font-size: 18px;
    }
    dl {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 6px 12px;
      margin: 0;
      font-size: 13px;
    }
    dt {
      color: var(--text-dim);
    }
    dd {
      margin: 0;
    }
    .placeholder,
    .result {
      flex: 1;
    }
    .result {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 10px;
      text-align: center;
    }
    .output {
      font: 700 48px var(--mono);
      color: var(--ok);
    }
    .result.trash .output {
      color: var(--trash);
    }
    .confidence {
      color: var(--text-muted);
    }
    .agreement {
      color: var(--ok);
      font-size: 14px;
    }
    .agreement.disagrees {
      color: var(--trash-text);
    }
  `,
})
export class CategorizeDialog {
  private readonly ml = inject(MlService);
  private readonly catalog = inject(CatalogService);
  private readonly data = inject<CategorizeData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject<MatDialogRef<CategorizeDialog, CategorizeResult>>(MatDialogRef);

  protected readonly labelText = labelText;
  /** Whether the picked object has a position the globe can show. */
  protected readonly onGlobe = computed(() => {
    const row = this.picked();
    return row !== null && hasPosition(row);
  });
  protected readonly confidenceTip = TERMS.confidence.definition;
  protected readonly fields = [
    { name: 'perigee', label: 'Perigee (km)', tip: TERMS.perigee.definition },
    { name: 'apogee', label: 'Apogee (km)', tip: TERMS.apogee.definition },
    { name: 'inclination', label: 'Inclination (°)', tip: TERMS.inclination.definition },
    { name: 'period', label: 'Period (min)', tip: TERMS.period.definition },
  ] as const;

  protected readonly form = inject(FormBuilder).nonNullable.group({
    perigee: [0, [Validators.required, Validators.min(0)]],
    apogee: [0, [Validators.required, Validators.min(0)]],
    inclination: [0, [Validators.required, Validators.min(0), Validators.max(180)]],
    period: [0, [Validators.required, Validators.min(1)]],
  });

  protected readonly mode = signal<'catalog' | 'orbit'>('catalog');
  protected readonly query = signal('');
  /** The catalog object whose orbit is in the form. Cleared when someone edits a value by hand. */
  protected readonly picked = signal<CatalogRow | null>(null);
  protected readonly prediction = signal<Verdict | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly loading = signal(false);

  /** Every in-orbit object, loaded on the first search. Several MB, so not before someone types. */
  private readonly rows = signal<CatalogRow[]>([]);
  protected readonly catalogStatus = signal<'idle' | 'loading' | 'ready' | 'error'>('idle');
  protected readonly matches = computed(() => {
    const q = this.query().trim().toLowerCase();
    if (!q) {
      return [];
    }
    const byId = /^\d+$/.test(q);
    const found: CatalogRow[] = [];
    for (const row of this.rows()) {
      if (byId ? String(row.noradId).startsWith(q) : row.name.toLowerCase().includes(q)) {
        found.push(row);
        if (found.length === MAX_MATCHES) {
          break;
        }
      }
    }
    return found;
  });

  constructor() {
    this.form.valueChanges.subscribe(() => {
      this.picked.set(null);
      this.prediction.set(null);
    });

    if (this.data?.row) {
      this.pick(this.data.row);
    } else if (this.data?.noradId) {
      this.catalog.object(this.data.noradId).subscribe({
        next: (row) => this.pick(row),
        error: (error: HttpErrorResponse) => this.error.set(error.error?.message ?? error.message),
      });
    }
  }

  protected search(value: string) {
    this.query.set(value);
    this.picked.set(null);
    this.prediction.set(null);
    if (this.catalogStatus() === 'idle') {
      this.catalogStatus.set('loading');
      this.catalog.objects().subscribe({
        next: (rows) => {
          this.rows.set(rows);
          this.catalogStatus.set('ready');
        },
        error: () => this.catalogStatus.set('error'),
      });
    }
  }

  /** Fills the form with a catalog object's orbit. emitEvent false, so filling it doesn't count as an edit. */
  protected pick(row: CatalogRow) {
    this.mode.set('catalog');
    this.query.set(row.name);
    this.form.setValue(
      {
        perigee: row.perigee ?? 0,
        apogee: row.apogee ?? 0,
        inclination: row.inclination ?? 0,
        period: row.period ?? 0,
      },
      { emitEvent: false },
    );
    this.picked.set(row);
    this.prediction.set(null);
    this.error.set(null);
  }

  protected showOnGlobe(row: CatalogRow) {
    this.dialogRef.close({ showOnGlobe: row.noradId });
  }

  protected enterOrbit() {
    this.mode.set('orbit');
    this.query.set('');
    this.picked.set(null);
    this.prediction.set(null);
  }

  protected submit() {
    const orbit = this.form.getRawValue();
    const picked = this.picked();
    const stillSelected = () =>
      this.picked() === picked && this.fields.every(({ name }) => this.form.controls[name].value === orbit[name]);
    this.loading.set(true);
    this.error.set(null);
    this.ml.predict(orbit, picked?.noradId).subscribe({
      next: (verdict) => {
        if (picked) {
          this.catalog.recordPrediction(picked.noradId, verdict);
        }
        if (stillSelected()) {
          this.prediction.set(verdict);
        }
        this.loading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        if (stillSelected()) {
          this.error.set(error.error?.message ?? error.message);
        }
        this.loading.set(false);
      },
    });
  }
}
