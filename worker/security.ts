import type { D1Database } from '@cloudflare/workers-types';
import { sha256Hex } from './crypto.ts';
import type { AuthUserDto, AuthenticatedContext, Env, UserRole, UserStatus } from './types.ts';

export const SESSION_COOKIE_NAME = 'taskflow_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;
const SESSION_RENEW_THRESHOLD_MS = 15 * 24 * 60 * 60 * 1000;

const SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
};

export function jsonResponse(
  data: unknown,
  init: { status?: number; headers?: Record<string, string>; setCookie?: string } = {}
): Response {
  const headers = new Headers({
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    ...(init.headers ?? {}),
  });
  if (init.setCookie) {
    headers.append('Set-Cookie', init.setCookie);
  }
  return new Response(JSON.stringify(data), {
    status: init.status ?? 200,
    headers,
  });
}

export function withRefreshedCookie(response: Response, refreshedCookie?: string): Response {
  if (!refreshedCookie) return response;
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', refreshedCookie);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function readJsonBody<T>(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const contentLengthHeader = request.headers.get('Content-Length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return {
        ok: false,
        response: jsonResponse({ error: 'Payload troppo grande' }, { status: 413 }),
      };
    }
  }

  let text: string;
  try {
    text = await request.text();
  } catch {
    return {
      ok: false,
      response: jsonResponse({ error: 'Corpo della richiesta non leggibile' }, { status: 400 }),
    };
  }

  const byteLen = new TextEncoder().encode(text).byteLength;
  if (byteLen > maxBytes) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Payload troppo grande' }, { status: 413 }),
    };
  }

  if (!text.trim()) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Corpo JSON richiesto' }, { status: 400 }),
    };
  }

  try {
    const parsed = JSON.parse(text) as T;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {
        ok: false,
        response: jsonResponse({ error: 'Oggetto JSON atteso' }, { status: 400 }),
      };
    }
    return { ok: true, data: parsed };
  } catch {
    return {
      ok: false,
      response: jsonResponse({ error: 'JSON non valido' }, { status: 400 }),
    };
  }
}

export function validateCsrf(request: Request): Response | null {
  if (request.method === 'GET' || request.method === 'HEAD') {
    return null;
  }

  const reqUrl = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin) {
    try {
      if (new URL(origin).origin !== reqUrl.origin) {
        return jsonResponse({ error: 'Origine non autorizzata' }, { status: 403 });
      }
    } catch {
      return jsonResponse({ error: 'Origine non valida' }, { status: 403 });
    }
  }

  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if (fetchSite === 'cross-site') {
    return jsonResponse({ error: 'Richiesta cross-site bloccata' }, { status: 403 });
  }

  if (request.headers.get('X-TaskFlow-Request') !== '1') {
    return jsonResponse({ error: 'Header di sicurezza mancante' }, { status: 403 });
  }

  return null;
}

export function parseCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function buildSessionCookie(token: string, request: Request, maxAgeSeconds = SESSION_TTL_SECONDS): string {
  const isHttps = new URL(request.url).protocol === 'https:';
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) {
    attrs.push('Secure');
  }
  return attrs.join('; ');
}

export function clearSessionCookie(request: Request): string {
  return buildSessionCookie('', request, 0);
}

interface SessionUserRow {
  session_id: string;
  expires_at: number;
  last_seen_at: number;
  user_id: string;
  username: string;
  role: UserRole;
  status: UserStatus;
  must_change_password: number;
  created_at: number;
  last_login_at: number | null;
  last_login_ip: string | null;
}

export async function authenticateRequest(
  request: Request,
  env: Env
): Promise<AuthenticatedContext | null> {
  const rawToken = parseCookie(request.headers.get('Cookie'), SESSION_COOKIE_NAME);
  if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
    return null;
  }

  const tokenHash = await sha256Hex(rawToken);
  const now = Date.now();

  const row = await env.DB.prepare(
    `SELECT
       s.id AS session_id,
       s.expires_at AS expires_at,
       s.last_seen_at AS last_seen_at,
       u.id AS user_id,
       u.username AS username,
       u.role AS role,
       u.status AS status,
       u.must_change_password AS must_change_password,
       u.created_at AS created_at,
       u.last_login_at AS last_login_at,
       u.last_login_ip AS last_login_ip
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'active'
     LIMIT 1`
  )
    .bind(tokenHash, now)
    .first<SessionUserRow>();

  if (!row) {
    return null;
  }

  const ip = getClientIp(request);
  const needsRenew = row.expires_at - now < SESSION_RENEW_THRESHOLD_MS;
  const lastSeenStale = now - row.last_seen_at > 5 * 60 * 1000;
  const lastLoginStale = row.last_login_at === null || now - row.last_login_at > 5 * 60 * 1000;
  const ipChanged = ip !== 'local' && ip !== row.last_login_ip;
  const missingIp = row.last_login_ip === null && ip !== 'local';

  let refreshedCookie: string | undefined;
  const updateStmts: D1PreparedStatement[] = [];

  if (needsRenew) {
    const newExpiresAt = now + SESSION_TTL_MS;
    updateStmts.push(
      env.DB.prepare(`UPDATE sessions SET expires_at = ?, last_seen_at = ? WHERE id = ?`).bind(
        newExpiresAt,
        now,
        row.session_id
      )
    );
    refreshedCookie = buildSessionCookie(rawToken, request, SESSION_TTL_SECONDS);
  } else if (lastSeenStale) {
    updateStmts.push(
      env.DB.prepare(`UPDATE sessions SET last_seen_at = ? WHERE id = ?`).bind(
        now,
        row.session_id
      )
    );
  }

  let effectiveLastLoginAt = row.last_login_at;
  if (needsRenew || lastSeenStale || lastLoginStale || ipChanged || missingIp) {
    const nextIp = ip !== 'local' ? ip : (row.last_login_ip ?? 'local');
    updateStmts.push(
      env.DB.prepare(`UPDATE users SET last_login_at = ?, last_login_ip = ? WHERE id = ?`).bind(
        now,
        nextIp,
        row.user_id
      )
    );
    effectiveLastLoginAt = now;
  }

  if (updateStmts.length === 1) {
    await updateStmts[0].run();
  } else if (updateStmts.length > 1) {
    await env.DB.batch(updateStmts);
  }

  const user: AuthUserDto = {
    id: row.user_id,
    username: row.username,
    role: row.role,
    status: row.status,
    mustChangePassword: Boolean(row.must_change_password),
    createdAt: row.created_at,
    lastLoginAt: effectiveLastLoginAt,
  };

  return {
    user,
    sessionId: row.session_id,
    refreshedCookie,
  };
}

export function getClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp) return cfIp.trim();
  const trueClientIp = request.headers.get('True-Client-IP');
  if (trueClientIp) return trueClientIp.trim();
  const realIp = request.headers.get('X-Real-IP');
  if (realIp) return realIp.trim();
  const xff = request.headers.get('X-Forwarded-For');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  return 'local';
}

interface RateLimitRow {
  count: number;
  window_start: number;
  blocked_until: number;
}

export async function checkRateLimit(
  db: D1Database,
  key: string,
  now = Date.now()
): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }> {
  const row = await db
    .prepare(`SELECT count, window_start, blocked_until FROM auth_rate_limits WHERE key = ? LIMIT 1`)
    .bind(key)
    .first<RateLimitRow>();

  if (!row) return { allowed: true };

  if (row.blocked_until > now) {
    const retryAfterSeconds = Math.max(1, Math.ceil((row.blocked_until - now) / 1000));
    return { allowed: false, retryAfterSeconds };
  }

  return { allowed: true };
}

export async function recordRateLimitHit(
  db: D1Database,
  key: string,
  maxAttempts: number,
  windowMs: number,
  blockMs: number,
  now = Date.now()
): Promise<void> {
  const row = await db
    .prepare(`SELECT count, window_start, blocked_until FROM auth_rate_limits WHERE key = ? LIMIT 1`)
    .bind(key)
    .first<RateLimitRow>();

  let nextCount = 1;
  let windowStart = now;
  let blockedUntil = 0;

  if (row && now - row.window_start <= windowMs) {
    nextCount = row.count + 1;
    windowStart = row.window_start;
  }

  if (nextCount >= maxAttempts) {
    blockedUntil = now + blockMs;
  }

  await db
    .prepare(
      `INSERT INTO auth_rate_limits (key, count, window_start, blocked_until)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         count = excluded.count,
         window_start = excluded.window_start,
         blocked_until = excluded.blocked_until`
    )
    .bind(key, nextCount, windowStart, blockedUntil)
    .run();
}

export async function clearRateLimit(db: D1Database, key: string): Promise<void> {
  await db.prepare(`DELETE FROM auth_rate_limits WHERE key = ?`).bind(key).run();
}

const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,32}$/;

export function validateUsername(
  raw: unknown
): { valid: true; username: string; normalized: string } | { valid: false; error: string } {
  if (typeof raw !== 'string') {
    return { valid: false, error: 'Username obbligatorio.' };
  }
  const username = raw.trim();
  if (!USERNAME_REGEX.test(username)) {
    return {
      valid: false,
      error: 'Username non valido: usa 3-32 caratteri (lettere, numeri, ".", "_" o "-").',
    };
  }
  return {
    valid: true,
    username,
    normalized: username.toLowerCase(),
  };
}

export function validatePassword(
  raw: unknown
): { valid: true; password: string } | { valid: false; error: string } {
  if (typeof raw !== 'string') {
    return { valid: false, error: 'Password obbligatoria.' };
  }
  if (raw.length < 8 || raw.length > 128) {
    return {
      valid: false,
      error: 'La password deve contenere tra 8 e 128 caratteri.',
    };
  }
  return { valid: true, password: raw };
}
