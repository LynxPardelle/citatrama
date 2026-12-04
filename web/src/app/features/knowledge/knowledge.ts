import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Auth } from '../../auth';

type Source = { sourceId: string; name: string; status: string; sizeBytes: number };
type SourcePage = { sources: Source[]; nextCursor?: string; publishedRevisionId: string | null };
type Upload = { upload: { url: string; fields: Record<string,string> } | null };
type Citation = { citationId: string; quote: string };
type Answer = { status: 'answered' | 'abstained'; revisionId?: string; message?: string;
  claims?: { text: string; citations: Citation[] }[] };
type Fragment = { originalUrl?: string; expiresIn?: number; text: string; sourceId: string; sourceRevisionId: string; revisionId: string };

@Component({
  selector: 'app-knowledge',
  imports: [FormsModule],
  templateUrl: './knowledge.html',
})
export class Knowledge {
  private readonly auth = inject(Auth);
  readonly base = signal('');
  readonly mode = signal<'questions' | 'sources'>('questions');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly note = signal('');
  readonly question = signal('');
  readonly answer = signal<Answer | null>(null);
  readonly fragment = signal<Fragment | null>(null);
  readonly file = signal<File | null>(null);
  readonly page = signal<SourcePage | null>(null);
  readonly selected = signal<string[]>([]);
  private questionAttempt?: { text: string; id: string };
  private uploadAttempt?: { key: string; id: string };

  setBase(value: string) {
    this.base.set(value.trim());
    this.page.set(null); this.selected.set([]); this.answer.set(null); this.fragment.set(null);
    this.file.set(null); this.questionAttempt = undefined; this.uploadAttempt = undefined;
    this.note.set(''); this.error.set('');
  }

  private path(action: string) {
    const id = this.base();
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new Error('Escribe el identificador de la base que te compartió tu equipo.');
    return '/api/v1/knowledge-bases/' + encodeURIComponent(id) + '/' + action;
  }

  async run(action: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(true); this.note.set(''); this.error.set('');
    try { await action(); }
    catch (error) { this.error.set(error instanceof Error ? error.message : 'La operación no pudo completarse.'); }
    finally { this.busy.set(false); }
  }

  private post(body: unknown, id?: string): RequestInit {
    const headers: Record<string,string> = { 'Content-Type': 'application/json' };
    if (id) headers['Idempotency-Key'] = id;
    return { method: 'POST', headers, body: JSON.stringify(body) };
  }

  ask() { return this.run(async () => {
    const text = this.question().trim();
    if (!text) throw new Error('Escribe una pregunta.');
    this.answer.set(null); this.fragment.set(null);
    if (this.questionAttempt?.text !== text) this.questionAttempt = { text, id: crypto.randomUUID() };
    const response = await this.auth.request<Answer>(this.path('questions'),
      this.post({ question: text }, this.questionAttempt.id));
    this.answer.set(response); this.questionAttempt = undefined;
  }); }

  openCitation(citation: Citation) { return this.run(async () => {
    this.fragment.set(null);
    const result = await this.auth.request<Fragment>(this.path('citations/' + encodeURIComponent(citation.citationId)));
    if (result.originalUrl && !result.originalUrl.startsWith('https://')) delete result.originalUrl;
    this.fragment.set(result);
  }); }

  load(more = false) { return this.run(() => this.refresh(more)); }

  private async refresh(more = false) {
    const oldPage = this.page();
    const cursor = more ? oldPage?.nextCursor : undefined;
    if (!more) this.page.set(null);
    const result = await this.auth.request<SourcePage>(this.path('sources') + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''));
    this.page.set({ ...result, sources: more ? [...(oldPage?.sources ?? []), ...result.sources] : result.sources });
    if (!more) this.selected.set([]);
  }

  select(id: string, checked: boolean) {
    this.selected.update(ids => checked ? [...ids, id] : ids.filter(value => value !== id));
  }

  upload() { return this.run(async () => {
    const file = this.file();
    if (!file || !/\.(md|markdown|txt)$/i.test(file.name) || !file.size || file.size > 1024 * 1024)
      throw new Error('Selecciona un archivo de texto o Markdown de hasta 1 MiB.');
    const sha = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
    const sha256 = Array.from(sha, n => n.toString(16).padStart(2, '0')).join('');
    const contentType = /\.txt$/i.test(file.name) ? 'text/plain' : 'text/markdown';
    const key = file.name + ':' + sha256;
    if (this.uploadAttempt?.key !== key) this.uploadAttempt = { key, id: crypto.randomUUID() };
    const result = await this.auth.request<Upload>(this.path('sources'), this.post({
      name: file.name, sizeBytes: file.size, contentType, sha256,
    }, this.uploadAttempt.id));
    if (result.upload) {
      const data = new FormData();
      for (const [field, value] of Object.entries(result.upload.fields)) data.append(field, value);
      data.append('file', file);
      const target = new URL(result.upload.url);
      if (target.protocol !== 'https:') throw new Error('El destino de carga es inválido.');
      const uploaded = await fetch(target, { method: 'POST', body: data, credentials: 'omit', redirect: 'error' });
      if (!uploaded.ok) throw new Error('La carga no se completó. Reintenta con el mismo archivo.');
    }
    this.note.set('Carga recibida. Actualiza las fuentes para consultar el estado de la extracción.');
    await this.refresh();
  }); }

  retire(source: Source) {
    if (!window.confirm('¿Retirar «' + source.name + '»? Dejará de estar disponible para nuevas respuestas y citas.')) return;
    return this.run(async () => {
      await this.auth.request(this.path('sources/' + encodeURIComponent(source.sourceId)), { method: 'DELETE' });
      this.note.set('Fuente retirada.');
      await this.refresh();
    });
  }
  publish() { return this.run(async () => {
    const page = this.page();
    if (!page || !this.selected().length) throw new Error('Selecciona las fuentes listas que formarán la revisión.');
    const result = await this.auth.request<{ revisionId: string }>(this.path('revisions'), this.post({
      sourceIds: this.selected(), expectedRevisionId: page.publishedRevisionId,
    }));
    this.note.set('Revisión publicada: ' + result.revisionId);
    await this.refresh();
  }); }
}
