/**
 * @jest-environment node
 *
 * Contract test against a running DocIntel backend. Run with `npm run test:e2e`;
 * skipped unless all three are set:
 *   E2E_API_BASE=http://localhost:8000/api/v1
 *   E2E_TOKEN=<a Supabase access token for a test user>
 *   E2E_PDF=/path/to/any-text.pdf
 * The Claim Check flow also runs when E2E_LETTER_PDF and E2E_POLICY_PDF are set
 * (a rejection letter and the matching policy wording); E2E_MEDICAL_PDF and
 * E2E_PROPOSAL_PDF are added to the case when set.
 *
 * React Native's FormData takes { uri, name, type }; Node's doesn't, so this
 * test swaps in a small XMLHttpRequest stand-in that reads the file from disk
 * and posts it with fetch. Everything else is the app's real client.
 */
import { readFileSync } from 'fs';

import { createApi, pageImagePath } from '../src/lib/api';

const base = process.env.E2E_API_BASE;
const token = process.env.E2E_TOKEN;
const pdf = process.env.E2E_PDF;
const run = base && token && pdf ? describe : describe.skip;

class NodeXhr {
  private method = 'GET';
  private url = '';
  private headers: Record<string, string> = {};
  status = 0;
  responseText = '';
  timeout = 0;
  upload = { onprogress: null as null | ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) };
  onload: null | (() => void) = null;
  onerror: null | (() => void) = null;
  ontimeout: null | (() => void) = null;
  open(m: string, u: string) {
    this.method = m;
    this.url = u;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  send(form: { _parts?: [string, { uri: string; name: string; type: string }][] }) {
    // RNFormData (below) keeps appended parts in _parts.
    const [, file] = form._parts![0];
    const bytes = readFileSync(file.uri.replace('file://', ''));
    const fd = new (globalThis as any).NodeFormData();
    fd.append('file', new Blob([bytes], { type: file.type }), file.name);
    this.upload.onprogress?.({ lengthComputable: true, loaded: bytes.length, total: bytes.length });
    (globalThis as any)
      .nodeFetch(this.url, { method: this.method, headers: this.headers, body: fd })
      .then(async (r: Response) => {
        this.status = r.status;
        this.responseText = await r.text();
        this.onload?.();
      })
      .catch(() => this.onerror?.());
  }
}

run('backend contract (live)', () => {
  jest.setTimeout(120_000);

  const realFormData = globalThis.FormData;
  beforeAll(() => {
    // The client appends { uri, name, type } the React Native way. Swap in a
    // FormData that records parts; the XHR stand-in rebuilds a real one.
    (globalThis as any).nodeFetch = globalThis.fetch;
    (globalThis as any).NodeFormData = realFormData;
    (globalThis as any).FormData = class RNFormData {
      _parts: [string, unknown][] = [];
      append(k: string, v: unknown) {
        this._parts.push([k, v]);
      }
    };
  });
  afterAll(() => {
    (globalThis as any).FormData = realFormData;
  });

  it('uploads, processes, lists, reads and deletes a document', async () => {
    const api = createApi({
      baseUrl: base!,
      getToken: async () => token!,
      fetchImpl: (...args: Parameters<typeof fetch>) => (globalThis as any).nodeFetch(...args),
      createXhr: () => new NodeXhr() as unknown as XMLHttpRequest,
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 500))),
    });
    const up = await api.uploadDocument({ uri: `file://${pdf!}`, name: 'Policy wording.pdf', type: 'application/pdf' });
    expect(['queued', 'ready']).toContain(up.status);

    const final = await api.waitForProcessing(up.document_id, { intervalMs: 500, timeoutMs: 60_000 });
    expect(final.status).toBe('ready');
    expect(final.page_count).toBeGreaterThan(0);

    const list = await api.listDocuments();
    expect(list.map((d) => d.id)).toContain(up.document_id);

    const doc = await api.getDocument(up.document_id);
    expect(doc.original_filename ?? doc.filename).toContain('Policy wording');

    // The Clause view's page image, with a highlight.
    const png = await (globalThis as any).nodeFetch(`${base}${pageImagePath(up.document_id, 1, '72,72,300,120')}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(png.status).toBe(200);
    expect(png.headers.get('content-type')).toBe('image/png');

    await api.deleteDocument(up.document_id);
    await expect(api.getDocument(up.document_id)).rejects.toMatchObject({ status: 404 });
  });

  it('rejects a request without a valid token', async () => {
    const api = createApi({ baseUrl: base!, getToken: async () => 'not-a-token', fetchImpl: (...a: Parameters<typeof fetch>) => (globalThis as any).nodeFetch(...a) });
    await expect(api.listDocuments()).rejects.toMatchObject({ status: 401 });
  });
});

const letterPdf = process.env.E2E_LETTER_PDF;
const policyPdf = process.env.E2E_POLICY_PDF;
const runCase = base && token && letterPdf && policyPdf ? describe : describe.skip;

runCase('Claim Check flow (live)', () => {
  jest.setTimeout(300_000);
  const realFormData = globalThis.FormData;
  beforeAll(() => {
    (globalThis as any).nodeFetch = globalThis.fetch;
    (globalThis as any).NodeFormData = realFormData;
    (globalThis as any).FormData = class RNFormData {
      _parts: [string, unknown][] = [];
      append(k: string, v: unknown) {
        this._parts.push([k, v]);
      }
    };
  });
  afterAll(() => {
    (globalThis as any).FormData = realFormData;
  });

  it('creates a case, analyses it in the background and reads the report', async () => {
    const api = createApi({
      baseUrl: base!,
      getToken: async () => token!,
      fetchImpl: (...args: Parameters<typeof fetch>) => (globalThis as any).nodeFetch(...args),
      createXhr: () => new NodeXhr() as unknown as XMLHttpRequest,
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 500))),
    });
    const up = async (file: string, name: string) => {
      const r = await api.uploadDocument({ uri: `file://${file}`, name, type: 'application/pdf' });
      const s = await api.waitForProcessing(r.document_id, { intervalMs: 500, timeoutMs: 60_000 });
      expect(s.status).toBe('ready');
      return r.document_id;
    };
    const letter = await up(letterPdf!, 'Rejection letter.pdf');
    const policy = await up(policyPdf!, 'Policy wording.pdf');

    const docs: { document_id: string; role: 'decision_letter' | 'policy_wording' | 'medical_record' | 'proposal_form' }[] = [
      { document_id: letter, role: 'decision_letter' },
      { document_id: policy, role: 'policy_wording' },
    ];
    if (process.env.E2E_MEDICAL_PDF) docs.push({ document_id: await up(process.env.E2E_MEDICAL_PDF, 'Discharge summary.pdf'), role: 'medical_record' });
    if (process.env.E2E_PROPOSAL_PDF) docs.push({ document_id: await up(process.env.E2E_PROPOSAL_PDF, 'Proposal form.pdf'), role: 'proposal_form' });
    const created = await api.createCase('E2E claim', docs);
    expect(created.status).toBe('draft');

    const started = await api.analyseCase(created.id);
    expect(['analysing', 'done']).toContain(started.status);

    let c = started;
    for (let i = 0; i < 240 && c.status === 'analysing'; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      c = await api.getCase(created.id);
    }
    expect(c.status).toBe('done');
    expect(c.result!.findings.length).toBeGreaterThan(0);
    for (const f of c.result!.findings) {
      expect(['supported', 'contradicted', 'not_in_policy', 'needs_info']).toContain(f.verdict);
    }

    const fb = await api.rateFinding(c.id, c.result!.findings[0], true, 'e2e');
    expect(fb.id).toBeTruthy();

    expect((await api.listCases()).map((x) => x.id)).toContain(c.id);
    await api.deleteCase(c.id);
    for (const d of docs) await api.deleteDocument(d.document_id);
    await expect(api.getCase(c.id)).rejects.toMatchObject({ status: 404 });
  });
});
