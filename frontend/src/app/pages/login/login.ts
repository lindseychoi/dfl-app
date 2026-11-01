import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { AuthService } from '../../services/auth.service';

/** The public landing page. "Login" opens a card with the login form, and a successful login goes to the home page. */
@Component({
  selector: 'app-login',
  imports: [ReactiveFormsModule, MatFormFieldModule, MatIconModule, MatInputModule, MatButtonModule],
  template: `
    @if (showForm()) {
      <form class="card" [formGroup]="form" (ngSubmit)="submit()">
        <button mat-icon-button type="button" class="close" aria-label="Close" (click)="showForm.set(false)">
          <mat-icon>close</mat-icon>
        </button>
        <h2>Welcome back, please sign in.</h2>
        <mat-form-field appearance="outline">
          <mat-label>Email</mat-label>
          <input matInput type="email" formControlName="email" />
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Password</mat-label>
          <input matInput type="password" formControlName="password" />
        </mat-form-field>
        @if (error()) {
          <mat-error>{{ error() }}</mat-error>
        }
        <button mat-flat-button type="submit" [disabled]="form.invalid">Log in</button>
      </form>
    } @else {
      <div class="hero">
        <h1>Welcome</h1>
        <button mat-flat-button type="button" (click)="showForm.set(true)">Login</button>
      </div>
    }
  `,
  // Layout only: colors and fonts come from the default Material theme.
  styles: `
    :host {
      display: block;
      position: relative;
      min-height: 100vh;
    }

    .hero {
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 22vh 1rem 1rem;
      text-align: center;
    }

    .card {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      display: flex;
      flex-direction: column;
      gap: 1rem;
      width: min(90vw, 400px);
      padding: 2rem;
      box-sizing: border-box;
    }

    .close {
      position: absolute;
      top: 0.5rem;
      right: 0.5rem;
    }

    h2 {
      margin: 0;
      padding-bottom: 1rem;
    }
  `,
})
export class Login {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly showForm = signal(false);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });
  protected readonly error = signal<string | null>(null);

  protected submit() {
    const { email, password } = this.form.getRawValue();
    this.auth.login(email, password).subscribe({
      next: () => this.router.navigate(['/home']),
      error: (err) => this.error.set(err.error?.message ?? err.message),
    });
  }
}
