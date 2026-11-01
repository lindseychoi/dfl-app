import { Component } from '@angular/core';

/** Example of an admin-only page (see adminGuard in app.routes.ts). Replace or delete it. */
@Component({
  selector: 'app-admin',
  template: `
    <h2>Admin</h2>
    <p>Only admins can see this page.</p>
  `,
})
export class Admin {}
