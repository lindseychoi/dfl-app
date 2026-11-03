import { Component, signal } from '@angular/core';

/** The 3D globe (or the altitude × inclination chart), with layer controls and the selected object. Cesium plugs into the viewport later. */
@Component({
  selector: 'app-globe',
  template: `
    <div class="placeholder viewport">
      {{ view() === 'globe' ? 'Cesium globe' : 'Altitude × inclination chart' }} goes here
    </div>

    <section class="panel controls">
      <div class="toggle" role="group" aria-label="View">
        <button type="button" class="chip" [class.active]="view() === 'globe'" (click)="view.set('globe')">Globe</button>
        <button type="button" class="chip" [class.active]="view() === 'chart'" (click)="view.set('chart')">Alt × inclination</button>
      </div>
      <span class="dim">Layers</span>
      @for (layer of layers; track layer) {
        <label class="layer"><input type="checkbox" checked /> {{ layer }}</label>
      }
      <label class="layer">
        <input type="checkbox" [checked]="kessler()" (change)="kessler.set(!kessler())" />
        Kessler mode <span class="dim">(show only trash)</span>
      </label>
    </section>

    <section class="panel selected">
      <h2>Selected object</h2>
      <p class="dim">Click an object on the globe to see its details.</p>
    </section>
  `,
  styles: `
    :host {
      position: relative;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 16px;
      min-height: 560px;
    }
    .viewport {
      flex: 1;
    }
    .controls,
    .selected {
      position: absolute;
      top: 20px;
      width: 260px;
    }
    .controls {
      left: 20px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .selected {
      right: 20px;
    }
    .toggle {
      display: flex;
      gap: 6px;
    }
    .layer {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      color: var(--text-muted);
    }
    input {
      accent-color: var(--cyan);
    }
    @media (max-width: 800px) {
      .controls,
      .selected {
        position: static;
        width: auto;
      }
      .viewport {
        min-height: 320px;
      }
    }
  `,
})
export class Globe {
  protected readonly view = signal<'globe' | 'chart'>('globe');
  protected readonly kessler = signal(false);
  protected readonly layers = ['Active satellites', 'Fengyun-1C debris', 'Cosmos 2251 debris', 'Iridium 33 debris'];
}
