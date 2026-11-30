import type { ExecutionContext } from '@cloudflare/workers-types';
import {
  authenticateRequest,
  checkRateLimit,
  getClientIp,
  jsonResponse,
  readJsonBody,
  recordRateLimitHit,
  validateUsername,
  withRefreshedCookie,
} from '../security.ts';
import type { Env, ShareRole } from '../types.ts';
import { broadcastSyncRequired } from './realtime.ts';

const SHARE_BODY_MAX_BYTES = 16 * 1024;
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateInviteCode(length = 10): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = '';
  for (let i = 0; i < length; i++) {
    out += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return out;
}

function generatePublicToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function assertOwnedProject(
  env: Env,
  userId: string,
  projectId: string
): Promise<{ id: string; name: string } | null> {
  if (!projectId || projectId === 'inbox') return null;
  const row = await env.DB.prepare(
    `SELECT id, name FROM user_projects
     WHERE user_id = ? AND id = ? AND is_inbox = 0 AND deleted_at IS NULL
     LIMIT 1`
  )
    .bind(userId, projectId)
    .first<{ id: string; name: string }>();
  return row ?? null;
}

async function assertOwnedFolder(
  env: Env,
  userId: string,
  folderId: string
): Promise<{ id: string; name: string } | null> {
  if (!folderId) return null;
  const row = await env.DB.prepare(
    `SELECT id, name FROM user_folders
     WHERE user_id = ? AND id = ? AND deleted_at IS NULL
     LIMIT 1`
  )
    .bind(userId, folderId)
    .first<{ id: string; name: string }>();
  return row ?? null;
}

function isValidShareRole(role: unknown): role is ShareRole {
  return role === 'editor' || role === 'viewer';
}

export async function handleSharesRoute(
  request: Request,
  env: Env,
  pathname: string,
  ctx?: ExecutionContext
): Promise<Response | null> {
  const originClientId = request.headers.get('X-TaskFlow-Client-Id')?.trim().slice(0, 64) || undefined;
  // Public read-only project view (no auth required)
  const publicMatch = pathname.match(/^\/api\/public\/projects\/([^/]+)$/);
  if (publicMatch && request.method === 'GET') {
    const ip = getClientIp(request);
    const rateKey = `public-project:ip:${ip}`;
    const rate = await checkRateLimit(env.DB, rateKey);
    if (!rate.allowed) {
      return jsonResponse(
        { error: 'Troppe richieste. Riprova tra poco.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
      );
    }

    const token = decodeURIComponent(publicMatch[1]).trim();
    if (!token || token.length > 128) {
      return jsonResponse({ error: 'Link non valido.' }, { status: 404 });
    }

    const linkRow = await env.DB.prepare(
      `SELECT l.project_owner_id, l.project_id, p.name, p.color, p.view_mode, u.username AS owner_username
       FROM project_public_links l
       INNER JOIN user_projects p
         ON p.user_id = l.project_owner_id AND p.id = l.project_id
       INNER JOIN users u
         ON u.id = l.project_owner_id
       WHERE l.token = ? AND l.enabled = 1 AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active'
       LIMIT 1`
    )
      .bind(token)
      .first<{
        project_owner_id: string;
        project_id: string;
        name: string;
        color: string;
        view_mode: 'list' | 'board';
        owner_username: string;
      }>();

    if (!linkRow) {
      await recordRateLimitHit(env.DB, rateKey, 30, 5 * 60 * 1000, 5 * 60 * 1000);
      return jsonResponse({ error: 'Progetto pubblico non trovato o link disattivato.' }, { status: 404 });
    }

    const [secRes, taskRes] = await env.DB.batch([
      env.DB.prepare(
        `SELECT id, project_id, name, sort_order, collapsed, created_at
         FROM user_sections
         WHERE user_id = ? AND project_id = ? AND deleted_at IS NULL
         ORDER BY sort_order ASC`
      ).bind(linkRow.project_owner_id, linkRow.project_id),
      env.DB.prepare(
        `SELECT id, title, description, project_id, section_id, parent_id, priority, due_date, due_time,
                recurrence_json, is_completed, completed_at, sort_order, kanban_status, estimated_minutes, created_at
         FROM user_tasks
         WHERE user_id = ? AND project_id = ? AND deleted_at IS NULL
         ORDER BY sort_order ASC`
      ).bind(linkRow.project_owner_id, linkRow.project_id),
    ]);

    const sections = ((secRes.results ?? []) as Array<{
      id: string;
      project_id: string;
      name: string;
      sort_order: number;
      collapsed: number;
      created_at: number;
    }>).map((r) => ({
      id: r.id,
      projectId: r.project_id,
      name: r.name,
      order: r.sort_order,
      collapsed: Boolean(r.collapsed),
      createdAt: r.created_at,
    }));

    const tasks = ((taskRes.results ?? []) as Array<{
      id: string;
      title: string;
      description: string;
      project_id: string;
      section_id: string | null;
      parent_id: string | null;
      priority: 1 | 2 | 3 | 4;
      due_date: string | null;
      due_time: string | null;
      recurrence_json: string | null;
      is_completed: number;
      completed_at: number | null;
      sort_order: number;
      kanban_status: 'todo' | 'in_progress' | 'done' | null;
      estimated_minutes: number | null;
      created_at: number;
    }>).map((r) => {
      let recurrence = null;
      if (r.recurrence_json) {
        try {
          recurrence = JSON.parse(r.recurrence_json);
        } catch {
          recurrence = null;
        }
      }
      return {
        id: r.id,
        title: r.title,
        description: r.description,
        projectId: r.project_id,
        sectionId: r.section_id,
        parentId: r.parent_id,
        priority: r.priority,
        dueDate: r.due_date,
        dueTime: r.due_time,
        recurrence,
        labelIds: [] as string[],
        isCompleted: Boolean(r.is_completed),
        completedAt: r.completed_at,
        order: r.sort_order,
        kanbanStatus: r.kanban_status ?? null,
        estimatedMinutes: r.estimated_minutes ?? null,
        notifiedAt: null,
        createdAt: r.created_at,
      };
    });

    return jsonResponse({
      project: {
        id: linkRow.project_id,
        name: linkRow.name,
        color: linkRow.color,
        viewMode: linkRow.view_mode,
        ownerUsername: linkRow.owner_username,
      },
      sections,
      tasks,
    });
  }

  // Join project via invite code
  if (pathname === '/api/invites/join' && request.method === 'POST') {
    const auth = await authenticateRequest(request, env);
    if (!auth) {
      return jsonResponse({ error: 'Autenticazione richiesta.' }, { status: 401 });
    }

    const ip = getClientIp(request);
    const rateKey = `invite-join:ip:${ip}`;
    const rate = await checkRateLimit(env.DB, rateKey);
    if (!rate.allowed) {
      return withRefreshedCookie(
        jsonResponse(
          { error: 'Troppi tentativi con codici invito. Riprova più tardi.' },
          { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
        ),
        auth.refreshedCookie
      );
    }

    const bodyRes = await readJsonBody<{ code?: unknown }>(request, SHARE_BODY_MAX_BYTES);
    if (!bodyRes.ok) return withRefreshedCookie(bodyRes.response, auth.refreshedCookie);

    const rawCode = typeof bodyRes.data.code === 'string' ? bodyRes.data.code.trim().toUpperCase() : '';
    if (!rawCode || rawCode.length > 64) {
      return withRefreshedCookie(
        jsonResponse({ error: 'Codice invito non valido.' }, { status: 400 }),
        auth.refreshedCookie
      );
    }

    const invite = await env.DB.prepare(
      `SELECT i.project_owner_id, i.project_id, i.role, p.name AS project_name, u.username AS owner_username
       FROM project_invites i
       INNER JOIN user_projects p
         ON p.user_id = i.project_owner_id AND p.id = i.project_id
       INNER JOIN users u
         ON u.id = i.project_owner_id
       WHERE i.code = ? AND i.revoked_at IS NULL AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active'
       LIMIT 1`
    )
      .bind(rawCode)
      .first<{
        project_owner_id: string;
        project_id: string;
        role: ShareRole;
        project_name: string;
        owner_username: string;
      }>();

    if (!invite) {
      await recordRateLimitHit(env.DB, rateKey, 20, 15 * 60 * 1000, 15 * 60 * 1000);
      return withRefreshedCookie(
        jsonResponse({ error: 'Codice invito non valido o revocato.' }, { status: 404 }),
        auth.refreshedCookie
      );
    }

    if (invite.project_owner_id === auth.user.id) {
      return withRefreshedCookie(
        jsonResponse({
          joined: false,
          alreadyOwner: true,
          projectId: invite.project_id,
          projectName: invite.project_name,
        }),
        auth.refreshedCookie
      );
    }

    const existing = await env.DB.prepare(
      `SELECT role FROM project_shares
       WHERE project_owner_id = ? AND project_id = ? AND shared_with_user_id = ?
       LIMIT 1`
    )
      .bind(invite.project_owner_id, invite.project_id, auth.user.id)
      .first<{ role: ShareRole }>();

    // Preserve editor role if user already has editor access and uses a viewer code
    const finalRole: ShareRole = existing?.role === 'editor' ? 'editor' : invite.role;
    const now = Date.now();

    await env.DB.prepare(
      `INSERT INTO project_shares (project_owner_id, project_id, shared_with_user_id, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_owner_id, project_id, shared_with_user_id) DO UPDATE SET
         role = excluded.role,
         updated_at = excluded.updated_at`
    )
      .bind(invite.project_owner_id, invite.project_id, auth.user.id, finalRole, now, now)
      .run();

    broadcastSyncRequired(env, ctx, {
      userIds: [invite.project_owner_id, auth.user.id],
      projectRoomKeys: [`project:${invite.project_owner_id}:${invite.project_id}`],
      reason: 'shares_changed',
      actor: { id: auth.user.id, username: auth.user.username },
      originClientId,
    });

    return withRefreshedCookie(
      jsonResponse({
        joined: true,
        projectId: invite.project_id,
        projectName: invite.project_name,
        ownerUsername: invite.owner_username,
        role: finalRole,
      }),
      auth.refreshedCookie
    );
  }

  if (pathname.startsWith('/api/folders/')) {
    const auth = await authenticateRequest(request, env);
    if (!auth) {
      return jsonResponse({ error: 'Autenticazione richiesta.' }, { status: 401 });
    }

    const leaveFolderMatch = pathname.match(/^\/api\/folders\/([^/]+)\/leave$/);
    if (leaveFolderMatch && request.method === 'POST') {
      const folderId = decodeURIComponent(leaveFolderMatch[1]);
      const bodyRes = await readJsonBody<{ ownerId?: unknown }>(request, SHARE_BODY_MAX_BYTES);
      if (!bodyRes.ok) return withRefreshedCookie(bodyRes.response, auth.refreshedCookie);

      const ownerId = typeof bodyRes.data.ownerId === 'string' ? bodyRes.data.ownerId.trim() : '';
      if (!ownerId) {
        return withRefreshedCookie(
          jsonResponse({ error: 'Proprietario cartella mancante.' }, { status: 400 }),
          auth.refreshedCookie
        );
      }

      await env.DB.prepare(
        `DELETE FROM folder_shares
         WHERE folder_owner_id = ? AND folder_id = ? AND shared_with_user_id = ?`
      )
        .bind(ownerId, folderId, auth.user.id)
        .run();

      broadcastSyncRequired(env, ctx, {
        userIds: [ownerId, auth.user.id],
        reason: 'shares_changed',
        actor: { id: auth.user.id, username: auth.user.username },
        originClientId,
      });

      return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
    }

    const folderSharesMatch = pathname.match(/^\/api\/folders\/([^/]+)\/shares$/);
    if (folderSharesMatch) {
      const folderId = decodeURIComponent(folderSharesMatch[1]);
      const owned = await assertOwnedFolder(env, auth.user.id, folderId);
      if (!owned) {
        return withRefreshedCookie(
          jsonResponse({ error: 'Cartella non trovata o non condivisibile.' }, { status: 404 }),
          auth.refreshedCookie
        );
      }

      if (request.method === 'GET') {
        const collabRes = await env.DB.prepare(
          `SELECT s.shared_with_user_id AS user_id, u.username, s.role, s.created_at
           FROM folder_shares s
           INNER JOIN users u ON u.id = s.shared_with_user_id
           WHERE s.folder_owner_id = ? AND s.folder_id = ? AND u.status = 'active'
           ORDER BY s.created_at ASC`
        )
          .bind(auth.user.id, folderId)
          .all<{ user_id: string; username: string; role: ShareRole; created_at: number }>();

        return withRefreshedCookie(
          jsonResponse({
            collaborators: (collabRes.results ?? []).map((r) => ({
              userId: r.user_id,
              username: r.username,
              role: r.role,
              createdAt: r.created_at,
            })),
          }),
          auth.refreshedCookie
        );
      }

      if (request.method === 'POST') {
        const bodyRes = await readJsonBody<{ username?: unknown; role?: unknown }>(
          request,
          SHARE_BODY_MAX_BYTES
        );
        if (!bodyRes.ok) return withRefreshedCookie(bodyRes.response, auth.refreshedCookie);

        const uCheck = validateUsername(bodyRes.data.username);
        if (!uCheck.valid) {
          return withRefreshedCookie(jsonResponse({ error: uCheck.error }, { status: 400 }), auth.refreshedCookie);
        }
        if (!isValidShareRole(bodyRes.data.role)) {
          return withRefreshedCookie(
            jsonResponse({ error: 'Ruolo non valido (atteso editor o viewer).' }, { status: 400 }),
            auth.refreshedCookie
          );
        }

        const targetUser = await env.DB.prepare(
          `SELECT id, username, status FROM users WHERE username_normalized = ? LIMIT 1`
        )
          .bind(uCheck.normalized)
          .first<{ id: string; username: string; status: string }>();

        if (!targetUser || targetUser.status !== 'active') {
          return withRefreshedCookie(
            jsonResponse({ error: 'Utente attivo non trovato.' }, { status: 404 }),
            auth.refreshedCookie
          );
        }

        if (targetUser.id === auth.user.id) {
          return withRefreshedCookie(
            jsonResponse({ error: 'Sei già il proprietario di questa cartella.' }, { status: 400 }),
            auth.refreshedCookie
          );
        }

        const now = Date.now();
        await env.DB.prepare(
          `INSERT INTO folder_shares (folder_owner_id, folder_id, shared_with_user_id, role, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(folder_owner_id, folder_id, shared_with_user_id) DO UPDATE SET
             role = excluded.role,
             updated_at = excluded.updated_at`
        )
          .bind(auth.user.id, folderId, targetUser.id, bodyRes.data.role, now, now)
          .run();

        broadcastSyncRequired(env, ctx, {
          userIds: [auth.user.id, targetUser.id],
          reason: 'shares_changed',
          actor: { id: auth.user.id, username: auth.user.username },
          originClientId,
        });

        return withRefreshedCookie(
          jsonResponse(
            {
              collaborator: {
                userId: targetUser.id,
                username: targetUser.username,
                role: bodyRes.data.role,
                createdAt: now,
              },
            },
            { status: 201 }
          ),
          auth.refreshedCookie
        );
      }
    }

    const folderShareTargetMatch = pathname.match(/^\/api\/folders\/([^/]+)\/shares\/([^/]+)$/);
    if (folderShareTargetMatch) {
      const folderId = decodeURIComponent(folderShareTargetMatch[1]);
      const targetUserId = decodeURIComponent(folderShareTargetMatch[2]);
      const owned = await assertOwnedFolder(env, auth.user.id, folderId);
      if (!owned) {
        return withRefreshedCookie(
          jsonResponse({ error: 'Cartella non trovata.' }, { status: 404 }),
          auth.refreshedCookie
        );
      }

      if (request.method === 'PATCH') {
        const bodyRes = await readJsonBody<{ role?: unknown }>(request, SHARE_BODY_MAX_BYTES);
        if (!bodyRes.ok) return withRefreshedCookie(bodyRes.response, auth.refreshedCookie);
        if (!isValidShareRole(bodyRes.data.role)) {
          return withRefreshedCookie(
            jsonResponse({ error: 'Ruolo non valido.' }, { status: 400 }),
            auth.refreshedCookie
          );
        }

        const now = Date.now();
        const res = await env.DB.prepare(
          `UPDATE folder_shares SET role = ?, updated_at = ?
           WHERE folder_owner_id = ? AND folder_id = ? AND shared_with_user_id = ?`
        )
          .bind(bodyRes.data.role, now, auth.user.id, folderId, targetUserId)
          .run();

        if ((res.meta?.changes ?? 0) === 0) {
          return withRefreshedCookie(
            jsonResponse({ error: 'Collaboratore non trovato.' }, { status: 404 }),
            auth.refreshedCookie
          );
        }
        broadcastSyncRequired(env, ctx, {
          userIds: [auth.user.id, targetUserId],
          reason: 'shares_changed',
          actor: { id: auth.user.id, username: auth.user.username },
          originClientId,
        });
        return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
      }

      if (request.method === 'DELETE') {
        await env.DB.prepare(
          `DELETE FROM folder_shares
           WHERE folder_owner_id = ? AND folder_id = ? AND shared_with_user_id = ?`
        )
          .bind(auth.user.id, folderId, targetUserId)
          .run();
        broadcastSyncRequired(env, ctx, {
          userIds: [auth.user.id, targetUserId],
          reason: 'shares_changed',
          actor: { id: auth.user.id, username: auth.user.username },
          originClientId,
        });
        return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
      }
    }

    const makeFolderPrivateMatch = pathname.match(/^\/api\/folders\/([^/]+)\/make-private$/);
    if (makeFolderPrivateMatch && request.method === 'POST') {
      const folderId = decodeURIComponent(makeFolderPrivateMatch[1]);
      const owned = await assertOwnedFolder(env, auth.user.id, folderId);
      if (!owned) {
        return withRefreshedCookie(
          jsonResponse({ error: 'Cartella non trovata.' }, { status: 404 }),
          auth.refreshedCookie
        );
      }

      const existingFolderMembers = await env.DB.prepare(
        `SELECT shared_with_user_id AS user_id FROM folder_shares WHERE folder_owner_id = ? AND folder_id = ?`
      )
        .bind(auth.user.id, folderId)
        .all<{ user_id: string }>();

      await env.DB.prepare(
        `DELETE FROM folder_shares WHERE folder_owner_id = ? AND folder_id = ?`
      )
        .bind(auth.user.id, folderId)
        .run();

      broadcastSyncRequired(env, ctx, {
        userIds: [auth.user.id, ...(existingFolderMembers.results ?? []).map((r) => r.user_id)],
        reason: 'shares_changed',
        actor: { id: auth.user.id, username: auth.user.username },
        originClientId,
      });

      return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
    }

    return null;
  }

  if (!pathname.startsWith('/api/projects/')) {
    return null;
  }

  const auth = await authenticateRequest(request, env);
  if (!auth) {
    return jsonResponse({ error: 'Autenticazione richiesta.' }, { status: 401 });
  }

  // Collaborator leaves a shared project
  const leaveMatch = pathname.match(/^\/api\/projects\/([^/]+)\/leave$/);
  if (leaveMatch && request.method === 'POST') {
    const projectId = decodeURIComponent(leaveMatch[1]);
    const bodyRes = await readJsonBody<{ ownerId?: unknown }>(request, SHARE_BODY_MAX_BYTES);
    if (!bodyRes.ok) return withRefreshedCookie(bodyRes.response, auth.refreshedCookie);

    const ownerId = typeof bodyRes.data.ownerId === 'string' ? bodyRes.data.ownerId.trim() : '';
    if (!ownerId) {
      return withRefreshedCookie(
        jsonResponse({ error: 'Proprietario progetto mancante.' }, { status: 400 }),
        auth.refreshedCookie
      );
    }

    await env.DB.prepare(
      `DELETE FROM project_shares
       WHERE project_owner_id = ? AND project_id = ? AND shared_with_user_id = ?`
    )
      .bind(ownerId, projectId, auth.user.id)
      .run();

    broadcastSyncRequired(env, ctx, {
      userIds: [ownerId, auth.user.id],
      projectRoomKeys: [`project:${ownerId}:${projectId}`],
      reason: 'shares_changed',
      actor: { id: auth.user.id, username: auth.user.username },
      originClientId,
    });

    return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
  }

  // Owner-only project sharing endpoints
  const sharesMatch = pathname.match(/^\/api\/projects\/([^/]+)\/shares$/);
  if (sharesMatch) {
    const projectId = decodeURIComponent(sharesMatch[1]);
    const owned = await assertOwnedProject(env, auth.user.id, projectId);
    if (!owned) {
      return withRefreshedCookie(
        jsonResponse({ error: 'Progetto non trovato o non condivisibile.' }, { status: 404 }),
        auth.refreshedCookie
      );
    }

    if (request.method === 'GET') {
      const [collabRes, inviteRes, pubRow] = await Promise.all([
        env.DB.prepare(
          `SELECT s.shared_with_user_id AS user_id, u.username, s.role, s.created_at
           FROM project_shares s
           INNER JOIN users u ON u.id = s.shared_with_user_id
           WHERE s.project_owner_id = ? AND s.project_id = ? AND u.status = 'active'
           ORDER BY s.created_at ASC`
        )
          .bind(auth.user.id, projectId)
          .all<{ user_id: string; username: string; role: ShareRole; created_at: number }>(),
        env.DB.prepare(
          `SELECT id, code, role, created_at
           FROM project_invites
           WHERE project_owner_id = ? AND project_id = ? AND revoked_at IS NULL
           ORDER BY created_at DESC`
        )
          .bind(auth.user.id, projectId)
          .all<{ id: string; code: string; role: ShareRole; created_at: number }>(),
        env.DB.prepare(
          `SELECT token, enabled, created_at, updated_at
           FROM project_public_links
           WHERE project_owner_id = ? AND project_id = ?
           LIMIT 1`
        )
          .bind(auth.user.id, projectId)
          .first<{ token: string; enabled: number; created_at: number; updated_at: number }>(),
      ]);

      return withRefreshedCookie(
        jsonResponse({
          collaborators: (collabRes.results ?? []).map((r) => ({
            userId: r.user_id,
            username: r.username,
            role: r.role,
            createdAt: r.created_at,
          })),
          invites: (inviteRes.results ?? []).map((r) => ({
            id: r.id,
            code: r.code,
            role: r.role,
            createdAt: r.created_at,
          })),
          publicLink: pubRow
            ? {
                token: pubRow.token,
                enabled: Boolean(pubRow.enabled),
                createdAt: pubRow.created_at,
                updatedAt: pubRow.updated_at,
              }
            : null,
        }),
        auth.refreshedCookie
      );
    }

    if (request.method === 'POST') {
      const bodyRes = await readJsonBody<{ username?: unknown; role?: unknown }>(
        request,
        SHARE_BODY_MAX_BYTES
      );
      if (!bodyRes.ok) return withRefreshedCookie(bodyRes.response, auth.refreshedCookie);

      const uCheck = validateUsername(bodyRes.data.username);
      if (!uCheck.valid) {
        return withRefreshedCookie(jsonResponse({ error: uCheck.error }, { status: 400 }), auth.refreshedCookie);
      }
      if (!isValidShareRole(bodyRes.data.role)) {
        return withRefreshedCookie(
          jsonResponse({ error: 'Ruolo non valido (atteso editor o viewer).' }, { status: 400 }),
          auth.refreshedCookie
        );
      }

      const targetUser = await env.DB.prepare(
        `SELECT id, username, status FROM users WHERE username_normalized = ? LIMIT 1`
      )
        .bind(uCheck.normalized)
        .first<{ id: string; username: string; status: string }>();

      if (!targetUser || targetUser.status !== 'active') {
        return withRefreshedCookie(
          jsonResponse({ error: 'Utente attivo non trovato.' }, { status: 404 }),
          auth.refreshedCookie
        );
      }

      if (targetUser.id === auth.user.id) {
        return withRefreshedCookie(
          jsonResponse({ error: 'Sei già il proprietario di questo progetto.' }, { status: 400 }),
          auth.refreshedCookie
        );
      }

      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO project_shares (project_owner_id, project_id, shared_with_user_id, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_owner_id, project_id, shared_with_user_id) DO UPDATE SET
           role = excluded.role,
           updated_at = excluded.updated_at`
      )
        .bind(auth.user.id, projectId, targetUser.id, bodyRes.data.role, now, now)
        .run();

      broadcastSyncRequired(env, ctx, {
        userIds: [auth.user.id, targetUser.id],
        projectRoomKeys: [`project:${auth.user.id}:${projectId}`],
        reason: 'shares_changed',
        actor: { id: auth.user.id, username: auth.user.username },
        originClientId,
      });

      return withRefreshedCookie(
        jsonResponse(
          {
            collaborator: {
              userId: targetUser.id,
              username: targetUser.username,
              role: bodyRes.data.role,
              createdAt: now,
            },
          },
          { status: 201 }
        ),
        auth.refreshedCookie
      );
    }
  }

  const shareTargetMatch = pathname.match(/^\/api\/projects\/([^/]+)\/shares\/([^/]+)$/);
  if (shareTargetMatch) {
    const projectId = decodeURIComponent(shareTargetMatch[1]);
    const targetUserId = decodeURIComponent(shareTargetMatch[2]);
    const owned = await assertOwnedProject(env, auth.user.id, projectId);
    if (!owned) {
      return withRefreshedCookie(
        jsonResponse({ error: 'Progetto non trovato.' }, { status: 404 }),
        auth.refreshedCookie
      );
    }

    if (request.method === 'PATCH') {
      const bodyRes = await readJsonBody<{ role?: unknown }>(request, SHARE_BODY_MAX_BYTES);
      if (!bodyRes.ok) return withRefreshedCookie(bodyRes.response, auth.refreshedCookie);
      if (!isValidShareRole(bodyRes.data.role)) {
        return withRefreshedCookie(
          jsonResponse({ error: 'Ruolo non valido.' }, { status: 400 }),
          auth.refreshedCookie
        );
      }

      const now = Date.now();
      const res = await env.DB.prepare(
        `UPDATE project_shares SET role = ?, updated_at = ?
         WHERE project_owner_id = ? AND project_id = ? AND shared_with_user_id = ?`
      )
        .bind(bodyRes.data.role, now, auth.user.id, projectId, targetUserId)
        .run();

      if ((res.meta?.changes ?? 0) === 0) {
        return withRefreshedCookie(
          jsonResponse({ error: 'Collaboratore non trovato.' }, { status: 404 }),
          auth.refreshedCookie
        );
      }
      broadcastSyncRequired(env, ctx, {
        userIds: [auth.user.id, targetUserId],
        projectRoomKeys: [`project:${auth.user.id}:${projectId}`],
        reason: 'shares_changed',
        actor: { id: auth.user.id, username: auth.user.username },
        originClientId,
      });
      return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
    }

    if (request.method === 'DELETE') {
      await env.DB.prepare(
        `DELETE FROM project_shares
         WHERE project_owner_id = ? AND project_id = ? AND shared_with_user_id = ?`
      )
        .bind(auth.user.id, projectId, targetUserId)
        .run();
      broadcastSyncRequired(env, ctx, {
        userIds: [auth.user.id, targetUserId],
        projectRoomKeys: [`project:${auth.user.id}:${projectId}`],
        reason: 'shares_changed',
        actor: { id: auth.user.id, username: auth.user.username },
        originClientId,
      });
      return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
    }
  }

  const invitesMatch = pathname.match(/^\/api\/projects\/([^/]+)\/invites$/);
  if (invitesMatch && request.method === 'POST') {
    const projectId = decodeURIComponent(invitesMatch[1]);
    const owned = await assertOwnedProject(env, auth.user.id, projectId);
    if (!owned) {
      return withRefreshedCookie(
        jsonResponse({ error: 'Progetto non trovato.' }, { status: 404 }),
        auth.refreshedCookie
      );
    }

    const bodyRes = await readJsonBody<{ role?: unknown }>(request, SHARE_BODY_MAX_BYTES);
    if (!bodyRes.ok) return withRefreshedCookie(bodyRes.response, auth.refreshedCookie);
    if (!isValidShareRole(bodyRes.data.role)) {
      return withRefreshedCookie(
        jsonResponse({ error: 'Ruolo invito non valido.' }, { status: 400 }),
        auth.refreshedCookie
      );
    }

    const now = Date.now();
    const id = crypto.randomUUID();
    const code = generateInviteCode(10);

    await env.DB.batch([
      env.DB.prepare(
        `UPDATE project_invites SET revoked_at = ?
         WHERE project_owner_id = ? AND project_id = ? AND role = ? AND revoked_at IS NULL`
      ).bind(now, auth.user.id, projectId, bodyRes.data.role),
      env.DB.prepare(
        `INSERT INTO project_invites (id, project_owner_id, project_id, code, role, created_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`
      ).bind(id, auth.user.id, projectId, code, bodyRes.data.role, now),
    ]);

    return withRefreshedCookie(
      jsonResponse(
        {
          invite: { id, code, role: bodyRes.data.role, createdAt: now },
        },
        { status: 201 }
      ),
      auth.refreshedCookie
    );
  }

  const inviteDeleteMatch = pathname.match(/^\/api\/projects\/([^/]+)\/invites\/([^/]+)$/);
  if (inviteDeleteMatch && request.method === 'DELETE') {
    const projectId = decodeURIComponent(inviteDeleteMatch[1]);
    const inviteId = decodeURIComponent(inviteDeleteMatch[2]);
    const owned = await assertOwnedProject(env, auth.user.id, projectId);
    if (!owned) {
      return withRefreshedCookie(
        jsonResponse({ error: 'Progetto non trovato.' }, { status: 404 }),
        auth.refreshedCookie
      );
    }

    const now = Date.now();
    await env.DB.prepare(
      `UPDATE project_invites SET revoked_at = ?
       WHERE id = ? AND project_owner_id = ? AND project_id = ? AND revoked_at IS NULL`
    )
      .bind(now, inviteId, auth.user.id, projectId)
      .run();

    return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
  }

  const publicLinkMatch = pathname.match(/^\/api\/projects\/([^/]+)\/public-link$/);
  if (publicLinkMatch && request.method === 'PUT') {
    const projectId = decodeURIComponent(publicLinkMatch[1]);
    const owned = await assertOwnedProject(env, auth.user.id, projectId);
    if (!owned) {
      return withRefreshedCookie(
        jsonResponse({ error: 'Progetto non trovato.' }, { status: 404 }),
        auth.refreshedCookie
      );
    }

    const bodyRes = await readJsonBody<{ enabled?: unknown; regenerate?: unknown }>(
      request,
      SHARE_BODY_MAX_BYTES
    );
    if (!bodyRes.ok) return withRefreshedCookie(bodyRes.response, auth.refreshedCookie);

    const enabled = Boolean(bodyRes.data.enabled);
    const regenerate = Boolean(bodyRes.data.regenerate);
    const now = Date.now();

    const existing = await env.DB.prepare(
      `SELECT token, created_at FROM project_public_links
       WHERE project_owner_id = ? AND project_id = ? LIMIT 1`
    )
      .bind(auth.user.id, projectId)
      .first<{ token: string; created_at: number }>();

    const token = !existing || regenerate ? generatePublicToken() : existing.token;
    const createdAt = existing && !regenerate ? existing.created_at : now;

    await env.DB.prepare(
      `INSERT INTO project_public_links (project_owner_id, project_id, token, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_owner_id, project_id) DO UPDATE SET
         token = excluded.token,
         enabled = excluded.enabled,
         created_at = excluded.created_at,
         updated_at = excluded.updated_at`
    )
      .bind(auth.user.id, projectId, token, enabled ? 1 : 0, createdAt, now)
      .run();

    return withRefreshedCookie(
      jsonResponse({
        publicLink: {
          token,
          enabled,
          createdAt,
          updatedAt: now,
        },
      }),
      auth.refreshedCookie
    );
  }

  if (publicLinkMatch && request.method === 'DELETE') {
    const projectId = decodeURIComponent(publicLinkMatch[1]);
    const owned = await assertOwnedProject(env, auth.user.id, projectId);
    if (!owned) {
      return withRefreshedCookie(
        jsonResponse({ error: 'Progetto non trovato.' }, { status: 404 }),
        auth.refreshedCookie
      );
    }

    await env.DB.prepare(
      `DELETE FROM project_public_links WHERE project_owner_id = ? AND project_id = ?`
    )
      .bind(auth.user.id, projectId)
      .run();

    return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
  }

  const makePrivateMatch = pathname.match(/^\/api\/projects\/([^/]+)\/make-private$/);
  if (makePrivateMatch && request.method === 'POST') {
    const projectId = decodeURIComponent(makePrivateMatch[1]);
    const owned = await assertOwnedProject(env, auth.user.id, projectId);
    if (!owned) {
      return withRefreshedCookie(
        jsonResponse({ error: 'Progetto non trovato.' }, { status: 404 }),
        auth.refreshedCookie
      );
    }

    const existingMembers = await env.DB.prepare(
      `SELECT shared_with_user_id AS user_id FROM project_shares WHERE project_owner_id = ? AND project_id = ?`
    )
      .bind(auth.user.id, projectId)
      .all<{ user_id: string }>();

    await env.DB.batch([
      env.DB.prepare(
        `DELETE FROM project_shares WHERE project_owner_id = ? AND project_id = ?`
      ).bind(auth.user.id, projectId),
      env.DB.prepare(
        `DELETE FROM project_invites WHERE project_owner_id = ? AND project_id = ?`
      ).bind(auth.user.id, projectId),
      env.DB.prepare(
        `DELETE FROM project_public_links WHERE project_owner_id = ? AND project_id = ?`
      ).bind(auth.user.id, projectId),
    ]);

    broadcastSyncRequired(env, ctx, {
      userIds: [auth.user.id, ...(existingMembers.results ?? []).map((r) => r.user_id)],
      projectRoomKeys: [`project:${auth.user.id}:${projectId}`],
      reason: 'shares_changed',
      actor: { id: auth.user.id, username: auth.user.username },
      originClientId,
    });

    return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
  }

  return null;
}
