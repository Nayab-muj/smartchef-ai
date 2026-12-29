import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { loadDb, makeId, saveDb, type StoredSession, type StoredUser } from './db.js';

export const SESSION_COOKIE = 'smartchef_sid';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;

export interface AuthenticatedRequest extends Request {
  user?: StoredUser;
  session?: StoredSession;
  sessionTokenHash?: string;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  } catch {
    return false;
  }
}

export function verifyEnvPasscode(input: string, envPasscode: string): boolean {
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(envPasscode).digest();
  return crypto.timingSafeEqual(a, b);
}

export function isAdminConfigured(): { configured: boolean; viaEnv: boolean } {
  const envPass = (process.env.ADMIN_PASSCODE || '').trim();
  if (envPass.length > 0) return { configured: true, viaEnv: true };
  const db = loadDb();
  return { configured: Boolean(db.adminCredentialHash), viaEnv: false };
}

export function checkAdminPasscode(input: string): boolean {
  const envPass = (process.env.ADMIN_PASSCODE || '').trim();
  if (envPass.length > 0) {
    return verifyEnvPasscode(input, envPass);
  }
  const db = loadDb();
  return verifyPassword(input, db.adminCredentialHash);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: string, isAdminSession = false): string {
  const db = loadDb();
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  db.sessions = db.sessions.filter((s) => new Date(s.expiresAt).getTime() > now.getTime());
  db.sessions.push({
    tokenHash,
    userId,
    isAdminSession,
    createdAt: now.toISOString(),
    expiresAt,
  });
  saveDb();
  return rawToken;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isSecure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isSecure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function extractToken(req: Request): { token: string; source: 'bearer' | 'cookie' } | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length >= 16) return { token: bearer, source: 'bearer' };
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE];
  if (cookieToken && cookieToken.length >= 16) {
    return { token: cookieToken, source: 'cookie' };
  }
  return null;
}

export function verifyCsrfForCookieMutations(req: Request, source: 'bearer' | 'cookie'): boolean {
  if (source === 'bearer') return true;
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  if (req.headers['x-requested-with'] === 'SmartChef') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  if (typeof origin === 'string' && typeof host === 'string') {
    try {
      const originHost = new URL(origin).host;
      return originHost === host;
    } catch {
      return false;
    }
  }
  return false;
}

export function resolveUserFromRequest(
  req: Request
): { user: StoredUser; session: StoredSession; tokenHash: string; source: 'bearer' | 'cookie' } | null {
  const extracted = extractToken(req);
  if (!extracted) return null;
  const db = loadDb();
  const tokenHash = hashToken(extracted.token);
  const now = Date.now();
  const session = db.sessions.find(
    (s) => s.tokenHash === tokenHash && new Date(s.expiresAt).getTime() > now
  );
  if (!session) return null;
  const user = db.users.find((u) => u.id === session.userId);
  if (!user) return null;
  return { user, session, tokenHash, source: extracted.source };
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const resolved = resolveUserFromRequest(req);
  if (!resolved) {
    res.status(401).json({ error: 'Authentication required. Please refresh or sign in.' });
    return;
  }
  if (!verifyCsrfForCookieMutations(req, resolved.source)) {
    res.status(403).json({ error: 'Cross-site request blocked.' });
    return;
  }
  req.user = resolved.user;
  req.session = resolved.session;
  req.sessionTokenHash = resolved.tokenHash;
  next();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (!req.session?.isAdminSession && req.user?.role !== 'admin') {
      res.status(403).json({ error: 'Administrator access required to modify recipes.' });
      return;
    }
    next();
  });
}

export function createGuestUser(): StoredUser {
  const db = loadDb();
  const guestId = makeId('usr');
  const guest: StoredUser = {
    id: guestId,
    name: 'Guest',
    email: `guest-${guestId.slice(-6)}@smartchef.local`,
    passwordHash: null,
    role: 'guest',
    isGuest: true,
    language: 'auto',
    createdAt: new Date().toISOString(),
  };
  db.users.push(guest);
  saveDb();
  return guest;
}

export function revokeSession(tokenHash: string | undefined): void {
  if (!tokenHash) return;
  const db = loadDb();
  db.sessions = db.sessions.filter((s) => s.tokenHash !== tokenHash);
  saveDb();
}

export function revokeOtherAdminSessions(keepTokenHash: string | undefined): void {
  const db = loadDb();
  db.sessions = db.sessions.filter(
    (s) => !s.isAdminSession || (keepTokenHash && s.tokenHash === keepTokenHash)
  );
  saveDb();
}

