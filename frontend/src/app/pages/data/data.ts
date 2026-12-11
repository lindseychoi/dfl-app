import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, Router } from '@angular/router';
import { AgGridAngular } from 'ag-grid-angular';
import {
  AllCommunityModule,
  ColDef,
  GridApi,
  CellKeyDownEvent,
  FullWidthCellKeyDownEvent,
  GridReadyEvent,
  IRowNode,
  ModuleRegistry,
  colorSchemeDark,
  themeQuartz,
} from 'ag-grid-community';
import { map } from 'rxjs';
import { CatalogRow } from '../../models/catalog.model';
import { AuthService } from '../../services/auth.service';
import { CatalogService } from '../../services/catalog.service';
import { CategorizeData, CategorizeDialog, CategorizeResult } from '../globe/categorize-dialog';

ModuleRegistry.registerModules([AllCommunityModule]);

/** The filter chips. The selected one is in the URL (?filter=unknown), so Overview tiles can link to a view. */
type Filter = 'all' | 'trash' | 'not_trash' | 'disagrees' | 'unknown';
const FILTERS: { id: Filter; name: string; matches: (row: CatalogRow) => boolean }[] = [
  { id: 'all', name: 'All', matches: () => true },
  { id: 'trash', name: 'Catalog: trash', matches: (row) => row.label === 'trash' },
  { id: 'not_trash', name: 'Catalog: not trash', matches: (row) => row.label === 'not_trash' },
  { id: 'disagrees', name: 'Model disagrees with catalog', matches: (row) => row.disagrees },
  { id: 'unknown', name: 'Unknown', matches: (row) => row.label === null },
];
const isFilter = (value: string | null): value is Filter => FILTERS.some((f) => f.id === value);

const TYPES: Record<string, string> = { PAY: 'Payload', 'R/B': 'Rocket body', DEB: 'Debris', UNK: 'Unknown' };
/** CelesTrak operational status codes. */
const STATUSES: Record<string, string> = {
  '+': 'Operational',
  '-': 'Nonoperational',
  P: 'Partially operational',
  B: 'Backup',
  S: 'Spare',
  X: 'Extended mission',
  D: 'Decayed',
  '?': 'Unknown',
};
const LABELS = { trash: 'Trash', not_trash: 'Not trash' };

const number = (digits: number) => (p: { value: number | null }) =>
  p.value === null ? '—' : p.value.toLocaleString(undefined, { maximumFractionDigits: digits });

/** Only the name, NORAD ID and launch are searched, so typing "trash" doesn't match every label. */
const searched = (p: { value: unknown }) => String(p.value ?? '');

/** The app's dark glass look, from the tokens in _tokens.scss. */
const THEME = themeQuartz.withPart(colorSchemeDark).withParams({
  accentColor: 'var(--cyan)',
  backgroundColor: 'var(--panel-flat)',
  foregroundColor: 'var(--text)',
  borderColor: 'var(--line)',
  chromeBackgroundColor: 'rgba(22, 32, 58, 0.7)',
  headerTextColor: 'var(--text-dim)',
  oddRowBackgroundColor: 'rgba(127, 220, 255, 0.03)',
  fontFamily: 'var(--font)',
  fontSize: 13,
  wrapperBorderRadius: 'var(--radius)',
});

/** Every in-orbit object with its catalog label (and the model's verdict once there is one). Loaded once, filtered in the browser. */
@Component({
  selector: 'app-data',
  imports: [AgGridAngular],
  template: `
    <header>
      <div>
        <span class="eyebrow">Satellite catalog</span>
        <h1>Every object in orbit: what the catalog says, and what the model says</h1>
        <p class="dim hint">Click a row, or press Enter on it, to categorize that object or find it on the globe.</p>
      </div>
      @if (auth.isAdmin()) {
        <button type="button" class="btn ghost" disabled>Pull latest catalog</button>
      }
    </header>

    <div class="toolbar">
      <input
        class="input"
        type="search"
        placeholder="Name, catalog # or launch ID"
        aria-label="Search the catalog"
        (input)="search.set($any($event.target).value)"
      />
      @for (chip of chips(); track chip.id) {
        <button
          type="button"
          class="chip"
          [class.active]="filter() === chip.id"
          [disabled]="chip.id === 'disagrees' && !hasModel()"
          [title]="chip.id === 'disagrees' && !hasModel() ? 'Available once the model is trained' : ''"
          (click)="select(chip.id)"
        >
          {{ chip.name }} <span class="count">{{ chip.count?.toLocaleString() }}</span>
        </button>
      }
    </div>

    @if (filter() === 'unknown') {
      <p class="dim note">
        Unknown objects have no conclusion, because the catalog doesn't say what they are or whether they still work. Most
        are satellites launched before 2000 with no status listed. The model predicts whether each one is trash from its
        orbit.
      </p>
    }

    @if (error()) {
      <div class="placeholder error grid">Couldn't load the catalog: {{ error() }}</div>
    } @else {
      <ag-grid-angular
        class="grid"
        [theme]="theme"
        [rowData]="rows()"
        [columnDefs]="columns()"
        [defaultColDef]="defaultColDef"
        [loading]="rows() === undefined"
        [pagination]="true"
        [paginationPageSize]="50"
        [paginationPageSizeSelector]="[25, 50, 100]"
        [quickFilterText]="search()"
        [isExternalFilterPresent]="isFiltered"
        [doesExternalFilterPass]="passesFilter"
        (gridReady)="onGridReady($event)"
        (rowClicked)="categorize($event.data)"
        (cellKeyDown)="onCellKey($event)"
      />
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 18px;
      flex: 1;
    }
    header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      flex-wrap: wrap;
      gap: 16px;
    }
    h1 {
      margin-top: 6px;
      font-size: 32px;
    }
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    .toolbar .input {
      width: 300px;
      height: 38px;
    }
    .chip:disabled {
      cursor: not-allowed;
      opacity: 0.5;
    }
    .count {
      margin-left: 4px;
      font-family: var(--mono);
      color: var(--text-dim);
    }
    .note {
      margin: -6px 0 0;
      max-width: 760px;
    }
    .grid {
      flex: 1;
      min-height: 560px;
    }
    .hint {
      margin: 6px 0 0;
    }
    /* Every row opens the Categorize dialog */
    :host ::ng-deep .ag-row {
      cursor: pointer;
    }
    /* Grid cells are rendered by AG Grid, outside this component's style scope. */
    :host ::ng-deep .mono {
      font-family: var(--mono);
    }
    :host ::ng-deep .verdict-trash {
      color: var(--trash-text);
    }
    :host ::ng-deep .verdict-not_trash {
      color: var(--ok);
    }
    :host ::ng-deep .verdict-unknown {
      color: var(--violet-light);
    }
    @media (max-width: 800px) {
      .toolbar .input {
        width: 100%;
      }
    }
  `,
})
export class Data {
  protected readonly auth = inject(AuthService);
  private readonly catalog = inject(CatalogService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly dialog = inject(MatDialog);

  protected readonly theme = THEME;
  /** undefined while loading */
  protected readonly rows = signal<CatalogRow[] | undefined>(undefined);
  protected readonly error = signal('');
  protected readonly search = signal('');
  protected readonly filter = toSignal(
    this.route.queryParamMap.pipe(map((params) => (isFilter(params.get('filter')) ? params.get('filter') : 'all') as Filter)),
    { initialValue: 'all' as Filter },
  );

  protected readonly hasModel = computed(() => this.rows()?.some((row) => row.prediction !== null) ?? false);
  protected readonly chips = computed(() => {
    const rows = this.rows();
    return FILTERS.map((f) => ({ ...f, count: rows?.filter(f.matches).length }));
  });

  protected readonly defaultColDef: ColDef<CatalogRow> = { sortable: true, resizable: true, getQuickFilterText: () => '' };
  /** Model columns appear once objects have predictions (plan.md §9 step 8). */
  protected readonly columns = computed((): ColDef<CatalogRow>[] => [
    {
      field: 'noradId',
      headerName: 'Catalog #',
      headerTooltip: 'NORAD catalog number: the ID every tracked object gets, in the order they were cataloged',
      width: 110,
      sort: 'asc',
      cellClass: 'mono',
      getQuickFilterText: searched,
    },
    {
      field: 'label',
      headerName: 'Catalog says',
      headerTooltip: 'Worked out from the catalog\'s type and status: debris, rocket bodies and dead satellites are trash',
      width: 130,
      valueFormatter: (p) => (p.value === null ? 'Unknown' : LABELS[p.value as keyof typeof LABELS]),
      cellClass: (p) => `verdict-${p.value ?? 'unknown'}`,
    },
    { field: 'type', headerName: 'Type', width: 130, valueFormatter: (p) => TYPES[p.value] ?? p.value },
    // Type and status are what the conclusion is worked out from (shared/trash-definition.json)
    {
      field: 'opsStatus',
      headerName: 'Status',
      headerTooltip: 'Whether a satellite still works, as the catalog records it. Blank means never recorded.',
      width: 160,
      valueFormatter: (p) => (p.value === null ? '—' : (STATUSES[p.value] ?? p.value)),
    },
    // The model's four inputs (plan.md §4), next to the answer they predict
    { field: 'perigee', headerName: 'Perigee km', headerTooltip: 'Lowest point of the orbit, above the surface', width: 120, cellClass: 'mono', valueFormatter: number(0) },
    { field: 'apogee', headerName: 'Apogee km', headerTooltip: 'Highest point of the orbit, above the surface', width: 120, cellClass: 'mono', valueFormatter: number(0) },
    { field: 'inclination', headerName: 'Inclination °', headerTooltip: 'Tilt of the orbit against the equator. Around 98° is sun-synchronous.', width: 130, cellClass: 'mono', valueFormatter: number(1) },
    { field: 'period', headerName: 'Period min', headerTooltip: 'Minutes to go around once', width: 120, cellClass: 'mono', valueFormatter: number(1) },
    { field: 'name', headerName: 'Name', flex: 2, minWidth: 200, getQuickFilterText: searched },
    { field: 'launchDate', headerName: 'Launched', width: 120, cellClass: 'mono', valueFormatter: (p) => p.value?.slice(0, 10) ?? '—' },
    {
      field: 'objectId',
      headerName: 'Launch ID',
      headerTooltip: 'International designator: launch year, launch number, piece letter. Every piece of one launch or breakup shares the first part.',
      width: 120,
      cellClass: 'mono',
      getQuickFilterText: searched,
    },
    { field: 'regime', headerName: 'Orbit', headerTooltip: 'LEO low, MEO medium, GEO geostationary, HEO elliptical', width: 90, valueFormatter: (p) => p.value ?? '—' },
    {
      colId: 'model',
      headerName: 'Model says',
      headerTooltip: 'The model\'s answer from the four orbit values alone',
      width: 120,
      hide: !this.hasModel(),
      valueGetter: (p) => (p.data?.prediction ? (p.data.prediction.isTrash ? 'trash' : 'not_trash') : null),
      valueFormatter: (p) => (p.value === null ? '—' : LABELS[p.value as keyof typeof LABELS]),
      cellClass: (p) => (p.value === null ? '' : `verdict-${p.value}`),
    },
    {
      colId: 'confidence',
      headerName: 'Confidence',
      headerTooltip: 'How many of the model\'s decision trees voted for its answer. A vote share, not a guarantee.',
      width: 100,
      hide: !this.hasModel(),
      cellClass: 'mono',
      valueGetter: (p) => p.data?.prediction?.confidence ?? null,
      valueFormatter: (p) => (p.value === null ? '—' : `${Math.round(p.value * 100)}%`),
    },
  ]);

  private api?: GridApi<CatalogRow>;

  constructor() {
    this.catalog.objects().subscribe({
      next: (rows) => this.rows.set(rows),
      error: (error: HttpErrorResponse) => this.error.set(error.error?.message ?? error.message),
    });
    // Re-run the chip filter whenever the URL's filter changes
    effect(() => {
      this.filter();
      this.api?.onFilterChanged();
    });
  }

  protected onGridReady({ api }: GridReadyEvent<CatalogRow>) {
    this.api = api;
    api.onFilterChanged();
  }

  /** Opens the Categorize dialog filled in with the row's orbit and catalog answer. The row has every field it needs. */
  protected categorize(row: CatalogRow | undefined) {
    if (!row) {
      return;
    }
    this.dialog
      .open<CategorizeDialog, CategorizeData, CategorizeResult>(CategorizeDialog, {
        data: { row },
        width: '880px',
        maxWidth: 'calc(100vw - 32px)',
      })
      .afterClosed()
      .subscribe((result) => {
        // "Show on globe": the Categorize page selects the object and flies to it
        if (result) {
          this.router.navigate(['/categorize'], { queryParams: { norad: result.showOnGlobe } });
        }
      });
  }

  /** Enter on a focused cell opens the dialog too, so the grid works from the keyboard. */
  protected onCellKey(event: CellKeyDownEvent<CatalogRow> | FullWidthCellKeyDownEvent<CatalogRow>) {
    if ((event.event as KeyboardEvent | undefined)?.key === 'Enter') {
      this.categorize(event.data);
    }
  }

  protected select(filter: Filter) {
    this.router.navigate([], {
      queryParams: { filter: filter === 'all' ? null : filter },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected readonly isFiltered = () => this.filter() !== 'all';
  protected readonly passesFilter = (node: IRowNode<CatalogRow>) =>
    !!node.data && FILTERS.find((f) => f.id === this.filter())!.matches(node.data);
}
