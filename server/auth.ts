import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export interface AuthContext {
  userId: string;
  isAdmin: boolean;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return (process.env.SESSION_SECRET || '').trim() || EPHEMERAL_SESSION_SECRET;
}

function getConfiguredAdminToken(): string {
  return (process.env.ADMIN_TOKEN || '').trim();
}

function getConfiguredAccessToken(): string {
  return (process.env.APP_ACCESS_TOKEN || '').trim();
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Compare against itself to keep branch timing roughly uniform
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractBearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  return '';
}

export function extractAdminToken(req: Request): string {
  const headerToken = req.headers['x-admin-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  return extractBearerToken(req);
}

export function isValidAdminToken(token: string): boolean {
  const expected = getConfiguredAdminToken();
  if (!expected || !token) return false;
  return timingSafeStringEqual(token, expected);
}

export function signSessionToken(userId: string, ttlMs: number = SESSION_TTL_MS): { token: string; expiresAt: number } {
  const safeUserId = String(userId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || crypto.randomUUID();
  const expiresAt = Date.now() + ttlMs;
  const payloadObj = { sub: safeUserId, exp: expiresAt, v: 1 };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');
  return {
    token: `${payloadB64}.${sig}`,
    expiresAt,
  };
}

export function verifySessionToken(token: string): { userId: string; expiresAt: number } | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;
  try {
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(payloadB64)
      .digest('base64url');
    if (!timingSafeStringEqual(sigB64, expectedSig)) return null;
    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!decoded || typeof decoded.sub !== 'string' || typeof decoded.exp !== 'number') return null;
    if (decoded.exp <= Date.now()) return null;
    const safeUserId = decoded.sub.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    if (!safeUserId) return null;
    return { userId: safeUserId, expiresAt: decoded.exp };
  } catch {
    return null;
  }
}

export function requireAdminToken(req: Request, res: Response, next: NextFunction): void {
  const configured = getConfiguredAdminToken();
  if (!configured) {
    res.status(401).json({
      ok: false,
      error: 'Admin authentication is not configured on the server. Set ADMIN_TOKEN in environment secrets.',
    });
    return;
  }
  const provided = extractAdminToken(req);
  if (!provided || !isValidAdminToken(provided)) {
    res.status(401).json({
      ok: false,
      error: 'Unauthorized: valid ADMIN_TOKEN required.',
    });
    return;
  }
  req.auth = { userId: 'admin', isAdmin: true };
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const bearer = extractBearerToken(req);
  const adminHeader = typeof req.headers['x-admin-token'] === 'string' ? req.headers['x-admin-token'].trim() : '';

  if (adminHeader && isValidAdminToken(adminHeader)) {
    req.auth = { userId: 'admin', isAdmin: true };
    next();
    return;
  }

  if (bearer) {
    if (isValidAdminToken(bearer)) {
      req.auth = { userId: 'admin', isAdmin: true };
      next();
      return;
    }
    const verified = verifySessionToken(bearer);
    if (verified) {
      req.auth = { userId: verified.userId, isAdmin: false };
      next();
      return;
    }
  }

  res.status(401).json({
    ok: false,
    error: 'Unauthorized: valid session or admin token required.',
  });
}

const DEVICE_ID_RE = /^[a-zA-Z0-9_-]{12,64}$/;

export function deriveUserIdFromDeviceId(deviceId: unknown): string | null {
  if (typeof deviceId !== 'string') return null;
  const trimmed = deviceId.trim();
  if (!DEVICE_ID_RE.test(trimmed)) return null;
  const digest = crypto.createHash('sha256').update(`td-device:${trimmed}`).digest('hex').slice(0, 20);
  return `d_${digest}`;
}

export function handleAuthStatus(_req: Request, res: Response): void {
  res.json({
    ok: true,
    requiresAccessToken: Boolean(getConfiguredAccessToken()),
  });
}

export function handleIssueSession(req: Request, res: Response): void {
  const requiredAccess = getConfiguredAccessToken();
  const bodyPasscode = typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim() : '';
  const bodyAdminToken = typeof req.body?.adminToken === 'string' ? req.body.adminToken.trim() : '';

  if (bodyAdminToken && isValidAdminToken(bodyAdminToken)) {
    const { token, expiresAt } = signSessionToken('admin');
    res.json({ ok: true, token, userId: 'admin', isAdmin: true, expiresAt, requiresAccessToken: Boolean(requiredAccess) });
    return;
  }

  if (requiredAccess) {
    if (!bodyPasscode || !timingSafeStringEqual(bodyPasscode, requiredAccess)) {
      res.status(401).json({
        ok: false,
        error: bodyPasscode ? 'Invalid access passcode.' : 'Access passcode required.',
        requiresAccessToken: true,
      });
      return;
    }
  }

  const derivedUserId = deriveUserIdFromDeviceId(req.body?.deviceId);
  const userId = derivedUserId || `u_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const { token, expiresAt } = signSessionToken(userId);
  res.json({
    ok: true,
    token,
    userId,
    isAdmin: false,
    expiresAt,
    requiresAccessToken: Boolean(requiredAccess),
  });
}

interface RateLimitOptions {
  windowMs: number;
  max: number;
  name: string;
}

export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, number[]>();
  const { windowMs, max, name } = options;

  // Periodic cleanup to avoid unbounded memory growth
  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of buckets.entries()) {
      const fresh = timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) buckets.delete(key);
      else buckets.set(key, fresh);
    }
  }, Math.max(windowMs, 60_000));
  if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = (req.ip || req.socket?.remoteAddress || 'unknown').toString();
    const now = Date.now();
    const cutoff = now - windowMs;
    const history = (buckets.get(ip) || []).filter((t) => t > cutoff);

    if (history.length >= max) {
      const oldest = history[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        ok: false,
        error: `Rate limit exceeded for ${name}. Retry in ${retryAfterSec}s.`,
      });
      return;
    }

    history.push(now);
    buckets.set(ip, history);
    next();
  };
}
