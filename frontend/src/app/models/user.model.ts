export type Role = 'admin' | 'user';

/** The logged-in user, and what the API sends back after a successful login. */
export interface User {
  id: string;
  email: string;
  role: Role;
}

export interface LoginResponse {
  token: string;
  user: User;
}

/** GET /admin/users: one login account, as the Admin page lists it. Never includes a password. */
export interface Account {
  id: string;
  email: string;
  role: Role;
  createdAt: string;
}
