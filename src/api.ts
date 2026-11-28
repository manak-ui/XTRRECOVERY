import type { BanInfo } from './types';

let inMemoryToken: string | null = null;
let onBannedCallback: ((info: BanInfo) => void) | null = null;

const DEVICE_ID_STORAGE_KEY = 'kwg_device_id';

export function getClientDeviceId(): string {
  try {
    let existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.length >= 8) {
      return existing;
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return 'browser-device';
  }
}

export function getClientDeviceFingerprint(): string {
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    const scr = typeof screen !== 'undefined' ? screen : null;
    const tz =
      typeof Intl !== 'undefined'
        ? Intl.DateTimeFormat().resolvedOptions().timeZone || ''
        : '';
    const raw = [
      nav?.platform || '',
      nav?.language || '',
      nav?.hardwareConcurrency || 0,
      nav?.maxTouchPoints || 0,
      scr ? `${scr.width}x${scr.height}x${scr.colorDepth}` : '',
      tz,
    ].join('|');
    let hash = 2166136261;
    for (let i = 0; i < raw.length; i += 1) {
      hash ^= raw.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `fp-${Math.abs(hash).toString(36)}`;
  } catch {
    return '';
  }
}

export function normalizeTelegramSupportUrl(raw: string | null | undefined): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (/^https?:\/\//i.test(val)) return val;
  const cleanHandle = val.replace(/^@+/, '').replace(/^t\.me\//i, '').trim();
  if (!cleanHandle) return '';
  return `https://t.me/${cleanHandle}`;
}

export function getTelegramDisplayHandle(raw: string | null | undefined): string {
  const val = String(raw || '').trim();
  if (!val) return '@animetraderss';
  if (val.startsWith('@')) return val;
  try {
    const parsed = new URL(val);
    if (parsed.hostname.toLowerCase().includes('t.me')) {
      const slug = parsed.pathname.replace(/^\/+/, '').split('/')[0];
      if (slug) return `@${slug}`;
    }
  } catch {
    // ignore
  }
  return val;
}

export function setAuthToken(token: string | null) {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setOnBannedHandler(handler: ((info: BanInfo) => void) | null) {
  onBannedCallback = handler;
}

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;

  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export function resolveAssetUrl(rawUrl: string | null | undefined): string {
  const val = String(rawUrl || '').trim();
  if (!val) return '';
  if (
    val.startsWith('http://') ||
    val.startsWith('https://') ||
    val.startsWith('data:') ||
    val.startsWith('blob:') ||
    val.startsWith('./')
  ) {
    return val;
  }
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL || '/';
  const cleanBase = base.endsWith('/') ? base : `${base}/`;
  const normalized = val.replace(/^\/+/, '');
  if (normalized.startsWith('src/assets/') || normalized.startsWith('assets/')) {
    return `${cleanBase}${normalized}`;
  }
  return val;
}

const CUSTOM_API_ORIGIN_KEY = 'kwg_verified_api_origin';

function normalizeValidApiOrigin(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol === 'https:' || (isLocal && parsed.protocol === 'http:')) {
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    }
  } catch {
    // ignore invalid URL
  }
  return '';
}

export function getEnvApiBaseUrl(): string {
  const raw = String(
    (import.meta as { env?: { VITE_API_BASE_URL?: string } }).env?.VITE_API_BASE_URL || ''
  );
  return normalizeValidApiOrigin(raw);
}

export function getSavedCustomApiBaseUrl(): string {
  try {
    return normalizeValidApiOrigin(localStorage.getItem(CUSTOM_API_ORIGIN_KEY) || '');
  } catch {
    return '';
  }
}

export function getConfiguredApiBaseUrl(): string {
  return getEnvApiBaseUrl() || getSavedCustomApiBaseUrl();
}

export function clearSavedCustomApiBaseUrl(): void {
  try {
    localStorage.removeItem(CUSTOM_API_ORIGIN_KEY);
  } catch {
    // ignore
  }
  updateConnectionState({
    status: isStaticGithubPagesOrigin() && !getEnvApiBaseUrl() ? 'static-no-backend' : 'checking',
    message:
      isStaticGithubPagesOrigin() && !getEnvApiBaseUrl()
        ? 'GitHub Pages only serves static frontend files and has no backend API at this origin. Connect your deployed server.ts URL below or set VITE_API_BASE_URL.'
        : null,
    apiOrigin: getConfiguredApiBaseUrl() || (typeof window !== 'undefined' ? window.location.origin : ''),
  });
}

export async function verifyAndSaveBackendUrl(
  rawUrl: string
): Promise<{ ok: boolean; apiOrigin?: string; geminiConfigured?: boolean; error?: string }> {
  const normalized = normalizeValidApiOrigin(rawUrl);
  if (!normalized) {
    return {
      ok: false,
      error: 'Enter a valid https:// backend URL (for example, https://kwg-arena-backend.onrender.com).',
    };
  }
  if (/^https:\/\/ais-(dev|pre)-/i.test(normalized)) {
    return {
      ok: false,
      error:
        'AI Studio preview URLs sit behind a Google login redirect. Deploy server.ts on Render, Railway, or public Cloud Run and enter that public URL.',
    };
  }
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 9000);
    const res = await fetch(`${normalized}/api/health`, {
      method: 'GET',
      credentials: 'include',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      return {
        ok: false,
        error: 'That URL returned HTML instead of KWG Arena JSON health data.',
      };
    }
    if (!res.ok || !parsed.ok || parsed.service !== 'kwg-arena-api') {
      return {
        ok: false,
        error: String(parsed.error || 'URL did not respond as a healthy KWG Arena backend.'),
      };
    }
    try {
      localStorage.setItem(CUSTOM_API_ORIGIN_KEY, normalized);
    } catch {
      // ignore storage errors
    }
    const now = Date.now();
    updateConnectionState({
      status: 'connected',
      message: null,
      apiOrigin: normalized,
      lastCheckedAt: now,
      lastConnectedAt: now,
    });
    return {
      ok: true,
      apiOrigin: normalized,
      geminiConfigured: Boolean(parsed.geminiConfigured),
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'Backend health check timed out. If using a free tier host, wait 20 seconds for wake-up and try again.'
          : 'Could not connect to that backend URL (check HTTPS, server status, and CORS).',
    };
  }
}

export function isStaticGithubPagesOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.location.protocol === 'file:' ||
    /\.github\.io$/i.test(window.location.hostname || '')
  );
}

export function resolveApiUrl(url: string): string {
  if (!url.startsWith('/api/')) return url;
  const apiBase = getConfiguredApiBaseUrl();
  return apiBase ? `${apiBase}${url}` : url;
}

export type ConnectionHealthStatus =
  | 'checking'
  | 'connected'
  | 'offline'
  | 'unreachable'
  | 'static-no-backend';

export interface BackendConnectionState {
  status: ConnectionHealthStatus;
  message: string | null;
  apiOrigin: string;
  lastCheckedAt: number | null;
  lastConnectedAt: number | null;
}

const connectionListeners = new Set<(state: BackendConnectionState) => void>();

let connectionState: BackendConnectionState = {
  status: 'checking',
  message: null,
  apiOrigin: getConfiguredApiBaseUrl() || (typeof window !== 'undefined' ? window.location.origin : ''),
  lastCheckedAt: null,
  lastConnectedAt: null,
};

function updateConnectionState(patch: Partial<BackendConnectionState>): void {
  const next: BackendConnectionState = {
    ...connectionState,
    ...patch,
    apiOrigin:
      patch.apiOrigin ??
      (getConfiguredApiBaseUrl() || (typeof window !== 'undefined' ? window.location.origin : '')),
  };
  if (
    next.status === connectionState.status &&
    next.message === connectionState.message &&
    next.apiOrigin === connectionState.apiOrigin &&
    next.lastCheckedAt === connectionState.lastCheckedAt
  ) {
    return;
  }
  connectionState = next;
  for (const listener of connectionListeners) {
    try {
      listener(connectionState);
    } catch {
      // ignore subscriber error
    }
  }
}

export function getConnectionState(): BackendConnectionState {
  return connectionState;
}

export function subscribeConnectionStatus(
  listener: (state: BackendConnectionState) => void
): () => void {
  connectionListeners.add(listener);
  listener(connectionState);
  return () => {
    connectionListeners.delete(listener);
  };
}

function classifyHtmlFailure(
  status: number,
  bodyText: string
): {
  code: string;
  message: string;
  connectionStatus?: ConnectionHealthStatus;
  retryable: boolean;
} {
  if (status === 413) {
    return {
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Uploaded payload is too large. Please use a smaller file or image.',
      retryable: false,
    };
  }

  const lower = bodyText.toLowerCase();
  const isUpstreamAuthProxy =
    lower.includes('__cookie_check') ||
    lower.includes('accounts.google.com') ||
    lower.includes('aistudio_auth_flow');

  if (isUpstreamAuthProxy) {
    return {
      code: 'BACKEND_PROXY_AUTH_REQUIRED',
      message:
        'The configured backend URL is protected by an AI Studio login proxy and cannot accept cross-origin API calls. Deploy server.ts on a public Node host (Render, Railway, or public Cloud Run) and set VITE_API_BASE_URL.',
      connectionStatus: 'unreachable',
      retryable: false,
    };
  }

  const hasApiBase = Boolean(getConfiguredApiBaseUrl());
  if ((status === 404 || status === 405) && !hasApiBase && isStaticGithubPagesOrigin()) {
    return {
      code: 'STATIC_HOST_NO_BACKEND',
      message:
        'GitHub Pages only serves static frontend files and has no backend API at this origin. Deploy server.ts with GEMINI_API_KEY and configure VITE_API_BASE_URL in GitHub Repository Variables.',
      connectionStatus: 'static-no-backend',
      retryable: false,
    };
  }

  if (status === 502 || status === 503 || status === 504) {
    return {
      code: 'BACKEND_UNAVAILABLE',
      message: `Backend server is temporarily unavailable (HTTP ${status}). Please wait a moment and try again.`,
      connectionStatus: 'unreachable',
      retryable: true,
    };
  }

  if (status === 404 || status === 405) {
    return {
      code: 'API_NOT_FOUND',
      message:
        'API endpoint was not found on the configured backend server (HTTP ' +
        status +
        '). Verify VITE_API_BASE_URL points to the live Express server.',
      connectionStatus: 'unreachable',
      retryable: false,
    };
  }

  return {
    code: 'INVALID_API_RESPONSE',
    message:
      'Received an unexpected HTML response from the server instead of JSON. Check that the backend API is running and VITE_API_BASE_URL is configured correctly.',
    connectionStatus: 'unreachable',
    retryable: status === 200,
  };
}

function createAbortSignalWithTimeout(
  timeoutMs: number,
  externalSignal?: AbortSignal | null
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timerId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      window.clearTimeout(timerId);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  headers.set('X-Device-Id', getClientDeviceId());
  const fp = getClientDeviceFingerprint();
  if (fp) {
    headers.set('X-Device-Fingerprint', fp);
  }

  const method = String(options.method || 'GET').toUpperCase();
  const isAiPredict = url.startsWith('/api/wingo/ai-predict');
  const isHealthCheck = url === '/api/health';
  const isIdempotentEndpoint =
    method === 'GET' ||
    method === 'HEAD' ||
    (url.startsWith('/api/wingo/') && !isAiPredict) ||
    url.startsWith('/api/deposits/qr');

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const offlineMsg = 'You appear to be offline. Reconnect to the internet and try again.';
    updateConnectionState({
      status: 'offline',
      message: offlineMsg,
      lastCheckedAt: Date.now(),
    });
    throw new ApiError(offlineMsg, 503, { code: 'OFFLINE', offline: true });
  }

  const maxAttempts = isHealthCheck ? 2 : isIdempotentEndpoint ? 3 : 1;
  const timeoutMs = isHealthCheck ? 8000 : isAiPredict ? 34000 : 16000;
  const resolvedUrl = resolveApiUrl(url);

  let res!: Response;
  let text = '';
  let data: Record<string, unknown> = {};
  let jsonParseFailed = false;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const { signal, cleanup, didTimeout } = createAbortSignalWithTimeout(timeoutMs, options.signal);
    try {
      res = await fetch(resolvedUrl, {
        ...options,
        credentials: 'include',
        headers,
        signal,
      });
    } catch (fetchErr) {
      cleanup();
      if (options.signal?.aborted) {
        throw fetchErr;
      }
      const isTimeout = didTimeout();
      if (attempt + 1 < maxAttempts) {
        const backoffMs = 400 * Math.pow(2, attempt) + Math.floor(Math.random() * 200);
        await new Promise((resolve) => window.setTimeout(resolve, backoffMs));
        continue;
      }
      const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
      const errMsg = isOfflineNow
        ? 'You appear to be offline. Reconnect to the internet and try again.'
        : isTimeout
        ? 'Backend server timed out before responding. Please try again.'
        : isStaticGithubPagesOrigin() && !getConfiguredApiBaseUrl()
        ? 'Cannot reach the backend API from GitHub Pages because VITE_API_BASE_URL is not configured.'
        : 'Unable to reach the backend server. Please verify your connection and server status.';
      updateConnectionState({
        status: isOfflineNow ? 'offline' : 'unreachable',
        message: errMsg,
        lastCheckedAt: Date.now(),
      });
      throw new ApiError(errMsg, 503, {
        code: isOfflineNow ? 'OFFLINE' : isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
      });
    }
    cleanup();

    text = await res.text();
    data = {};
    jsonParseFailed = false;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      jsonParseFailed = true;
    }

    const htmlDiag = jsonParseFailed ? classifyHtmlFailure(res.status, text) : null;
    const isRetryableHttpStatus =
      res.status === 408 || res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
    const shouldRetry =
      attempt + 1 < maxAttempts &&
      ((jsonParseFailed && Boolean(htmlDiag?.retryable)) || (!jsonParseFailed && isRetryableHttpStatus));

    if (shouldRetry) {
      const backoffMs = 450 * Math.pow(2, attempt) + Math.floor(Math.random() * 200);
      await new Promise((resolve) => window.setTimeout(resolve, backoffMs));
      continue;
    }
    break;
  }

  if (!res.ok || jsonParseFailed) {
    if (res.status === 403 && data.banned && onBannedCallback) {
      onBannedCallback({
        banReason: String(data.banReason || 'Account Suspended'),
        banNotice: String(data.banNotice || 'Your account has been suspended by an administrator.'),
        bannedAt: (data.bannedAt as string) || null,
        banExpiresAt: (data.banExpiresAt as string) || null,
      });
    }

    if (jsonParseFailed) {
      const htmlDiag = classifyHtmlFailure(res.status, text);
      data = {
        ...data,
        code: htmlDiag.code,
        isStaticHtml: htmlDiag.code === 'STATIC_HOST_NO_BACKEND' || htmlDiag.code === 'BACKEND_PROXY_AUTH_REQUIRED' || htmlDiag.code === 'INVALID_API_RESPONSE',
        isTransientHtml: htmlDiag.code === 'BACKEND_UNAVAILABLE',
        error: htmlDiag.message,
      };
      if (htmlDiag.connectionStatus) {
        updateConnectionState({
          status: htmlDiag.connectionStatus,
          message: htmlDiag.message,
          lastCheckedAt: Date.now(),
        });
      }
      throw new ApiError(htmlDiag.message, res.status || 502, data);
    }

    if (res.status >= 502 && res.status <= 504) {
      updateConnectionState({
        status: 'unreachable',
        message: String(data.error || `Backend server returned HTTP ${res.status}.`),
        lastCheckedAt: Date.now(),
      });
    } else {
      const now = Date.now();
      updateConnectionState({
        status: 'connected',
        message: null,
        lastCheckedAt: now,
        lastConnectedAt: now,
      });
    }

    const errorMessage = String(data.error || `Request failed (${res.status})`);
    throw new ApiError(errorMessage, res.status || 500, data);
  }

  const now = Date.now();
  updateConnectionState({
    status: 'connected',
    message: null,
    lastCheckedAt: now,
    lastConnectedAt: now,
  });

  return data as T;
}

export async function checkBackendHealth(): Promise<{
  ok: boolean;
  geminiConfigured?: boolean;
  error?: string;
}> {
  try {
    const res = await apiRequest<{
      ok: boolean;
      status?: string;
      db?: string;
      geminiConfigured?: boolean;
    }>('/api/health');
    return {
      ok: Boolean(res?.ok),
      geminiConfigured: res?.geminiConfigured,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach backend server.',
    };
  }
}

export function formatCurrency(amount: number): string {
  const num = Number(amount || 0);
  return `₹${num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
