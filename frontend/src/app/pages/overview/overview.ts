import { Component, computed, inject } from '@angular/core';
import { AuthService } from '../../services/auth.service';

/** The first page after login: catalog and model summary. The numbers arrive with the summary API in a later phase. */
@Component({
  selector: 'app-overview',
  template: `
    <span class="eyebrow">Catalog overview</span>
    <h1>Welcome back, {{ name() }}.</h1>

    <div class="tiles">
      @for (tile of tiles; track tile) {
        <div class="panel tile">
          <span class="muted">{{ tile }}</span>
          <span class="value">—</span>
        </div>
      }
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
        <h2>Recent classifications</h2>
        <div class="placeholder">No classifications yet.</div>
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

  protected readonly name = computed(() => this.auth.email()?.split('@')[0] ?? 'there');
  protected readonly tiles = ['Objects in orbit', 'Classified as trash', 'Balanced accuracy', 'Unknown type'];
  protected readonly regimes = ['LEO', 'MEO', 'GEO', 'HEO'];
}
