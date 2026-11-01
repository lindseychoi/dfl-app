import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { alertAction } from '../../components/confirm-dialog';
import { User } from '../../models/user.model';
import { AuthService } from '../../services/auth.service';
import { MlService } from '../../services/ml.service';

/** The first page after login. Loads the user from the protected /auth/me route, and shows any error in a dialog. Also shows whether the ML service is up. */
@Component({
  selector: 'app-home',
  template: `
    <h2>Home</h2>
    @if (user(); as user) {
      <p>Logged in as {{ user.email }} ({{ user.role }}).</p>
    }
    <p>ML service: {{ mlStatus() }}</p>
  `,
})
export class Home {
  private readonly dialog = inject(MatDialog);

  protected readonly user = signal<User | null>(null);
  protected readonly mlStatus = signal('checking...');

  constructor() {
    inject(AuthService)
      .me()
      .subscribe({
        next: (user) => this.user.set(user),
        error: (error) => this.showError(error),
      });
    // A down ML service is shown as text rather than a dialog, so Home still works without it.
    inject(MlService)
      .health()
      .subscribe({
        next: ({ status }) => this.mlStatus.set(status),
        error: (error: HttpErrorResponse) => this.mlStatus.set(error.error?.message ?? 'unavailable'),
      });
  }

  private showError(error: HttpErrorResponse) {
    alertAction(this.dialog, error.error?.message ?? error.message);
  }
}
