// In-memory session token client (session tokens & passcodes stay strictly in memory).
// Only a non-secret random device ID is stored in localStorage so reloads keep the same paper account/brackets.

const DEVICE_ID_STORAGE_KEY = 'td_device_id';
const DEVICE_ID_RE = /^[a-zA-Z0-9_-]{12,64}$/;

interface SessionState {
  token: string;
  userId: string;
  expiresAt: number;
}

export interface AuthClientStatus {
  requiresAccessToken: boolean;
  authenticated: boolean;
  error: string | null;
}

let cachedSession: SessionState | null = null;
let inflightSession: Promise<SessionState | null> | null = null;
let inMemoryAccessToken = '';
let inMemoryDeviceId = '';

let authStatus: AuthClientStatus = {
  requiresAccessToken: false,
  authenticated: false,
  error: null,
};

type AuthListener = (next: AuthClientStatus) => void;
const authListeners = new Set<AuthListener>();

function emitAuthStatus(): void {
  for (const fn of authListeners) fn(authStatus);
}

export function subscribeAuthStatus(listener: AuthListener): () => void {
  authListeners.add(listener);
  return () => { authListeners.delete(listener); };
}

export function getAuthStatus(): AuthClientStatus {
  return authStatus;
}

function generateRandomDeviceId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `dev_${crypto.randomUUID().replace(/-/g, '')}`;
    }
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return `dev_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    }
  } catch {
    // fallback below
  }
  return `dev_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
}

export function getOrCreateDeviceId(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (existing && DEVICE_ID_RE.test(existing)) {
        inMemoryDeviceId = existing;
        return existing;
      }
      const created = generateRandomDeviceId();
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
      inMemoryDeviceId = created;
      return created;
    }
  } catch {
    // fall back to in-memory ID if localStorage is blocked
  }
  if (!inMemoryDeviceId || !DEVICE_ID_RE.test(inMemoryDeviceId)) {
    inMemoryDeviceId = generateRandomDeviceId();
  }
  return inMemoryDeviceId;
}

export async function probeAuthStatus(): Promise<AuthClientStatus> {
  try {
    const res = await fetch('/api/auth/status', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      const requires = Boolean(data?.requiresAccessToken);
      authStatus = {
        requiresAccessToken: requires,
        authenticated: Boolean(cachedSession && cachedSession.expiresAt - 60_000 > Date.now()),
        error: authStatus.error,
      };
      emitAuthStatus();
    }
  } catch {
    // keep current state
  }
  return authStatus;
}

export async function ensureSessionToken(forceRefresh = false): Promise<SessionState | null> {
  if (!forceRefresh && cachedSession && cachedSession.expiresAt - 60_000 > Date.now()) {
    return cachedSession;
  }
  if (inflightSession) return inflightSession;

  inflightSession = (async () => {
    try {
      const deviceId = getOrCreateDeviceId();
      const bodyPayload: Record<string, string> = { deviceId };
      if (inMemoryAccessToken) {
        bodyPayload.accessToken = inMemoryAccessToken;
      }
      const res = await fetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401 || data?.requiresAccessToken) {
          authStatus = {
            requiresAccessToken: true,
            authenticated: false,
            error: inMemoryAccessToken ? (data?.error || 'Invalid access passcode.') : null,
          };
          emitAuthStatus();
        }
        return null;
      }
      if (data?.ok && typeof data.token === 'string' && typeof data.expiresAt === 'number') {
        cachedSession = {
          token: data.token,
          userId: String(data.userId || ''),
          expiresAt: data.expiresAt,
        };
        authStatus = {
          requiresAccessToken: Boolean(data.requiresAccessToken),
          authenticated: true,
          error: null,
        };
        emitAuthStatus();
        return cachedSession;
      }
      return null;
    } catch {
      return null;
    } finally {
      inflightSession = null;
    }
  })();

  return inflightSession;
}

export async function submitAccessPasscode(passcode: string): Promise<{ ok: boolean; error?: string }> {
  const clean = String(passcode || '').trim();
  if (!clean) {
    return { ok: false, error: 'Please enter the access passcode.' };
  }
  inMemoryAccessToken = clean;
  clearSessionToken();
  const session = await ensureSessionToken(true);
  if (session) {
    return { ok: true };
  }
  return { ok: false, error: authStatus.error || 'Invalid access passcode.' };
}

export async function getAuthHeaders(
  extra?: Record<string, string>,
  forceRefresh = false
): Promise<Record<string, string>> {
  const session = await ensureSessionToken(forceRefresh);
  const headers: Record<string, string> = { ...(extra || {}) };
  if (session?.token) {
    headers.Authorization = `Bearer ${session.token}`;
  }
  return headers;
}

/**
 * Authenticated fetch wrapper: attaches Bearer token and, on any HTTP 401,
 * clears the cached session token, mints a fresh session (same device ID), and retries once.
 */
export async function authFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const baseHeaders: Record<string, string> = {};
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => {
      baseHeaders[key] = value;
    });
  }

  const headers1 = await getAuthHeaders(baseHeaders, false);
  const res1 = await fetch(input, { ...init, headers: headers1 });
  if (res1.status !== 401) {
    return res1;
  }

  clearSessionToken();
  const headers2 = await getAuthHeaders(baseHeaders, true);
  if (!headers2.Authorization) {
    return res1;
  }
  return fetch(input, { ...init, headers: headers2 });
}

export function clearSessionToken(): void {
  cachedSession = null;
}
