import { afterNextRender, Component, inject, signal } from '@angular/core';
import { Auth } from '../../auth';
import { Knowledge } from '../knowledge/knowledge';
import { HealthStore } from './health.store';

@Component({
  selector: 'app-workspace',
  imports: [Knowledge],
  template: `
    <main>
      <header class="masthead"><span class="brand">ZooBeriah Systems</span>
        @if (auth.signedIn()) { <button class="outline" (click)="session('logout')">Cerrar sesión</button> }
      </header>
      <h1>CitaTrama</h1>
      <p class="lead">Consulta los manuales de tu equipo y abre el fragmento que respalda cada respuesta.</p>
      @if (auth.signedIn()) { <app-knowledge/> } @else {
        <button [disabled]="pending()" (click)="session('login')">Entrar con mi cuenta</button>
      }
      @if (message() || auth.notice()) { <p role="alert">{{ message() || auth.notice() }}</p> }
      <details class="service"><summary>Estado del servicio</summary>
        <p aria-live="polite">@if (store.loading()) {Comprobando conexión…}
          @else if (store.error()) { {{store.error()}} } @else if (store.health()) {Servicio disponible · {{store.health()?.stage}}}</p>
        <button class="outline" (click)="store.refresh()" [disabled]="store.loading()">Comprobar conexión</button>
      </details>
    </main>`,
})
export class Workspace {
  readonly auth = inject(Auth);
  readonly store = inject(HealthStore);
  readonly message = signal('');
  readonly pending = signal(false);

  constructor() { afterNextRender(() => { void this.store.refresh(); }); }

  async session(action: 'login' | 'logout') {
    this.message.set(''); this.pending.set(true);
    try { await this.auth[action](); }
    catch (error) { this.message.set(error instanceof Error ? error.message : 'No se pudo conectar con el servicio de acceso.'); }
    finally { this.pending.set(false); }
  }
}
