import { Component, inject, signal } from '@angular/core';
import { AuthService } from '../../services/auth.service';

/** Every in-orbit object with its verdict. AG Grid replaces the placeholder, paginated on the server. */
@Component({
  selector: 'app-data',
  template: `
    <header>
      <div>
        <span class="eyebrow">Satellite catalog</span>
        <h1>Every object in orbit, with its verdict</h1>
      </div>
      @if (auth.isAdmin()) {
        <button type="button" class="btn ghost" disabled>Pull latest catalog</button>
      }
    </header>

    <div class="toolbar">
      <input class="input" type="search" placeholder="Name, NORAD ID or launch" aria-label="Search the catalog" />
      @for (filter of filters; track filter) {
        <button type="button" class="chip" [class.active]="active() === filter" (click)="active.set(filter)">
          {{ filter }}
        </button>
      }
    </div>

    <div class="placeholder grid">AG Grid table goes here</div>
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
    .grid {
      flex: 1;
    }
  `,
})
export class Data {
  protected readonly auth = inject(AuthService);

  protected readonly filters = ['All', 'Trash', 'Not trash', 'Model disagrees', 'Unknown type'];
  protected readonly active = signal('All');
}
