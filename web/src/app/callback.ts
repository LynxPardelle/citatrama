import { afterNextRender, Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Auth } from './auth';

@Component({
  selector: 'app-callback',
  imports: [RouterLink],
  template: `<main><p class="brand">CitaTrama</p><h1>Inicio de sesión</h1>
    <p role="status">{{ status() }}</p><a routerLink="/">Volver al inicio</a></main>`,
})
export class Callback {
  readonly status = signal('Comprobando tu sesión…');
  private readonly auth = inject(Auth);
  private readonly router = inject(Router);

  constructor() {
    afterNextRender(async () => {
      try {
        await this.auth.finish();
        await this.router.navigateByUrl('/', { replaceUrl: true });
      } catch (error) {
        this.status.set(error instanceof Error ? error.message : 'No se pudo iniciar sesión.');
      }
    });
  }
}
