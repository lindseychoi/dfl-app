import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MlService } from '../../services/ml.service';

/** Enter an orbit and get the model's verdict. Goes Angular → Express → Python ML service and back. */
@Component({
  selector: 'app-classify',
  imports: [ReactiveFormsModule],
  template: `
    <span class="eyebrow">Classification console</span>
    <h1>Is it trash?</h1>

    <div class="row">
      <form class="panel" [formGroup]="form" (ngSubmit)="submit()">
        <label class="field">
          Catalog object
          <input class="input" type="search" placeholder="Search by name or NORAD ID (coming with the data layer)" disabled />
        </label>
        <div class="grid">
          @for (field of fields; track field.name) {
            <label class="field">
              <span class="tip" tabindex="0" [attr.data-tip]="field.tip">{{ field.label }}</span>
              <input class="input" type="number" [formControlName]="field.name" />
            </label>
          }
        </div>
        <button class="btn" type="submit" [disabled]="form.invalid || loading()">
          {{ loading() ? 'Classifying…' : 'Classify' }}
        </button>
      </form>

      <section class="panel verdict-panel" aria-live="polite">
        @if (error()) {
          <div class="placeholder error" role="alert">{{ error() }}</div>
        } @else if (prediction() === null) {
          <div class="placeholder">Enter an orbit and press Classify.</div>
        } @else {
          <span class="output">{{ prediction() }}</span>
          <span class="dim">Raw output from the placeholder model. TRASH / NOT TRASH appears once the trained model is connected.</span>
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
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: 20px;
    }
    form {
      flex: 1 1 380px;
      display: flex;
      flex-direction: column;
      gap: 18px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 16px;
    }
    .verdict-panel {
      flex: 1 1 380px;
      min-height: 320px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 10px;
      text-align: center;
    }
    .placeholder {
      align-self: stretch;
      flex: 1;
    }
    .output {
      font: 700 48px var(--mono);
    }
  `,
})
export class Classify {
  private readonly ml = inject(MlService);

  protected readonly fields = [
    { name: 'perigee', label: 'Perigee (km)', tip: 'Lowest point of the orbit, above Earth’s surface.' },
    { name: 'apogee', label: 'Apogee (km)', tip: 'Highest point of the orbit, above Earth’s surface.' },
    { name: 'inclination', label: 'Inclination (°)', tip: 'Tilt of the orbit against the equator. Around 98° is sun-synchronous.' },
    { name: 'period', label: 'Period (min)', tip: 'Time to complete one orbit.' },
  ] as const;

  protected readonly form = inject(FormBuilder).nonNullable.group({
    perigee: [0, [Validators.required, Validators.min(0)]],
    apogee: [0, [Validators.required, Validators.min(0)]],
    inclination: [0, [Validators.required, Validators.min(0), Validators.max(180)]],
    period: [0, [Validators.required, Validators.min(1)]],
  });
  protected readonly prediction = signal<number | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly loading = signal(false);

  protected submit() {
    const { perigee, apogee, inclination, period } = this.form.getRawValue();
    this.loading.set(true);
    this.error.set(null);
    this.ml.predict([perigee, apogee, inclination, period]).subscribe({
      next: ({ prediction }) => {
        this.prediction.set(prediction);
        this.loading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this.error.set(error.error?.message ?? error.message);
        this.loading.set(false);
      },
    });
  }
}
