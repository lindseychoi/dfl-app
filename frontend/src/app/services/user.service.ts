import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Account, Role } from '../models/user.model';
import { API_URL } from './auth.service';

/** Account management on the Admin page. Every route is admins-only on the server. */
@Injectable({ providedIn: 'root' })
export class UserService {
  private readonly http = inject(HttpClient);

  list() {
    return this.http.get<Account[]>(`${API_URL}/admin/users`);
  }

  create(email: string, password: string, role: Role) {
    return this.http.post<Account>(`${API_URL}/admin/users`, { email, password, role });
  }

  resetPassword(id: string, password: string) {
    return this.http.put<void>(`${API_URL}/admin/users/${id}/password`, { password });
  }

  remove(id: string) {
    return this.http.delete<void>(`${API_URL}/admin/users/${id}`);
  }
}
