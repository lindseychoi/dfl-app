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
    { path: '/globe', label: 'Globe', icon: 'public' },
    { path: '/classify', label: 'Classify', icon: 'radar' },
    { path: '/data', label: 'Data', icon: 'table_chart' },
    { path: '/findings', label: 'Findings', icon: 'insights' },
  ];
  protected readonly mlStatus = signal<'checking' | 'online' | 'offline'>('checking');

  constructor() {
    // Checking right after login also wakes a sleeping ML host before the first prediction.
    effect(() => {
      if (this.auth.isLoggedIn()) {
        this.mlStatus.set('checking');
        this.ml.health().subscribe({
          next: () => this.mlStatus.set('online'),
          error: () => this.mlStatus.set('offline'),
        });
      }
    });
  }
}
