import { Component, computed, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Term, TERM_GROUPS, TERMS } from '../../models/glossary';

const ALL_TERMS: readonly Term[] = Object.values(TERMS);

/** Every term the app explains, grouped and filterable. The text is models/glossary.ts, the same as the tooltips. */
@Component({
  selector: 'app-glossary',
  imports: [MatIconModule],
  template: `
    <header>
      <span class="eyebrow">Reference</span>
      <h1>Glossary</h1>
      <p class="muted lede">
        Plain definitions for the words used around the app. The tooltips on every page show the same text.
      </p>
    </header>

    <div class="search-row">
      <label class="search">
        <mat-icon aria-hidden="true">search</mat-icon>
        <input
          class="input"
          type="search"
          placeholder="Filter terms"
          aria-label="Filter terms"
          [value]="query()"
          (input)="query.set($any($event.target).value)"
        />
      </label>
      <span class="dim" role="status">
        {{ query().trim() ? count() + ' of ' + total + ' terms' : total + ' terms' }}
      </span>
    </div>

    @if (groups().length) {
      <div class="groups">
        @for (g of groups(); track g.name) {
          <section class="panel">
            <h2>{{ g.name }}</h2>
            <dl>
              @for (t of g.terms; track t.term) {
                <div>
                  <dt>{{ t.term }}</dt>
                  <dd>{{ t.definition }}</dd>
                </div>
              }
            </dl>
          </section>
        }
      </div>
    } @else {
      <div class="placeholder">No terms match "{{ query().trim() }}".</div>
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
    h1 {
      margin-top: 6px;
      font-size: 40px;
    }
    .lede {
      max-width: 780px;
      margin: 10px 0 0;
      line-height: 1.6;
    }
    .search-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px 16px;
      font-size: 13px;
    }
    .search {
      position: relative;
      flex: 0 1 420px;
    }
    .search mat-icon {
      position: absolute;
      top: 50%;
      left: 12px;
      transform: translateY(-50%);
      color: var(--text-dim);
      pointer-events: none;
    }
    .search .input {
      padding-left: 42px;
    }
    /* One group per card, each term on its own row: the term on the left, its definition beside it */
    .groups {
      display: grid;
      gap: 16px;
      max-width: 1040px;
    }
    h2 {
      margin-bottom: 6px;
      color: var(--cyan);
      font: 500 12px var(--mono);
      letter-spacing: 0.12em;
      text-transform: uppercase;
    }
    dl {
      margin: 0;
    }
    dl > div {
      display: grid;
      grid-template-columns: 220px 1fr;
      gap: 4px 24px;
      padding: 12px 0;
      border-top: 1px solid var(--line);
    }
    dl > div:first-child {
      border-top: 0;
    }
    dt {
      color: var(--text);
      font-size: 14px;
      font-weight: 500;
    }
    dd {
      margin: 0;
      color: var(--text-muted);
      font-size: 14px;
      line-height: 1.55;
    }
    @media (max-width: 800px) {
      h1 {
        font-size: 32px;
      }
      dl > div {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  `,
})
export class Glossary {
  protected readonly query = signal('');
  protected readonly total = ALL_TERMS.length;

  /** The groups in their usual order, each with the terms whose name or definition contains the filter text. */
  protected readonly groups = computed(() => {
    const q = this.query().trim().toLowerCase();
    const matches = q
      ? ALL_TERMS.filter((t) => t.term.toLowerCase().includes(q) || t.definition.toLowerCase().includes(q))
      : ALL_TERMS;
    return TERM_GROUPS.map((name) => ({ name, terms: matches.filter((t) => t.group === name) })).filter((g) => g.terms.length);
  });
  protected readonly count = computed(() => this.groups().reduce((n, g) => n + g.terms.length, 0));
}
