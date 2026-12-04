import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Auth } from '../../auth';
import { Knowledge } from './knowledge';

describe('panel de una base autorizada', () => {
  const request = vi.fn();
  let panel: Knowledge;

  beforeEach(() => {
    request.mockReset();
    TestBed.configureTestingModule({ providers: [{ provide: Auth, useValue: { request } }] });
    panel = TestBed.runInInjectionContext(() => new Knowledge());
    panel.setBase('manuales');
  });

  it('conserva la clave de la pregunta tras una respuesta incierta y abre la cita por su identificador', async () => {
    panel.question.set('¿Cuándo se revisa el filtro?');
    request.mockRejectedValueOnce(new Error('Interrumpido'));
    await panel.ask();
    const answer = { status: 'answered', claims: [{ text: 'Cada mes.', citations: [{ quote: 'cada mes', citationId: 'c1' }] }] };
    request.mockResolvedValueOnce(answer);
    await panel.ask();
    const first = request.mock.calls[0][1].headers['Idempotency-Key'];
    expect(first).toBeTruthy();
    expect(request.mock.calls[1][1].headers['Idempotency-Key']).toBe(first);
    expect(panel.answer()).toEqual(answer);
    request.mockResolvedValueOnce({ text: 'Revisar cada mes.' });
    await panel.openCitation(answer.claims[0].citations[0]);
    expect(request.mock.calls[2][0]).toBe('/api/v1/knowledge-bases/manuales/citations/c1');
    panel.setBase('otra');
    expect(panel.fragment()).toBeNull();
    expect(panel.answer()).toBeNull();
  });

  it('publica la selección con el puntero observado y limpia la selección al recargar', async () => {
    const source = { name: 'Manual de prueba', sourceId: 's1', status: 'ready', sizeBytes: 80 };
    request.mockResolvedValueOnce({ sources: [source], publishedRevisionId: 'rev1' });
    await panel.load();
    panel.select('s1', true);
    request.mockResolvedValueOnce({ revisionId: 'rev2' });
    request.mockResolvedValueOnce({ sources: [source], publishedRevisionId: 'rev2' });
    await panel.publish();
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ sourceIds: ['s1'], expectedRevisionId: 'rev1' });
    expect(panel.page()?.publishedRevisionId).toBe('rev2');
    expect(panel.selected()).toEqual([]);
  });
});
