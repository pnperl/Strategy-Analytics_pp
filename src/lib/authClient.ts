// In-memory session token client (never persisted to localStorage/sessionStorage).

interface SessionState {
  token: string;
  userId: string;
  expiresAt: number;
}

let cachedSession: SessionState | null = null;
let inflightSession: Promise<SessionState | null> | null = null;

export async function ensureSessionToken(): Promise<SessionState | null> {
  if (cachedSession && cachedSession.expiresAt - 60_000 > Date.now()) {
    return cachedSession;
  }
  if (inflightSession) return inflightSession;

  inflightSession = (async () => {
    try {
      const res = await fetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data?.ok && typeof data.token === 'string' && typeof data.expiresAt === 'number') {
        cachedSession = {
          token: data.token,
          userId: String(data.userId || ''),
          expiresAt: data.expiresAt,
        };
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

export async function getAuthHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const session = await ensureSessionToken();
  const headers: Record<string, string> = { ...(extra || {}) };
  if (session?.token) {
    headers.Authorization = `Bearer ${session.token}`;
  }
  return headers;
}

export function clearSessionToken(): void {
  cachedSession = null;
}
