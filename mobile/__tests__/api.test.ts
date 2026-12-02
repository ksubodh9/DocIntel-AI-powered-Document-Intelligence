import { ApiError, createApi, errorMessage } from '../src/lib/api';
import { createUploadQueue, type UploadJob } from '../src/lib/uploadQueue';

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) } as Response;
}

class FakeXhr {
  static last: FakeXhr;
  method = '';
  url = '';
  headers: Record<string, string> = {};
  status = 0;
  responseText = '';
  timeout = 0;
  body: unknown;
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  constructor() {
    FakeXhr.last = this;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  send(body: unknown) {
    this.body = body;
  }
  respond(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload?.();
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('api client', () => {
  it('sends the bearer token and parses JSON', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, [{ id: 'd1' }]));
    const api = createApi({ baseUrl: 'http://x/api/v1', getToken: async () => 'tok', fetchImpl });
    expect(await api.listDocuments()).toEqual([{ id: 'd1' }]);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://x/api/v1/documents');
    expect(init.headers.Authorization).toBe('Bearer tok');
  });

  it('turns FastAPI errors into readable messages and signals 401', async () => {
    const onUnauthorized = jest.fn();
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(401, { detail: 'Token has expired. Please sign in again.' }));
    const api = createApi({ baseUrl: 'http://x', getToken: async () => null, fetchImpl, onUnauthorized });
    await expect(api.getDocument('a')).rejects.toMatchObject({ status: 401, message: 'Token has expired. Please sign in again.' });
    expect(onUnauthorized).toHaveBeenCalled();
    expect(errorMessage(429, { detail: { message: 'Slow down', retry_after: 5 } })).toBe('Slow down');
    expect(errorMessage(500, null)).toMatch(/server/);
  });

  it('reports network failure as status 0', async () => {
    const api = createApi({ baseUrl: 'http://x', getToken: async () => null, fetchImpl: jest.fn().mockRejectedValue(new TypeError('Network request failed')) });
    await expect(api.listDocuments()).rejects.toMatchObject({ status: 0 });
  });

  it('encodes ids in paths', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(204, undefined));
    const api = createApi({ baseUrl: 'http://x', getToken: async () => null, fetchImpl });
    await api.deleteDocument('a/b');
    expect(fetchImpl.mock.calls[0][0]).toBe('http://x/document/a%2Fb');
    expect(fetchImpl.mock.calls[0][1].method).toBe('DELETE');
  });

  it('uploads with progress and auth header', async () => {
    const api = createApi({ baseUrl: 'http://x', getToken: async () => 'tok', createXhr: () => new FakeXhr() as unknown as XMLHttpRequest });
    const progress: number[] = [];
    const p = api.uploadDocument({ uri: 'file:///a.pdf', name: 'a.pdf', type: 'application/pdf' }, (f) => progress.push(f));
    await tick();
    const xhr = FakeXhr.last;
    expect(xhr.method).toBe('POST');
    expect(xhr.url).toBe('http://x/upload');
    expect(xhr.headers.Authorization).toBe('Bearer tok');
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
    xhr.respond(202, { document_id: 'd1', status: 'queued', filename: 'a.pdf', file_size: 100, page_count: 0, message: 'queued' });
    await expect(p).resolves.toMatchObject({ document_id: 'd1', status: 'queued' });
    expect(progress).toEqual([0.5, 1]);
  });

  it('rejects an upload the server refuses', async () => {
    const api = createApi({ baseUrl: 'http://x', getToken: async () => null, createXhr: () => new FakeXhr() as unknown as XMLHttpRequest });
    const p = api.uploadDocument({ uri: 'file:///a.pdf', name: 'a.pdf', type: 'application/pdf' });
    await tick();
    FakeXhr.last.respond(413, { detail: 'File exceeds 50 MB.' });
    await expect(p).rejects.toEqual(new ApiError('File exceeds 50 MB.', 413));
  });

  it('polls status until ready', async () => {
    const statuses = ['queued', 'processing', 'ready'];
    const fetchImpl = jest.fn().mockImplementation(async () => jsonResponse(200, { document_id: 'd', status: statuses.shift(), error_message: null, page_count: 3, attempts: 1 }));
    const sleep = jest.fn().mockResolvedValue(undefined);
    const api = createApi({ baseUrl: 'http://x', getToken: async () => null, fetchImpl, sleep });
    const final = await api.waitForProcessing('d');
    expect(final.status).toBe('ready');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });
});

describe('upload queue', () => {
  async function settle(queue: ReturnType<typeof createUploadQueue>) {
    for (let i = 0; i < 20; i++) await tick();
    return queue.jobs;
  }

  it('uploads, waits for processing and marks ready', async () => {
    const api = {
      uploadDocument: jest.fn(async (_f, onProgress?: (f: number) => void) => {
        onProgress?.(0.5);
        return { document_id: 'd1', status: 'queued', filename: 'a.pdf', file_size: 1, page_count: 0, message: '' };
      }),
      waitForProcessing: jest.fn(async () => ({ document_id: 'd1', status: 'ready', error_message: null, page_count: 2, attempts: 1 })),
    };
    const queue = createUploadQueue(api, 50);
    const seen: UploadJob['phase'][] = [];
    queue.subscribe((jobs) => jobs[0] && seen.push(jobs[0].phase));
    queue.add([{ uri: 'file:///a.pdf', name: 'a.pdf', type: 'application/pdf', size: 10 }]);
    const jobs = await settle(queue);
    expect(jobs[0]).toMatchObject({ phase: 'ready', documentId: 'd1' });
    expect(seen).toEqual(expect.arrayContaining(['waiting', 'uploading', 'processing', 'ready']));
  });

  it('rejects unsupported files locally without calling the server', async () => {
    const api = { uploadDocument: jest.fn(), waitForProcessing: jest.fn() };
    const queue = createUploadQueue(api, 50);
    queue.add([{ uri: 'file:///a.exe', name: 'a.exe', type: 'application/octet-stream', size: 10 }]);
    const jobs = await settle(queue);
    expect(jobs[0].phase).toBe('error');
    expect(api.uploadDocument).not.toHaveBeenCalled();
  });

  it('records server-side validation errors and processing failures', async () => {
    const api = {
      uploadDocument: jest
        .fn()
        .mockResolvedValueOnce({ document_id: 'bad', status: 'error', filename: 'x.pdf', file_size: 1, page_count: 0, message: 'This PDF is corrupted.' })
        .mockResolvedValueOnce({ document_id: 'd2', status: 'queued', filename: 'y.pdf', file_size: 1, page_count: 0, message: '' }),
      waitForProcessing: jest.fn(async () => ({ document_id: 'd2', status: 'error', error_message: 'No text found.', page_count: 0, attempts: 3 })),
    };
    const queue = createUploadQueue(api, 50);
    queue.add([
      { uri: 'file:///x.pdf', name: 'x.pdf', type: 'application/pdf', size: 1 },
      { uri: 'file:///y.pdf', name: 'y.pdf', type: 'application/pdf', size: 1 },
    ]);
    const jobs = await settle(queue);
    const byName = Object.fromEntries(jobs.map((j) => [j.name, j]));
    expect(byName['x.pdf']).toMatchObject({ phase: 'error', error: 'This PDF is corrupted.' });
    expect(byName['y.pdf']).toMatchObject({ phase: 'error', error: 'No text found.' });
    expect(api.uploadDocument).toHaveBeenCalledTimes(2); // one at a time, both attempted
  });

  it('clears finished jobs', async () => {
    const api = { uploadDocument: jest.fn(), waitForProcessing: jest.fn() };
    const queue = createUploadQueue(api, 50);
    queue.add([{ uri: 'u', name: 'a.exe', type: 't', size: 1 }]);
    queue.clearFinished();
    expect(queue.jobs).toHaveLength(0);
  });
});
