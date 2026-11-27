import {
  generateSessionToken,
  hashPassword,
  sha256Hex,
  verifyDummyPassword,
  verifyPassword,
} from '../crypto.ts';
import {
  SESSION_TTL_SECONDS,
  authenticateRequest,
  buildSessionCookie,
  checkRateLimit,
  clearRateLimit,
  clearSessionCookie,
  getClientIp,
  jsonResponse,
  parseCookie,
  readJsonBody,
  recordRateLimitHit,
  SESSION_COOKIE_NAME,
  validatePassword,
  validateUsername,
  withRefreshedCookie,
} from '../security.ts';
import type { AuthUserDto, Env, UserRole, UserStatus } from '../types.ts';

const AUTH_BODY_MAX_BYTES = 16 * 1024;
const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;

interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  role: UserRole;
  status: UserStatus;
  must_change_password: number;
  created_at: number;
  last_login_at: number | null;
}

function toAuthUserDto(row: Omit<UserRow, 'password_hash'>): AuthUserDto {
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    status: row.status,
    mustChangePassword: Boolean(row.must_change_password),
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

async function createSessionForUser(
  env: Env,
  userId: string,
  request: Request,
  now: number
): Promise<string> {
  const token = generateSessionToken();
  const tokenHash = await sha256Hex(token);
  const sessionId = crypto.randomUUID();
  const userAgent = (request.headers.get('User-Agent') ?? '').slice(0, 256) || null;

  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, last_seen_at, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(sessionId, userId, tokenHash, now, now + SESSION_TTL_MS, now, userAgent)
    .run();

  return buildSessionCookie(token, request, SESSION_TTL_SECONDS);
}

export async function handleAuthRoute(
  request: Request,
  env: Env,
  pathname: string
): Promise<Response | null> {
  if (pathname === '/api/auth/status' && request.method === 'GET') {
    const auth = await authenticateRequest(request, env);
    const existsRow = await env.DB.prepare(`SELECT EXISTS(SELECT 1 FROM users) AS has_users`).first<{
      has_users: number;
    }>();

    const res = jsonResponse({
      authenticated: Boolean(auth),
      user: auth?.user ?? null,
      hasUsers: Boolean(existsRow?.has_users),
    });
    return withRefreshedCookie(res, auth?.refreshedCookie);
  }

  if (pathname === '/api/auth/register' && request.method === 'POST') {
    const ip = getClientIp(request);
    const rateKey = `register:ip:${ip}`;
    const rate = await checkRateLimit(env.DB, rateKey);
    if (!rate.allowed) {
      return jsonResponse(
        { error: 'Troppi tentativi di registrazione. Riprova più tardi.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
      );
    }

    const bodyRes = await readJsonBody<{ username?: unknown; password?: unknown }>(
      request,
      AUTH_BODY_MAX_BYTES
    );
    if (!bodyRes.ok) return bodyRes.response;

    const uCheck = validateUsername(bodyRes.data.username);
    if (!uCheck.valid) {
      return jsonResponse({ error: uCheck.error }, { status: 400 });
    }
    const pCheck = validatePassword(bodyRes.data.password);
    if (!pCheck.valid) {
      return jsonResponse({ error: pCheck.error }, { status: 400 });
    }

    const existing = await env.DB.prepare(
      `SELECT id FROM users WHERE username_normalized = ? LIMIT 1`
    )
      .bind(uCheck.normalized)
      .first<{ id: string }>();
    if (existing) {
      return jsonResponse({ error: 'Questo username è già registrato.' }, { status: 409 });
    }

    const passwordHash = await hashPassword(pCheck.password);
    const userId = crypto.randomUUID();
    const now = Date.now();

    try {
      await env.DB.prepare(
        `INSERT INTO users (
           id, username, username_normalized, password_hash, role, status,
           must_change_password, created_at, updated_at, approved_at, approved_by, last_login_at,
           registration_ip, last_login_ip
         )
         SELECT
           ?, ?, ?, ?,
           CASE WHEN NOT EXISTS (SELECT 1 FROM users) THEN 'admin' ELSE 'user' END,
           CASE WHEN NOT EXISTS (SELECT 1 FROM users) THEN 'active' ELSE 'pending' END,
           0, ?, ?,
           CASE WHEN NOT EXISTS (SELECT 1 FROM users) THEN ? ELSE NULL END,
           CASE WHEN NOT EXISTS (SELECT 1 FROM users) THEN 'system' ELSE NULL END,
           CASE WHEN NOT EXISTS (SELECT 1 FROM users) THEN ? ELSE NULL END,
           ?,
           CASE WHEN NOT EXISTS (SELECT 1 FROM users) THEN ? ELSE NULL END`
      )
        .bind(userId, uCheck.username, uCheck.normalized, passwordHash, now, now, now, now, ip, ip)
        .run();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('UNIQUE')) {
        return jsonResponse({ error: 'Questo username è già registrato.' }, { status: 409 });
      }
      throw err;
    }

    await recordRateLimitHit(env.DB, rateKey, 5, 60 * 60 * 1000, 60 * 60 * 1000, now);

    const created = await env.DB.prepare(
      `SELECT id, username, role, status, must_change_password, created_at, last_login_at
       FROM users WHERE id = ? LIMIT 1`
    )
      .bind(userId)
      .first<Omit<UserRow, 'password_hash'>>();

    if (!created) {
      return jsonResponse({ error: 'Errore nella creazione account.' }, { status: 500 });
    }

    if (created.status === 'active') {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO user_sync_state (user_id, current_seq) VALUES (?, 0)`
      )
        .bind(userId)
        .run();

      const setCookie = await createSessionForUser(env, userId, request, now);
      return jsonResponse(
        {
          pending: false,
          user: toAuthUserDto(created),
        },
        { status: 201, setCookie }
      );
    }

    return jsonResponse(
      {
        pending: true,
        username: created.username,
        message: 'Registrazione inviata. Attendi l’approvazione dell’amministratore per accedere.',
      },
      { status: 201 }
    );
  }

  if (pathname === '/api/auth/login' && request.method === 'POST') {
    const bodyRes = await readJsonBody<{ username?: unknown; password?: unknown }>(
      request,
      AUTH_BODY_MAX_BYTES
    );
    if (!bodyRes.ok) return bodyRes.response;

    const uCheck = validateUsername(bodyRes.data.username);
    const rawPassword = typeof bodyRes.data.password === 'string' ? bodyRes.data.password : '';
    if (!uCheck.valid || !rawPassword || rawPassword.length > 128) {
      return jsonResponse({ error: 'Credenziali non valide.' }, { status: 401 });
    }

    const ip = getClientIp(request);
    const ipKey = `login:ip:${ip}`;
    const userKey = `login:user:${uCheck.normalized}`;
    const now = Date.now();

    const ipRate = await checkRateLimit(env.DB, ipKey, now);
    if (!ipRate.allowed) {
      return jsonResponse(
        { error: 'Troppi tentativi di accesso. Riprova più tardi.' },
        { status: 429, headers: { 'Retry-After': String(ipRate.retryAfterSeconds) } }
      );
    }

    const userRate = await checkRateLimit(env.DB, userKey, now);
    if (!userRate.allowed) {
      return jsonResponse(
        { error: 'Troppi tentativi falliti per questo account. Riprova più tardi.' },
        { status: 429, headers: { 'Retry-After': String(userRate.retryAfterSeconds) } }
      );
    }

    const row = await env.DB.prepare(
      `SELECT id, username, password_hash, role, status, must_change_password, created_at, last_login_at
       FROM users WHERE username_normalized = ? LIMIT 1`
    )
      .bind(uCheck.normalized)
      .first<UserRow>();

    if (!row) {
      await verifyDummyPassword(rawPassword);
      await Promise.all([
        recordRateLimitHit(env.DB, ipKey, 10, 15 * 60 * 1000, 15 * 60 * 1000, now),
        recordRateLimitHit(env.DB, userKey, 5, 15 * 60 * 1000, 15 * 60 * 1000, now),
      ]);
      return jsonResponse({ error: 'Credenziali non valide.' }, { status: 401 });
    }

    const passwordOk = await verifyPassword(rawPassword, row.password_hash);
    if (!passwordOk) {
      await Promise.all([
        recordRateLimitHit(env.DB, ipKey, 10, 15 * 60 * 1000, 15 * 60 * 1000, now),
        recordRateLimitHit(env.DB, userKey, 5, 15 * 60 * 1000, 15 * 60 * 1000, now),
      ]);
      return jsonResponse({ error: 'Credenziali non valide.' }, { status: 401 });
    }

    if (row.status === 'pending') {
      return jsonResponse(
        {
          code: 'ACCOUNT_PENDING',
          error: 'Account in attesa di approvazione da parte dell’amministratore.',
        },
        { status: 403 }
      );
    }

    if (row.status === 'suspended') {
      return jsonResponse(
        {
          code: 'ACCOUNT_SUSPENDED',
          error: 'Questo account è stato sospeso dall’amministratore.',
        },
        { status: 403 }
      );
    }

    await clearRateLimit(env.DB, userKey);
    await env.DB.batch([
      env.DB.prepare(`UPDATE users SET last_login_at = ?, last_login_ip = ?, updated_at = ? WHERE id = ?`).bind(
        now,
        ip,
        now,
        row.id
      ),
      env.DB.prepare(
        `INSERT OR IGNORE INTO user_sync_state (user_id, current_seq) VALUES (?, 0)`
      ).bind(row.id),
    ]);

    const setCookie = await createSessionForUser(env, row.id, request, now);
    return jsonResponse(
      {
        user: toAuthUserDto({
          ...row,
          last_login_at: now,
        }),
      },
      { status: 200, setCookie }
    );
  }

  if (pathname === '/api/auth/logout' && request.method === 'POST') {
    const rawToken = parseCookie(request.headers.get('Cookie'), SESSION_COOKIE_NAME);
    if (rawToken) {
      const tokenHash = await sha256Hex(rawToken);
      await env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(tokenHash).run();
    }
    return jsonResponse({ ok: true }, { setCookie: clearSessionCookie(request) });
  }

  if (pathname === '/api/auth/logout-all' && request.method === 'POST') {
    const auth = await authenticateRequest(request, env);
    if (!auth) {
      return jsonResponse({ error: 'Autenticazione richiesta.' }, { status: 401 });
    }
    await env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(auth.user.id).run();
    return jsonResponse({ ok: true }, { setCookie: clearSessionCookie(request) });
  }

  if (pathname === '/api/auth/change-password' && request.method === 'POST') {
    const auth = await authenticateRequest(request, env);
    if (!auth) {
      return jsonResponse({ error: 'Autenticazione richiesta.' }, { status: 401 });
    }

    const bodyRes = await readJsonBody<{ currentPassword?: unknown; newPassword?: unknown }>(
      request,
      AUTH_BODY_MAX_BYTES
    );
    if (!bodyRes.ok) return bodyRes.response;

    const currentPassword =
      typeof bodyRes.data.currentPassword === 'string' ? bodyRes.data.currentPassword : '';
    const pCheck = validatePassword(bodyRes.data.newPassword);
    if (!currentPassword || currentPassword.length > 128) {
      return jsonResponse({ error: 'Inserisci la password attuale.' }, { status: 400 });
    }
    if (!pCheck.valid) {
      return jsonResponse({ error: pCheck.error }, { status: 400 });
    }

    const row = await env.DB.prepare(`SELECT password_hash FROM users WHERE id = ? LIMIT 1`)
      .bind(auth.user.id)
      .first<{ password_hash: string }>();

    if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
      return jsonResponse({ error: 'La password attuale non è corretta.' }, { status: 401 });
    }

    const nextHash = await hashPassword(pCheck.password);
    const now = Date.now();
    const newToken = generateSessionToken();
    const newTokenHash = await sha256Hex(newToken);

    await env.DB.batch([
      env.DB.prepare(
        `UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?`
      ).bind(nextHash, now, auth.user.id),
      env.DB.prepare(`DELETE FROM sessions WHERE user_id = ? AND id != ?`).bind(
        auth.user.id,
        auth.sessionId
      ),
      env.DB.prepare(
        `UPDATE sessions SET token_hash = ?, expires_at = ?, last_seen_at = ? WHERE id = ?`
      ).bind(newTokenHash, now + SESSION_TTL_MS, now, auth.sessionId),
    ]);

    return jsonResponse(
      {
        ok: true,
        user: {
          ...auth.user,
          mustChangePassword: false,
        },
      },
      { setCookie: buildSessionCookie(newToken, request, SESSION_TTL_SECONDS) }
    );
  }

  return null;
}
