import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { tap } from 'rxjs';
import { LoginResponse, Role, User } from '../models/user.model';

/** Base path for every API call. */
export const API_URL = '/api/v1';
const TOKEN_KEY = 'dfl-app.token';
const ROLE_KEY = 'dfl-app.role';
const EMAIL_KEY = 'dfl-app.email';

/** Keeps the login state (token, role, email) in the browser and in signals, and calls the login API. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);

  private readonly token = signal<string | null>(localStorage.getItem(TOKEN_KEY));
  readonly role = signal<Role | null>(localStorage.getItem(ROLE_KEY) as Role | null);
  readonly email = signal<string | null>(localStorage.getItem(EMAIL_KEY));
  readonly isLoggedIn = computed(() => this.token() !== null);
  readonly isAdmin = computed(() => this.role() === 'admin');

  /** Sends the credentials, and saves the token and role when the server accepts them. */
  login(email: string, password: string) {
    return this.http.post<LoginResponse>(`${API_URL}/auth/login`, { email, password }).pipe(
      tap(({ token, user }) => {
        localStorage.setItem(TOKEN_KEY, token);
        localStorage.setItem(ROLE_KEY, user.role);
        localStorage.setItem(EMAIL_KEY, user.email);
        this.token.set(token);
        this.role.set(user.role);
        this.email.set(user.email);
      })
    );
  }

  getToken() {
    return this.token();
  }

  /** Asks the server who is logged in (a protected route, so it needs a valid token). */
  me() {
    return this.http.get<User>(`${API_URL}/auth/me`);
  }

  /** Clears the saved login, closes any open dialogs, and returns to the login page. */
  logout() {
    this.dialog.closeAll();
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(ROLE_KEY);
    localStorage.removeItem(EMAIL_KEY);
    this.token.set(null);
    this.role.set(null);
    this.email.set(null);
    this.router.navigate(['/']);
  }
}
