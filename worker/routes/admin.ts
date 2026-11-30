import { hashPassword } from '../crypto.ts';
import {
  authenticateRequest,
  jsonResponse,
  readJsonBody,
  validatePassword,
  withRefreshedCookie,
} from '../security.ts';
import type { AdminUserDto, Env, UserRole, UserStatus } from '../types.ts';

const ADMIN_BODY_MAX_BYTES = 16 * 1024;

interface AdminUserRow {
  id: string;
  username: string;
  role: UserRole;
  status: UserStatus;
  must_change_password: number;
  created_at: number;
  updated_at: number;
  approved_at: number | null;
  approved_by: string | null;
  last_login_at: number | null;
  registration_ip: string | null;
  last_login_ip: string | null;
}

function toAdminUserDto(r: AdminUserRow): AdminUserDto {
  return {
    id: r.id,
    username: r.username,
    role: r.role,
    status: r.status,
    mustChangePassword: Boolean(r.must_change_password),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    approvedAt: r.approved_at,
    approvedBy: r.approved_by,
    lastLoginAt: r.last_login_at,
    registrationIp: r.registration_ip ?? null,
    lastLoginIp: r.last_login_ip ?? null,
  };
}

async function countOtherActiveAdmins(env: Env, excludeUserId: string): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND status = 'active' AND id != ?`
  )
    .bind(excludeUserId)
    .first<{ cnt: number }>();
  return row?.cnt ?? 0;
}

export async function handleAdminRoute(
  request: Request,
  env: Env,
  pathname: string
): Promise<Response | null> {
  if (!pathname.startsWith('/api/admin')) {
    return null;
  }

  const auth = await authenticateRequest(request, env);
  if (!auth) {
    return jsonResponse({ error: 'Autenticazione richiesta.' }, { status: 401 });
  }

  if (auth.user.role !== 'admin') {
    return withRefreshedCookie(
      jsonResponse({ error: 'Accesso riservato agli amministratori.' }, { status: 403 }),
      auth.refreshedCookie
    );
  }

  if (pathname === '/api/admin/users' && request.method === 'GET') {
    const res = await env.DB.prepare(
      `SELECT
         u.id, u.username, u.role, u.status, u.must_change_password,
         u.created_at, u.updated_at, u.approved_at, u.approved_by,
         NULLIF(
           MAX(
             COALESCE(u.last_login_at, 0),
             COALESCE((SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id), 0)
           ),
           0
         ) AS last_login_at,
         u.registration_ip, u.last_login_ip
       FROM users u
       ORDER BY
         CASE u.status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END,
         u.created_at DESC`
    ).all<AdminUserRow>();

    const users = (res.results ?? []).map(toAdminUserDto);
    const pendingCount = users.filter((u) => u.status === 'pending').length;

    return withRefreshedCookie(
      jsonResponse({ users, pendingCount }),
      auth.refreshedCookie
    );
  }

  const approveMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/approve$/);
  if (approveMatch && request.method === 'POST') {
    const targetId = decodeURIComponent(approveMatch[1]);
    const now = Date.now();
    const target = await env.DB.prepare(`SELECT id, status FROM users WHERE id = ? LIMIT 1`)
      .bind(targetId)
      .first<{ id: string; status: UserStatus }>();

    if (!target) {
      return withRefreshedCookie(jsonResponse({ error: 'Utente non trovato.' }, { status: 404 }), auth.refreshedCookie);
    }

    if (target.status !== 'pending') {
      return withRefreshedCookie(
        jsonResponse({ error: 'L’utente non è in attesa di approvazione.' }, { status: 400 }),
        auth.refreshedCookie
      );
    }

    await env.DB.batch([
      env.DB.prepare(
        `UPDATE users SET status = 'active', approved_at = ?, approved_by = ?, updated_at = ? WHERE id = ?`
      ).bind(now, auth.user.username, now, targetId),
      env.DB.prepare(
        `INSERT OR IGNORE INTO user_sync_state (user_id, current_seq) VALUES (?, 0)`
      ).bind(targetId),
    ]);

    return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
  }

  const rejectMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/reject$/);
  if (rejectMatch && request.method === 'POST') {
    const targetId = decodeURIComponent(rejectMatch[1]);
    const target = await env.DB.prepare(`SELECT id, status FROM users WHERE id = ? LIMIT 1`)
      .bind(targetId)
      .first<{ id: string; status: UserStatus }>();

    if (!target) {
      return withRefreshedCookie(jsonResponse({ error: 'Utente non trovato.' }, { status: 404 }), auth.refreshedCookie);
    }

    if (target.status !== 'pending') {
      return withRefreshedCookie(
        jsonResponse({ error: 'Puoi rifiutare solo gli account in attesa di approvazione.' }, { status: 400 }),
        auth.refreshedCookie
      );
    }

    await env.DB.prepare(`DELETE FROM users WHERE id = ? AND status = 'pending'`).bind(targetId).run();
    return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
  }

  const resetPwMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/reset-password$/);
  if (resetPwMatch && request.method === 'POST') {
    const targetId = decodeURIComponent(resetPwMatch[1]);
    const bodyRes = await readJsonBody<{ temporaryPassword?: unknown }>(
      request,
      ADMIN_BODY_MAX_BYTES
    );
    if (!bodyRes.ok) return bodyRes.response;

    const pCheck = validatePassword(bodyRes.data.temporaryPassword);
    if (!pCheck.valid) {
      return withRefreshedCookie(jsonResponse({ error: pCheck.error }, { status: 400 }), auth.refreshedCookie);
    }

    const target = await env.DB.prepare(`SELECT id FROM users WHERE id = ? LIMIT 1`)
      .bind(targetId)
      .first<{ id: string }>();
    if (!target) {
      return withRefreshedCookie(jsonResponse({ error: 'Utente non trovato.' }, { status: 404 }), auth.refreshedCookie);
    }

    const newHash = await hashPassword(pCheck.password);
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = ? WHERE id = ?`
      ).bind(newHash, now, targetId),
      env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(targetId),
    ]);

    return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
  }

  const userMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (userMatch && request.method === 'PATCH') {
    const targetId = decodeURIComponent(userMatch[1]);
    if (targetId === auth.user.id) {
      return withRefreshedCookie(
        jsonResponse({ error: 'Non puoi modificare stato o ruolo del tuo stesso account.' }, { status: 400 }),
        auth.refreshedCookie
      );
    }

    const bodyRes = await readJsonBody<{ status?: unknown; role?: unknown }>(
      request,
      ADMIN_BODY_MAX_BYTES
    );
    if (!bodyRes.ok) return bodyRes.response;

    const nextStatus = bodyRes.data.status;
    const nextRole = bodyRes.data.role;

    if (nextStatus !== undefined && nextStatus !== 'active' && nextStatus !== 'suspended') {
      return withRefreshedCookie(jsonResponse({ error: 'Stato utente non valido.' }, { status: 400 }), auth.refreshedCookie);
    }
    if (nextRole !== undefined && nextRole !== 'admin' && nextRole !== 'user') {
      return withRefreshedCookie(jsonResponse({ error: 'Ruolo utente non valido.' }, { status: 400 }), auth.refreshedCookie);
    }
    if (nextStatus === undefined && nextRole === undefined) {
      return withRefreshedCookie(jsonResponse({ error: 'Nessuna modifica specificata.' }, { status: 400 }), auth.refreshedCookie);
    }

    const target = await env.DB.prepare(
      `SELECT id, role, status FROM users WHERE id = ? LIMIT 1`
    )
      .bind(targetId)
      .first<{ id: string; role: UserRole; status: UserStatus }>();

    if (!target) {
      return withRefreshedCookie(jsonResponse({ error: 'Utente non trovato.' }, { status: 404 }), auth.refreshedCookie);
    }

    if (target.status === 'pending' && nextStatus === 'suspended') {
      return withRefreshedCookie(
        jsonResponse({ error: 'Approva o rifiuta prima la richiesta in attesa.' }, { status: 400 }),
        auth.refreshedCookie
      );
    }

    const resultingRole = (nextRole as UserRole | undefined) ?? target.role;
    const resultingStatus = (nextStatus as UserStatus | undefined) ?? target.status;

    if (target.role === 'admin' && target.status === 'active' && (resultingRole !== 'admin' || resultingStatus !== 'active')) {
      const otherAdmins = await countOtherActiveAdmins(env, targetId);
      if (otherAdmins === 0) {
        return withRefreshedCookie(
          jsonResponse({ error: 'Deve rimanere almeno un amministratore attivo.' }, { status: 400 }),
          auth.refreshedCookie
        );
      }
    }

    const now = Date.now();
    const statements = [
      env.DB.prepare(
        `UPDATE users SET role = ?, status = ?, updated_at = ? WHERE id = ?`
      ).bind(resultingRole, resultingStatus, now, targetId),
    ];

    if (resultingStatus === 'suspended') {
      statements.push(env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(targetId));
    }

    await env.DB.batch(statements);
    return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
  }

  if (userMatch && request.method === 'DELETE') {
    const targetId = decodeURIComponent(userMatch[1]);
    if (targetId === auth.user.id) {
      return withRefreshedCookie(
        jsonResponse({ error: 'Non puoi eliminare il tuo stesso account da questo pannello.' }, { status: 400 }),
        auth.refreshedCookie
      );
    }

    const target = await env.DB.prepare(`SELECT id, role, status FROM users WHERE id = ? LIMIT 1`)
      .bind(targetId)
      .first<{ id: string; role: UserRole; status: UserStatus }>();

    if (!target) {
      return withRefreshedCookie(jsonResponse({ error: 'Utente non trovato.' }, { status: 404 }), auth.refreshedCookie);
    }

    if (target.role === 'admin' && target.status === 'active') {
      const otherAdmins = await countOtherActiveAdmins(env, targetId);
      if (otherAdmins === 0) {
        return withRefreshedCookie(
          jsonResponse({ error: 'Impossibile eliminare l’ultimo amministratore attivo.' }, { status: 400 }),
          auth.refreshedCookie
        );
      }
    }

    await env.DB.batch([
      env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(targetId),
      env.DB.prepare(`DELETE FROM project_shares WHERE project_owner_id = ? OR shared_with_user_id = ?`).bind(
        targetId,
        targetId
      ),
      env.DB.prepare(`DELETE FROM project_invites WHERE project_owner_id = ?`).bind(targetId),
      env.DB.prepare(`DELETE FROM project_public_links WHERE project_owner_id = ?`).bind(targetId),
      env.DB.prepare(`DELETE FROM user_tasks WHERE user_id = ?`).bind(targetId),
      env.DB.prepare(`DELETE FROM user_sections WHERE user_id = ?`).bind(targetId),
      env.DB.prepare(`DELETE FROM user_projects WHERE user_id = ?`).bind(targetId),
      env.DB.prepare(`DELETE FROM user_labels WHERE user_id = ?`).bind(targetId),
      env.DB.prepare(`DELETE FROM user_filters WHERE user_id = ?`).bind(targetId),
      env.DB.prepare(`DELETE FROM user_sync_state WHERE user_id = ?`).bind(targetId),
      env.DB.prepare(`DELETE FROM users WHERE id = ?`).bind(targetId),
    ]);

    return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
  }

  return null;
}
