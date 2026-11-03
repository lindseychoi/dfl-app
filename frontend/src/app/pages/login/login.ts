import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';

/** The public landing page: what the app does, next to the sign-in form. A successful login goes to the overview. */
@Component({
  selector: 'app-login',
  imports: [ReactiveFormsModule],
  template: `
    <section class="hero">
      <div class="rings" aria-hidden="true"><span></span><span></span><span></span></div>
      <span class="eyebrow">Orbital debris classification</span>
      <h1>Is it <em>trash?</em></h1>
      <p class="muted">
        A random forest trained on the CelesTrak satellite catalog flags debris, spent rocket
        bodies and dead satellites from four orbital elements alone.
      </p>
    </section>

    <form class="panel" [formGroup]="form" (ngSubmit)="submit()">
      <h2>Sign in</h2>
      <label class="field">
        Email
        <input class="input" type="email" formControlName="email" autocomplete="email" />
      </label>
      <label class="field">
        Password
        <input class="input" type="password" formControlName="password" autocomplete="current-password" />
      </label>
      @if (error()) {
        <p class="error" role="alert">{{ error() }}</p>
      }
      <button class="btn" type="submit" [disabled]="form.invalid">Sign in</button>
    </form>

    <footer class="dim">Catalog data courtesy of CelesTrak · Educational classifier, not an operational tracking system</footer>
  `,
  styles: `
    :host {
      min-height: 100vh;
      box-sizing: border-box;
      padding: 40px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 72px;
    }
    .hero {
      position: relative;
      flex: 1 1 420px;
      max-width: 560px;
    }
    h1 {
      margin: 16px 0 24px;
      font-size: 84px;
      line-height: 0.95;
    }
    em {
      display: block;
      font-style: normal;
      color: var(--cyan-light);
      text-shadow: 0 0 40px rgba(76, 201, 240, 0.45);
    }
    .hero p {
      max-width: 440px;
      font-size: 17px;
    }
    .rings {
      position: absolute;
      inset: -40px;
      transform: rotate(-18deg) scaleY(0.36);
      pointer-events: none;
    }
    .rings span {
      position: absolute;
      border-radius: 50%;
      border: 1px solid rgba(76, 201, 240, 0.28);
      animation: spin 22s linear infinite;
    }
    .rings span:nth-child(1) {
      inset: 0;
    }
    .rings span:nth-child(2) {
      inset: 70px;
      border-color: rgba(123, 92, 255, 0.3);
      animation-duration: 14s;
      animation-direction: reverse;
    }
    .rings span:nth-child(3) {
      inset: -60px;
      border-style: dashed;
      border-color: rgba(142, 163, 194, 0.16);
      animation-duration: 60s;
    }
    .rings span::after {
      content: '';
      position: absolute;
      left: 50%;
      top: -4px;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--cyan-pale);
      box-shadow: 0 0 12px var(--cyan);
    }
    form {
      flex: 0 1 380px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      padding: 32px;
      border-radius: var(--radius-lg);
      animation: rise 0.6s ease-out both;
    }
    h2 {
      margin: 0;
      font-size: 24px;
    }
    .error {
      margin: 0;
      color: var(--trash-text);
      font-size: 14px;
    }
    footer {
      flex-basis: 100%;
      text-align: center;
    }
  `,
})
export class Login {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly form = inject(FormBuilder).nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });
  protected readonly error = signal<string | null>(null);

  protected submit() {
    const { email, password } = this.form.getRawValue();
    this.auth.login(email, password).subscribe({
      next: () => this.router.navigate(['/overview']),
      error: (err) => this.error.set(err.error?.message ?? err.message),
    });
  }
}
