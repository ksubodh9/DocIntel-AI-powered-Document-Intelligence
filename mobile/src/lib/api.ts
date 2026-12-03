// Typed client for the BimaVani (pdf-agent) FastAPI backend (/api/v1).
// Dependencies (token, fetch, XMLHttpRequest) are injected so the client can
// be unit-tested without a device or a server.

export type DocumentStatus = 'queued' | 'processing' | 'ready' | 'error';

export interface DocumentDetail {
  id: string;
  filename: string;
  original_filename?: string | null;
  file_size: number;
  page_count: number;
  document_type: string | null;
  classification_confidence: number | null;
  status: DocumentStatus | string;
  short_summary: string | null;
  detailed_summary: string | null;
  topics: string[] | null;
  keywords: string[] | null;
  entities: string[] | null;
  suggested_questions: string[] | null;
  doc_metadata: Record<string, unknown> | null;
  has_tables: boolean | null;
  table_count: number | null;
  created_at: string | null;
}

export interface UploadResponse {
  document_id: string;
  filename: string;
  file_size: number;
  page_count: number;
  status: DocumentStatus | string;
  message: string;
}

export interface StatusResponse {
  document_id: string;
  status: DocumentStatus | string;
  error_message: string | null;
  page_count: number;
  attempts: number;
}

export interface UploadFile {
  uri: string;
  name: string;
  type: string;
}

export interface Citation {
  page: number;
  text: string;
  chunk_id: string;
  relevance_score: number;
  document_id?: string | null;
  document_name?: string | null;
  section?: string | null;
  location?: { page_width: number; page_height: number; boxes: number[][] } | null;
}

export interface ChatAnswer {
  document_id: string;
  message_id: string;
  answer: string;
  citations: Citation[];
  sources_found: boolean;
}

export interface ChatHistoryItem {
  id: string;
  role: 'user' | 'assistant' | string;
  content: string;
  citations?: Citation[] | null;
  created_at?: string | null;
}

// ── Claim Check ────────────────────────────────────────────────────────────

export type DocumentRole =
  | 'policy_wording'
  | 'policy_schedule'
  | 'decision_letter'
  | 'medical_record'
  | 'proposal_form'
  | 'bill'
  | 'other';
export type Verdict = 'supported' | 'contradicted' | 'not_in_policy' | 'needs_info';

export interface Evidence {
  document_id: string;
  role: DocumentRole;
  page: number;
  section_ref?: string | null;
  quote: string;
  location?: Citation['location'];
}

export interface Finding {
  assertion_id: string;
  verdict: Verdict;
  title: string;
  explanation: string;
  letter_quote?: string | null;
  evidence: Evidence[];
  computed?: Record<string, unknown> | null;
  decided_by: 'llm' | 'rule' | string;
  /** Whether the clause the letter cites was found by its number (null when none was cited). */
  clause_found?: boolean | null;
}

export interface ClaimCheckReport {
  findings: Finding[];
  counts: Record<string, number>;
  points_to_raise: string[];
  facts: Record<string, unknown>;
  dropped_quotes: number;
  disclaimer: string;
}

export type CaseStatus = 'draft' | 'analysing' | 'done' | 'error';

export interface CaseDocument {
  document_id: string;
  role: DocumentRole;
  filename?: string | null;
  status?: string | null;
}

export interface Case {
  id: string;
  title: string;
  kind: string;
  status: CaseStatus | string;
  documents: CaseDocument[];
  result?: ClaimCheckReport | null;
  error_message?: string | null;
  created_at?: string | null;
}

// ── Policy Card (GET/POST /policies) ─────────────────────────────────────────

/** A verified quote on a page; every line of a Policy Card carries one. */
export type PolicySource = Evidence;

export interface OverviewField {
  value: string;
  source: PolicySource;
}

export interface PolicyOverview {
  plan_name?: OverviewField | null;
  insurer?: OverviewField | null;
  policy_number?: OverviewField | null;
  sum_insured?: OverviewField | null;
  sum_insured_amount?: number | null;
  start_date?: OverviewField | null;
  end_date?: OverviewField | null;
  first_inception_date?: OverviewField | null;
  insured_members: string[];
}

export interface WaitingComputed {
  rule: 'waiting_period';
  counted_from: string;
  covered_from: string;
  progress: number;
  complete: boolean;
  basis?: 'first_inception' | 'policy_start';
}

export interface CardItem {
  id: string;
  section: 'limit' | 'waiting_period' | 'exclusion';
  kind: string;
  title: string;
  detail?: string | null;
  applies_to?: string | null;
  /** Applies only if the policyholder chose it ("if opted"); decided from the quote. */
  optional?: boolean;
  percent?: number | null;
  amount?: number | null;
  months?: number | null;
  days?: number | null;
  computed?: (WaitingComputed | { rule: 'room_rent'; daily_cap: number } | Record<string, unknown>) | null;
  source: PolicySource;
}

export interface PolicyCardResult {
  overview: PolicyOverview;
  limits: CardItem[];
  waiting_periods: CardItem[];
  exclusions: CardItem[];
  notes: string[];
  dropped_quotes: number;
  as_of: string;
  disclaimer: string;
}

export type PolicyStatus = 'draft' | 'building' | 'ready' | 'error';

export interface PolicyCard {
  id: string;
  title: string;
  status: PolicyStatus | string;
  documents: CaseDocument[];
  result?: PolicyCardResult | null;
  error_message?: string | null;
  created_at?: string | null;
}

// ── Grievance letter (/cases/{id}/letter, /cases/{id}/grievance) ─────────────

export type LetterLanguage = 'en' | 'hi';
export type LetterTone = 'polite' | 'firm';

export interface LetterDetails {
  name?: string;
  policy_number?: string;
  claim_number?: string;
  insurer?: string;
  patient?: string;
  letter_date?: string;
}

export interface Letter {
  subject: string;
  body: string;
  blanks: string[];
  points: number;
  language: LetterLanguage;
  tone: LetterTone;
  translated: boolean;
}

export interface TimelineStep {
  key: 'sent' | 'insurer_reply' | 'ombudsman_open' | 'ombudsman_deadline' | string;
  title: string;
  detail?: string | null;
  date: string;
  state: 'done' | 'due' | 'upcoming' | 'overdue' | string;
}

export interface Grievance {
  case_id: string;
  language: LetterLanguage;
  tone: LetterTone;
  subject: string;
  body: string;
  sent_on?: string | null;
  reply_on?: string | null;
  timeline: TimelineStep[];
}

export interface GrievanceSummary {
  case_id: string;
  case_title: string;
  sent_on?: string | null;
  reply_on?: string | null;
  timeline: TimelineStep[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter = 0,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Turn a FastAPI error body into a message a person can read. */
export function errorMessage(status: number, body: unknown): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === 'string') return detail;
  if (detail && typeof detail === 'object' && 'message' in detail) {
    return String((detail as { message: unknown }).message);
  }
  if (Array.isArray(detail)) return 'The request was not valid.';
  if (status === 401) return 'Your session has ended. Please sign in again.';
  if (status === 413) return 'This file is too large.';
  if (status === 429) return 'Too many requests. Please wait a moment and try again.';
  if (status >= 500) return 'The server had a problem. Please try again.';
  return `Request failed (${status}).`;
}

function retryAfterOf(body: unknown): number {
  const detail = (body as { detail?: { retry_after?: number } } | null)?.detail;
  return typeof detail === 'object' && detail && typeof detail.retry_after === 'number' ? detail.retry_after : 0;
}

function parseJson(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export interface ApiDeps {
  baseUrl: string;
  getToken: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  createXhr?: () => XMLHttpRequest;
  onUnauthorized?: () => void;
  sleep?: (ms: number) => Promise<void>;
}

export function createApi(deps: ApiDeps) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const createXhr = deps.createXhr ?? (() => new XMLHttpRequest());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function authHeaders(): Promise<Record<string, string>> {
    const token = await deps.getToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  function fail(status: number, body: unknown): never {
    if (status === 401) deps.onUnauthorized?.();
    throw new ApiError(errorMessage(status, body), status, retryAfterOf(body));
  }

  async function request<T>(method: string, path: string, init: RequestInit = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetchImpl(`${deps.baseUrl}${path}`, {
        ...init,
        method,
        headers: { Accept: 'application/json', ...(await authHeaders()), ...(init.headers as object) },
      });
    } catch {
      throw new ApiError("Can't reach BimaVani. Check your connection and try again.", 0);
    }
    const body = parseJson(await res.text());
    if (!res.ok) fail(res.status, body);
    return body as T;
  }

  /**
   * Upload one file. Uses XMLHttpRequest because fetch has no upload progress.
   * Resolves on 201/202; the document may still be queued for processing.
   */
  async function uploadDocument(file: UploadFile, onProgress?: (fraction: number) => void): Promise<UploadResponse> {
    const headers = await authHeaders();
    return new Promise((resolve, reject) => {
      const xhr = createXhr();
      xhr.open('POST', `${deps.baseUrl}/upload`);
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.timeout = 10 * 60_000;
      if (xhr.upload && onProgress) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable && e.total > 0) onProgress(Math.min(1, e.loaded / e.total));
        };
      }
      xhr.onload = () => {
        const body = parseJson(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress?.(1);
          resolve(body as UploadResponse);
          return;
        }
        if (xhr.status === 401) deps.onUnauthorized?.();
        reject(new ApiError(errorMessage(xhr.status, body), xhr.status, retryAfterOf(body)));
      };
      xhr.onerror = () => reject(new ApiError('The upload failed. Check your connection and try again.', 0));
      xhr.ontimeout = () => reject(new ApiError('The upload took too long. Try again on a better connection.', 0));

      const form = new FormData();
      // React Native's FormData accepts { uri, name, type } for files.
      form.append('file', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
      xhr.send(form);
    });
  }

  async function waitForProcessing(
    docId: string,
    opts: { intervalMs?: number; timeoutMs?: number; signal?: { cancelled: boolean } } = {},
  ): Promise<StatusResponse> {
    const { intervalMs = 2000, timeoutMs = 10 * 60_000, signal } = opts;
    const started = Date.now();
    for (;;) {
      const status = await request<StatusResponse>('GET', `/document/${encodeURIComponent(docId)}/status`);
      if (status.status === 'ready' || status.status === 'error') return status;
      if (signal?.cancelled) return status;
      if (Date.now() - started > timeoutMs) {
        throw new ApiError('Processing is taking longer than expected. It will keep going; check back shortly.', 0);
      }
      await sleep(intervalMs);
    }
  }

  const json = (body: unknown): RequestInit => ({ body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  const id = encodeURIComponent;

  return {
    // Chat with one document. The answer is grounded in its text; sources_found
    // is false when the document doesn't say.
    ask: (documentId: string, message: string) =>
      request<ChatAnswer>('POST', '/chat', json({ document_id: documentId, message, include_history: true })),
    chatHistory: (documentId: string) =>
      request<{ document_id: string; messages: ChatHistoryItem[] }>('GET', `/document/${id(documentId)}/history`).then((r) => r.messages),
    suggestedQuestions: (documentId: string) =>
      request<{ document_id: string; questions: string[] }>('GET', `/questions/${id(documentId)}`).then((r) => r.questions),

    listCases: () => request<Case[]>('GET', '/cases'),
    getCase: (caseId: string) => request<Case>('GET', `/cases/${id(caseId)}`),
    createCase: (title: string, documents: { document_id: string; role: DocumentRole }[]) =>
      request<Case>('POST', '/cases', json({ title, documents })),
    deleteCase: (caseId: string) => request<null>('DELETE', `/cases/${id(caseId)}`),
    // Returns at once (202); poll getCase until status is done or error.
    analyseCase: (caseId: string) => request<Case>('POST', `/cases/${id(caseId)}/analyse?background=true`),
    draftLetter: (caseId: string, language: LetterLanguage, tone: LetterTone, details: LetterDetails = {}) =>
      request<Letter>('POST', `/cases/${id(caseId)}/letter`, json({ language, tone, details })),
    /** The saved letter, or null when none has been saved yet. */
    getGrievance: async (caseId: string): Promise<Grievance | null> => {
      try {
        return await request<Grievance>('GET', `/cases/${id(caseId)}/grievance`);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
    saveGrievance: (
      caseId: string,
      g: { language: LetterLanguage; tone: LetterTone; subject: string; body: string; sent_on?: string | null; reply_on?: string | null },
    ) => request<Grievance>('PUT', `/cases/${id(caseId)}/grievance`, json(g)),
    listGrievances: () => request<GrievanceSummary[]>('GET', '/grievances'),
    listPolicies: () => request<PolicyCard[]>('GET', '/policies'),
    getPolicy: (policyId: string) => request<PolicyCard>('GET', `/policies/${id(policyId)}`),
    createPolicy: (documents: { document_id: string; role: DocumentRole }[], title?: string) =>
      request<PolicyCard>('POST', '/policies', json(title ? { title, documents } : { documents })),
    deletePolicy: (policyId: string) => request<null>('DELETE', `/policies/${id(policyId)}`),
    // Returns at once (202); poll getPolicy until status is ready or error.
    buildPolicy: (policyId: string) => request<PolicyCard>('POST', `/policies/${id(policyId)}/build?background=true`),

    // "Is this finding right?" Stored as product feedback so it can grow the gold set.
    rateFinding: (caseId: string, finding: Pick<Finding, 'assertion_id' | 'verdict'>, correct: boolean, note?: string) =>
      request<{ id: string }>(
        'POST',
        '/feedback',
        json({
          category: 'claim_finding',
          rating: correct ? 5 : 1,
          comment: [`verdict=${finding.verdict}`, `user=${correct ? 'correct' : 'wrong'}`, note?.trim()].filter(Boolean).join('; '),
          route: `cases/${caseId}/findings/${finding.assertion_id}`,
          last_feature_used: 'claim_check',
        }),
      ),

    listDocuments: () => request<DocumentDetail[]>('GET', '/documents'),
    getDocument: (id: string) => request<DocumentDetail>('GET', `/document/${encodeURIComponent(id)}`),
    getStatus: (id: string) => request<StatusResponse>('GET', `/document/${encodeURIComponent(id)}/status`),
    deleteDocument: (id: string) => request<null>('DELETE', `/document/${encodeURIComponent(id)}`),
    uploadDocument,
    waitForProcessing,
  };
}

export type Api = ReturnType<typeof createApi>;

/** Highlight boxes for a page image: "x0,y0,x1,y1;…" in PDF points, rounded. */
export function boxesParam(location: Citation['location'] | undefined): string | undefined {
  const boxes = location?.boxes ?? [];
  if (!boxes.length) return undefined;
  return boxes
    .slice(0, 20)
    .map((b) => b.slice(0, 4).map((v) => Math.round(v * 10) / 10).join(','))
    .join(';');
}

/** Path (under the API base) of a rendered page, optionally with highlights. */
export function pageImagePath(documentId: string, page: number, boxes?: string, zoom = 2): string {
  const q = new URLSearchParams({ zoom: String(zoom) });
  if (boxes) q.set('boxes', boxes);
  return `/document/${encodeURIComponent(documentId)}/page/${page}.png?${q.toString()}`;
}
