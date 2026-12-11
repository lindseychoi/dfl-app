import { Component, effect, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from './services/auth.service';
import { MlService } from './services/ml.service';

/** The app shell. The sidebar only appears once the user is logged in. */
@Component({
  selector: 'app-root',
  imports: [MatIconModule, RouterLink, RouterLinkActive, RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly auth = inject(AuthService);
  private readonly ml = inject(MlService);

  protected readonly links = [
    { path: '/overview', label: 'Overview', icon: 'dashboard' },
    { path: '/categorize', label: 'Categorize', icon: 'radar' },
    { path: '/data', label: 'Data', icon: 'table_chart' },
    { path: '/findings', label: 'Findings', icon: 'insights' },
    { path: '/glossary', label: 'Glossary', icon: 'menu_book' },
  ];
  protected readonly mlStatus = signal<'checking' | 'online' | 'offline'>('checking');
  protected readonly mlVersion = signal<string | null>(null);

  constructor() {
    // Checking right after login also wakes a sleeping ML host before the first prediction.
    effect(() => {
      if (this.auth.isLoggedIn()) {
        this.mlStatus.set('checking');
        this.ml.health().subscribe({
          next: (health) => {
            this.mlStatus.set('online');
            this.mlVersion.set(health.modelVersion);
          },
          error: () => this.mlStatus.set('offline'),
        });
      }
    });
  }
}
