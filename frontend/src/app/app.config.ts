import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter, withPreloading, withViewTransitions } from '@angular/router';
import { PreloadAfterLogin } from './preload-after-login';

import { routes } from './app.routes';
import { authInterceptor } from './interceptors/auth.interceptor';

/** App-wide setup: routing, plus HTTP with the auth interceptor on every request. */
export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // Lazy pages download in the background after login; pages cross-fade instead of swapping abruptly
    provideRouter(routes, withPreloading(PreloadAfterLogin), withViewTransitions()),
    provideHttpClient(withInterceptors([authInterceptor]))
  ]
};
