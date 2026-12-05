/**
 * Project Echo - Centralized Backend API Service
 * ------------------------------------------------------------
 * Connects the Vanilla JS frontend to the FastAPI backend using
 * `VITE_API_BASE_URL` (with optional Settings override).
 *
 * Exposes `window.EchoAPI` and ES module exports.
 */

const ENV_API_BASE_URL = (import.meta.env?.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
const STORAGE_KEY = 'project_echo_workspace_v2';
const DEFAULT_TIMEOUT_MS = 15000;

export class ApiError extends Error {
  /**
   * @param {string} message User-friendly error message.
   * @param {object} [meta] Optional status/payload metadata.
   */
  constructor(message, meta = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = meta.status || 0;
    this.code = meta.code || 'API_ERROR';
    this.details = meta.details || null;
  }
}

/**
 * Resolves the active backend base URL.
 * Prefers an explicit Settings URL if saved, otherwise `VITE_API_BASE_URL`.
 */
export function getApiBaseUrl() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const override = (parsed?.settings?.apiEndpoint || '').trim().replace(/\/+$/, '');
      if (override) return override;
    }
  } catch {
    // Ignore localStorage parse errors and fall back to env config.
  }
  return ENV_API_BASE_URL;
}

export function getConfiguredEnvBaseUrl() {
  return ENV_API_BASE_URL;
}

/**
 * Extracts a human-readable error message from a non-OK backend response.
 * Prioritizes `{ error: "message" }` per API contract.
 */
async function extractErrorMessage(res) {
  let payload = null;
  const contentType = res.headers.get('content-type') || '';

  if (contentType.includes('application/json')) {
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }
  } else {
    try {
      const text = await res.text();
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch {
          payload = { error: text.slice(0, 300) };
        }
      }
    } catch {
      payload = null;
    }
  }

  if (payload && typeof payload === 'object') {
    if (typeof payload.error === 'string' && payload.error.trim()) {
      return { message: payload.error.trim(), payload };
    }
    if (typeof payload.detail === 'string' && payload.detail.trim()) {
      return { message: payload.detail.trim(), payload };
    }
    if (Array.isArray(payload.detail) && payload.detail.length > 0) {
      const first = payload.detail[0];
      if (first?.msg) {
        return { message: String(first.msg), payload };
      }
    }
    if (typeof payload.message === 'string' && payload.message.trim()) {
      return { message: payload.message.trim(), payload };
    }
  }

  return {
    message: `Request failed with HTTP ${res.status}${res.statusText ? ` (${res.statusText})` : ''}.`,
    payload
  };
}

/**
 * Performs an HTTP request against the configured FastAPI backend.
 */
export async function request(path, options = {}) {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    throw new ApiError(
      'Backend API URL is not configured. Set VITE_API_BASE_URL in .env or configure it in Settings.',
      { code: 'NO_BASE_URL' }
    );
  }

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${baseUrl}${normalizedPath}`;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;

  const headers = new Headers(options.headers || {});
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (!isFormData && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: options.method || 'GET',
      headers,
      body: options.body,
      signal: controller.signal
    });

    if (!res.ok) {
      const { message, payload } = await extractErrorMessage(res);
      throw new ApiError(message, {
        status: res.status,
        code: 'HTTP_ERROR',
        details: payload
      });
    }

    const contentType = res.headers.get('content-type') || '';
    if (res.status === 204) return null;
    if (contentType.includes('application/json')) {
      const data = await res.json();
      if (data && typeof data === 'object' && !Array.isArray(data) && typeof data.error === 'string' && data.error.trim()) {
        throw new ApiError(data.error.trim(), {
          status: res.status,
          code: 'BACKEND_ERROR',
          details: data
        });
      }
      return data;
    }
    return await res.text();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err?.name === 'AbortError') {
      throw new ApiError(
        `Request to ${url} timed out after ${Math.round(timeoutMs / 1000)}s.`,
        { code: 'TIMEOUT' }
      );
    }
    throw new ApiError(
      `Unable to reach FastAPI backend at ${baseUrl}. Ensure the server is running and CORS allows ${window.location.origin}.`,
      { code: 'NETWORK_ERROR', details: err?.message || String(err) }
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 1. GET /documents
 * Response: [{doc_id, title, project, author, date}]
 */
export async function getDocuments() {
  const data = await request('/documents', { method: 'GET' });
  if (!Array.isArray(data)) {
    throw new ApiError('Invalid response from GET /documents: expected an array of documents.', {
      code: 'INVALID_RESPONSE',
      details: data
    });
  }
  return data.map((item) => ({
    doc_id: item?.doc_id ?? '',
    title: item?.title ?? 'Untitled Document',
    project: item?.project ?? 'Unassigned',
    author: item?.author ?? 'Unknown',
    date: item?.date ?? '—'
  }));
}

/**
 * 2. POST /upload
 * Multipart fields: file, project, author, date
 * Response: {doc_id, chunks, alerts: []}
 */
export async function uploadDocument({ file, project, author, date }) {
  if (!file) {
    throw new ApiError('Please select a file to upload.', { code: 'VALIDATION_ERROR' });
  }

  const formData = new FormData();
  formData.append('file', file);
  formData.append('project', String(project || '').trim());
  formData.append('author', String(author || '').trim());
  formData.append('date', String(date || '').trim());

  const data = await request('/upload', {
    method: 'POST',
    body: formData,
    timeoutMs: 60000
  });

  if (!data || typeof data !== 'object') {
    throw new ApiError('Invalid response from POST /upload.', {
      code: 'INVALID_RESPONSE',
      details: data
    });
  }

  return {
    doc_id: data.doc_id ?? '',
    chunks: typeof data.chunks === 'number' ? data.chunks : Number(data.chunks || 0),
    alerts: Array.isArray(data.alerts) ? data.alerts : []
  };
}

/**
 * 3. POST /ask
 * Request: {question, history: []}
 * Response: {answer, sources: [{doc_id, title, snippet}]}
 */
export async function askQuestion({ question, history = [] }) {
  const cleanQuestion = String(question || '').trim();
  if (!cleanQuestion) {
    throw new ApiError('Please enter a question before asking Echo.', { code: 'VALIDATION_ERROR' });
  }

  const normalizedHistory = Array.isArray(history) ? history : [];
  const data = await request('/ask', {
    method: 'POST',
    body: JSON.stringify({
      question: cleanQuestion,
      history: normalizedHistory
    }),
    timeoutMs: 45000
  });

  if (!data || typeof data !== 'object' || typeof data.answer !== 'string') {
    throw new ApiError('Invalid response from POST /ask: expected {answer, sources}.', {
      code: 'INVALID_RESPONSE',
      details: data
    });
  }

  const sources = Array.isArray(data.sources)
    ? data.sources.map((s) => ({
        doc_id: String(s?.doc_id ?? ''),
        title: String(s?.title || s?.doc_id || 'Untitled Source'),
        snippet: String(s?.snippet || '')
      }))
    : [];

  return {
    answer: data.answer,
    sources
  };
}

/**
 * 4. POST /discover
 * Request: {issue_text, project}
 * Response: {alerts: [{title, why_relevant, solution, source: {doc_id, title, snippet}}]}
 */
export async function discoverKnowledge({ issue_text, project = '' }) {
  const cleanIssue = String(issue_text || '').trim();
  const cleanProject = String(project || '').trim();
  if (!cleanIssue) {
    throw new ApiError('Please enter an issue description before running discovery.', {
      code: 'VALIDATION_ERROR'
    });
  }

  const data = await request('/discover', {
    method: 'POST',
    body: JSON.stringify({
      issue_text: cleanIssue,
      project: cleanProject
    }),
    timeoutMs: 45000
  });

  if (!data || typeof data !== 'object' || !Array.isArray(data.alerts)) {
    throw new ApiError('Invalid response from POST /discover: expected {alerts: []}.', {
      code: 'INVALID_RESPONSE',
      details: data
    });
  }

  return {
    alerts: data.alerts.map((alert) => ({
      title: String(alert?.title || 'Forgotten Knowledge Match'),
      why_relevant: String(alert?.why_relevant || ''),
      solution: String(alert?.solution || ''),
      source: {
        doc_id: String(alert?.source?.doc_id ?? ''),
        title: String(alert?.source?.title || alert?.source?.doc_id || 'Untitled Source'),
        snippet: String(alert?.source?.snippet || '')
      }
    }))
  };
}

/**
 * 5. GET /timeline?project=
 * Response: [{date, decision, reason, source, status}]
 */
export async function getTimeline(project = '') {
  const cleanProject = String(project || '').trim();
  const path = `/timeline?project=${encodeURIComponent(cleanProject)}`;
  const data = await request(path, { method: 'GET' });

  if (!Array.isArray(data)) {
    throw new ApiError('Invalid response from GET /timeline: expected an array of timeline items.', {
      code: 'INVALID_RESPONSE',
      details: data
    });
  }

  return data.map((item) => ({
    date: String(item?.date || '—'),
    decision: String(item?.decision || 'Untitled Decision'),
    reason: String(item?.reason || ''),
    source: String(item?.source || 'Unknown Source'),
    status: String(item?.status || 'active').toLowerCase()
  }));
}

function normalizeConflictSource(src) {
  if (!src || typeof src !== 'object') return null;
  const docId = String(src.doc_id ?? '').trim();
  const title = String(src.title ?? '').trim();
  const snippet = String(src.snippet ?? '').trim();
  if (!docId && !title && !snippet) return null;
  return {
    doc_id: docId,
    title: title || docId || 'Source Document',
    snippet
  };
}

/**
 * 6. GET /conflicts
 * Response: [{topic, old, new, explanation, old_source?, new_source?}]
 */
export async function getConflicts() {
  const data = await request('/conflicts', { method: 'GET' });

  if (!Array.isArray(data)) {
    throw new ApiError('Invalid response from GET /conflicts: expected an array of conflicts.', {
      code: 'INVALID_RESPONSE',
      details: data
    });
  }

  return data.map((item) => ({
    topic: String(item?.topic || 'Policy / Decision Conflict'),
    old: String(item?.old || ''),
    new: String(item?.new || ''),
    explanation: String(item?.explanation || ''),
    old_source: normalizeConflictSource(item?.old_source),
    new_source: normalizeConflictSource(item?.new_source)
  }));
}

/**
 * Checks backend reachability for Settings diagnostics.
 */
export async function testConnection(overrideUrl) {
  const target = (overrideUrl || getApiBaseUrl() || '').trim().replace(/\/+$/, '');
  if (!target || !/^https?:\/\//i.test(target)) {
    return {
      ok: false,
      message: 'Enter a valid http(s):// API base URL or set VITE_API_BASE_URL in .env.'
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    let res = await fetch(`${target}/health`, { method: 'GET', signal: controller.signal });
    if (res.status === 404) {
      res = await fetch(`${target}/documents`, { method: 'GET', signal: controller.signal });
    }
    clearTimeout(timer);
    if (!res.ok) {
      const { message } = await extractErrorMessage(res);
      return { ok: false, message };
    }
    return { ok: true, message: `Connected to FastAPI backend at ${target}.` };
  } catch (err) {
    clearTimeout(timer);
    const reason = err?.name === 'AbortError' ? 'Connection timed out.' : 'Backend unreachable or blocked by CORS.';
    return { ok: false, message: `${reason} (${target})` };
  }
}

export const EchoAPI = {
  ApiError,
  getApiBaseUrl,
  getConfiguredEnvBaseUrl,
  request,
  getDocuments,
  uploadDocument,
  askQuestion,
  discoverKnowledge,
  getTimeline,
  getConflicts,
  testConnection
};

if (typeof window !== 'undefined') {
  window.EchoAPI = EchoAPI;
}
