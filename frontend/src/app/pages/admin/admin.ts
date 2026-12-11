import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { filter, switchMap } from 'rxjs';
import { confirmAction } from '../../components/confirm-dialog';
import { Account, Role } from '../../models/user.model';
import { AuthService } from '../../services/auth.service';
import { UserService } from '../../services/user.service';

/** Matches MIN_PASSWORD_LENGTH in backend/src/app/services/user.service.ts, which is what actually enforces it. */
const MIN_PASSWORD = 8;

const message = (error: HttpErrorResponse) => error.error?.message ?? error.message;

/** Admins only (adminGuard here, authorize('admin') on the server): login accounts for the team. */
@Component({
  selector: 'app-admin',
  imports: [ReactiveFormsModule],
  template: `
    <span class="eyebrow">Admin</span>
    <h1>Users</h1>

    <section class="panel">
      <form class="add" [formGroup]="form" (ngSubmit)="add()">
        <input class="input" type="email" formControlName="email" placeholder="Email" aria-label="Email" autocomplete="off" />
        <input
          class="input"
          type="password"
          formControlName="password"
          [placeholder]="'Password (' + minPassword + '+ characters)'"
          aria-label="Password"
          autocomplete="new-password"
        />
        <select class="input" formControlName="role" aria-label="Role">
          <option value="user">User</option>
          <option value="admin">Admin</option>
        </select>
        <button class="btn" type="submit" [disabled]="form.invalid || busy()">Add user</button>
      </form>
      @if (addError()) {
        <p class="error" role="alert">{{ addError() }}</p>
      }
      @if (added()) {
        <p class="ok" role="status">Added {{ added() }}. Share the password with them privately.</p>
      }

      @if (listError()) {
        <div class="placeholder error" role="alert">Couldn't load users: {{ listError() }}</div>
      } @else if (!users()) {
        <div class="placeholder">Loading…</div>
      } @else {
        <table>
          <thead>
            <tr>
              <th scope="col">Email</th>
              <th scope="col">Role</th>
              <th scope="col">Added</th>
              <th scope="col"><span class="visually-hidden">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            @for (user of users(); track user.id) {
              <tr>
                <td>
                  {{ user.email }}
                  @if (isMe(user)) {
                    <span class="dim">(you)</span>
                  }
                </td>
                <td [class.admin]="user.role === 'admin'">{{ user.role === 'admin' ? 'Admin' : 'User' }}</td>
                <td class="dim">{{ date(user.createdAt) }}</td>
                <td class="actions">
                  @if (resetting() === user.id) {
                    <form class="reset" (ngSubmit)="saveReset(user)">
                      <input
                        #newPassword
                        class="input"
                        type="password"
                        name="password"
                        autocomplete="new-password"
                        [attr.aria-label]="'New password for ' + user.email"
                        placeholder="New password"
                        (input)="resetValue.set(newPassword.value)"
                      />
                      <button class="btn ghost" type="submit" [disabled]="resetValue().length < minPassword || busy()">
                        Save
                      </button>
                      <button class="btn ghost" type="button" (click)="resetting.set(null)">Cancel</button>
                    </form>
                  } @else {
                    <button class="btn ghost" type="button" (click)="startReset(user)">Reset password</button>
                    <button
                      class="btn ghost danger"
                      type="button"
                      [disabled]="isMe(user) || busy()"
                      [title]="isMe(user) ? selfDeleteTip : ''"
                      (click)="remove(user)"
                    >
                      Delete
                    </button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
        @if (rowError()) {
          <p class="error" role="alert">{{ rowError() }}</p>
        }
        @if (rowNote()) {
          <p class="ok" role="status">{{ rowNote() }}</p>
        }
        <p class="dim note">
          {{ users()!.length }} {{ users()!.length === 1 ? 'account' : 'accounts' }}. Passwords are stored only as
          secure hashes, so nobody, including admins, can see one. Admins can also manage users.
        </p>
      }
    </section>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 16px;
      max-width: 1000px;
    }
    h1 {
      margin: 4px 0 0;
      font-size: 28px;
    }
    .panel {
      padding: 16px 18px;
    }
    /* Compact controls: an admin tool, not a landing page */
    .input,
    .btn {
      height: 34px;
      font-size: 13px;
    }
    .input {
      padding: 0 10px;
    }
    .btn {
      padding: 0 14px;
    }
    .add {
      display: grid;
      grid-template-columns: 2fr 2fr 110px auto;
      gap: 8px;
    }
    select.input {
      appearance: auto;
    }
    table {
      width: 100%;
      margin-top: 14px;
      border-collapse: collapse;
      font-size: 13px;
    }
    th {
      color: var(--text-dim);
      font-weight: 500;
      text-align: left;
    }
    th,
    td {
      padding: 6px 10px 6px 0;
      border-bottom: 1px solid var(--line);
    }
    td.admin {
      color: var(--cyan);
    }
    .actions {
      text-align: right;
      white-space: nowrap;
    }
    .actions .btn {
      height: 28px;
      padding: 0 10px;
      font-size: 12px;
    }
    .actions .btn + .btn {
      margin-left: 6px;
    }
    .reset {
      display: inline-flex;
      gap: 6px;
      align-items: center;
    }
    .reset .input {
      width: 160px;
      height: 28px;
    }
    .danger:not(:disabled) {
      color: var(--trash-text);
    }
    .error,
    .ok,
    .note {
      margin: 10px 0 0;
      font-size: 12px;
    }
    .error {
      color: var(--trash-text);
    }
    .ok {
      color: var(--ok);
    }
    @media (max-width: 700px) {
      .add {
        grid-template-columns: 1fr;
      }
    }
  `,
})
export class Admin {
  private readonly api = inject(UserService);
  private readonly auth = inject(AuthService);
  private readonly dialog = inject(MatDialog);

  protected readonly minPassword = MIN_PASSWORD;
  protected readonly selfDeleteTip = "You can't delete your own account";
  protected readonly form = inject(FormBuilder).nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(MIN_PASSWORD)]],
    role: ['user' as Role],
  });

  protected readonly users = signal<Account[] | null>(null);
  protected readonly listError = signal('');
  protected readonly addError = signal('');
  protected readonly added = signal('');
  protected readonly rowError = signal('');
  protected readonly rowNote = signal('');
  protected readonly busy = signal(false);
  /** The user whose row shows the new-password box, if any. */
  protected readonly resetting = signal<string | null>(null);
  protected readonly resetValue = signal('');

  constructor() {
    this.load();
  }

  protected isMe(user: Account) {
    return user.email === this.auth.email();
  }

  protected date(iso: string) {
    return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  /** Adds the account. A new admin needs a confirmation first, since admins can manage everyone. */
  protected add() {
    const { email, password, role } = this.form.getRawValue();
    this.addError.set('');
    this.added.set('');
    const confirmed =
      role === 'admin'
        ? confirmAction(this.dialog, {
            message: `Make ${email} an admin? Admins can add and delete users and reset anyone's password.`,
            confirmLabel: 'Make admin',
          })
        : null;
    const create = () => {
      this.busy.set(true);
      return this.api.create(email, password, role);
    };
    (confirmed ? confirmed.pipe(filter(Boolean), switchMap(create)) : create()).subscribe({
      next: (user) => {
        this.busy.set(false);
        this.added.set(user.email);
        this.form.reset({ email: '', password: '', role: 'user' });
        this.load();
      },
      error: (error: HttpErrorResponse) => {
        this.busy.set(false);
        this.addError.set(message(error));
      },
    });
  }

  protected startReset(user: Account) {
    this.resetting.set(user.id);
    this.resetValue.set('');
    this.rowError.set('');
    this.rowNote.set('');
  }

  protected saveReset(user: Account) {
    this.busy.set(true);
    this.api.resetPassword(user.id, this.resetValue()).subscribe({
      next: () => {
        this.busy.set(false);
        this.resetting.set(null);
        this.rowNote.set(`New password saved for ${user.email}. Share it with them privately.`);
      },
      error: (error: HttpErrorResponse) => {
        this.busy.set(false);
        this.rowError.set(message(error));
      },
    });
  }

  protected remove(user: Account) {
    this.rowError.set('');
    this.rowNote.set('');
    confirmAction(this.dialog, { message: `Delete ${user.email}? They won't be able to log in again.`, confirmLabel: 'Delete' })
      .pipe(
        filter(Boolean),
        switchMap(() => {
          this.busy.set(true);
          return this.api.remove(user.id);
        }),
      )
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.rowNote.set(`Deleted ${user.email}.`);
          this.load();
        },
        error: (error: HttpErrorResponse) => {
          this.busy.set(false);
          this.rowError.set(message(error));
        },
      });
  }

  private load() {
    this.api.list().subscribe({
      next: (users) => this.users.set(users),
      error: (error: HttpErrorResponse) => this.listError.set(message(error)),
    });
  }
}
