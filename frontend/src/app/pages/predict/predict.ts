import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { alertAction } from '../../components/confirm-dialog';
import { MlService } from '../../services/ml.service';

/** Numbers separated by commas, e.g. "1, 2.5, -3". */
const NUMBER_LIST = /^\s*-?\d+(\.\d+)?(\s*,\s*-?\d+(\.\d+)?)*\s*$/;

/** Example of the full loop: Angular → Express → Python ML service and back. Replace the form with your model's inputs. */
@Component({
  selector: 'app-predict',
  imports: [ReactiveFormsModule, MatButtonModule, MatFormFieldModule, MatInputModule],
  template: `
    <h2>Predict</h2>
    <form [formGroup]="form" (ngSubmit)="submit()">
      <mat-form-field appearance="outline">
        <mat-label>Features</mat-label>
        <input matInput formControlName="features" placeholder="1, 2.5, -3" />
        <mat-hint>Numbers separated by commas</mat-hint>
      </mat-form-field>
      <button mat-flat-button type="submit" [disabled]="form.invalid || loading()">Predict</button>
    </form>
    @if (prediction() !== null) {
      <p>Prediction: {{ prediction() }}</p>
    }
  `,
  // Layout only: colors and fonts come from the default Material theme.
  styles: `
    form {
      display: flex;
      gap: 1rem;
      align-items: baseline;
    }
  `,
})
export class Predict {
  private readonly ml = inject(MlService);
  private readonly dialog = inject(MatDialog);

  protected readonly form = inject(FormBuilder).nonNullable.group({
    features: ['', [Validators.required, Validators.pattern(NUMBER_LIST)]],
  });
  protected readonly prediction = signal<number | null>(null);
  protected readonly loading = signal(false);

  protected submit() {
    const features = this.form.getRawValue().features.split(',').map(Number);
    this.loading.set(true);
    this.ml.predict(features).subscribe({
      next: ({ prediction }) => {
        this.prediction.set(prediction);
        this.loading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this.loading.set(false);
        alertAction(this.dialog, error.error?.message ?? error.message);
      },
    });
  }
}
