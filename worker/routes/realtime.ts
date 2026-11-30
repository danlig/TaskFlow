import type { ExecutionContext } from '@cloudflare/workers-types';
import type { RealtimeBroadcastBody, RoomMemberRole } from '../realtime/syncRoom.ts';
import { authenticateRequest, jsonResponse } from '../security.ts';
import type { Env, ShareRole, SyncPushItem } from '../types.ts';

function sanitizeClientId(raw: string | null): string {
  if (!raw) return '';
  return raw.trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 64);
}

async function resolveProjectRoomRole(
  env: Env,
  userId: string,
  ownerId: string,
  projectId: string
): Promise<RoomMemberRole | null> {
  if (ownerId === userId) {
    const owned = await env.DB.prepare(
      `SELECT 1 AS ok FROM user_projects
       WHERE user_id = ? AND id = ? AND deleted_at IS NULL
       LIMIT 1`
    )
      .bind(userId, projectId)
      .first<{ ok: number }>();
    return owned ? 'owner' : null;
  }

  const [directShare, folderShare] = await Promise.all([
    env.DB.prepare(
      `SELECT ps.role AS role
       FROM project_shares ps
       INNER JOIN user_projects p
         ON p.user_id = ps.project_owner_id AND p.id = ps.project_id
       INNER JOIN users u
         ON u.id = ps.project_owner_id
       WHERE ps.project_owner_id = ? AND ps.project_id = ? AND ps.shared_with_user_id = ?
         AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active'
       LIMIT 1`
    )
      .bind(ownerId, projectId, userId)
      .first<{ role: ShareRole }>(),
    env.DB.prepare(
      `SELECT fs.role AS role
       FROM folder_shares fs
       INNER JOIN user_folders f
         ON f.user_id = fs.folder_owner_id AND f.id = fs.folder_id
       INNER JOIN user_projects p
         ON p.user_id = fs.folder_owner_id AND p.folder_id = fs.folder_id
       INNER JOIN users u
         ON u.id = fs.folder_owner_id
       WHERE fs.folder_owner_id = ? AND p.id = ? AND fs.shared_with_user_id = ?
         AND f.deleted_at IS NULL AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active'
       LIMIT 1`
    )
      .bind(ownerId, projectId, userId)
      .first<{ role: ShareRole }>(),
  ]);

  if (directShare?.role === 'editor' || folderShare?.role === 'editor') {
    return 'editor';
  }
  if (directShare?.role === 'viewer' || folderShare?.role === 'viewer') {
    return 'viewer';
  }
  return null;
}

async function getProjectMemberIds(
  env: Env,
  ownerId: string,
  projectId: string
): Promise<string[]> {
  const [projRow, directRes, folderRes] = await Promise.all([
    env.DB.prepare(
      `SELECT folder_id FROM user_projects
       WHERE user_id = ? AND id = ? AND deleted_at IS NULL AND is_inbox = 0
       LIMIT 1`
    )
      .bind(ownerId, projectId)
      .first<{ folder_id: string | null }>(),
    env.DB.prepare(
      `SELECT ps.shared_with_user_id AS user_id
       FROM project_shares ps
       INNER JOIN users u ON u.id = ps.shared_with_user_id
       WHERE ps.project_owner_id = ? AND ps.project_id = ? AND u.status = 'active'`
    )
      .bind(ownerId, projectId)
      .all<{ user_id: string }>(),
    env.DB.prepare(
      `SELECT fs.shared_with_user_id AS user_id
       FROM folder_shares fs
       INNER JOIN user_projects p
         ON p.user_id = fs.folder_owner_id AND p.folder_id = fs.folder_id
       INNER JOIN user_folders f
         ON f.user_id = fs.folder_owner_id AND f.id = fs.folder_id
       INNER JOIN users u ON u.id = fs.shared_with_user_id
       WHERE fs.folder_owner_id = ? AND p.id = ? AND p.deleted_at IS NULL AND f.deleted_at IS NULL AND u.status = 'active'`
    )
      .bind(ownerId, projectId)
      .all<{ user_id: string }>(),
  ]);

  if (!projRow) return [];

  const members = new Set<string>([ownerId]);
  for (const r of directRes.results ?? []) {
    members.add(r.user_id);
  }
  for (const r of folderRes.results ?? []) {
    members.add(r.user_id);
  }
  return Array.from(members);
}

export async function postToSyncRoom(
  env: Env,
  roomKey: string,
  body: RealtimeBroadcastBody
): Promise<void> {
  if (!env.SYNC_ROOM) return;
  try {
    const id = env.SYNC_ROOM.idFromName(roomKey);
    const stub = env.SYNC_ROOM.get(id);
    await stub.fetch('https://sync-room.internal/_internal/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    // Non-fatal: D1 remains durable source of truth and polling reconciles
  }
}

export function broadcastSyncPush(
  env: Env,
  ctx: ExecutionContext | undefined,
  params: {
    items: SyncPushItem[];
    actor: { id: string; username: string };
    originClientId?: string;
    affectedProjectRefs: Array<{ ownerId: string; projectId: string }>;
  }
): void {
  if (!env.SYNC_ROOM || params.items.length === 0) return;

  const run = async () => {
    try {
      const tasks: Promise<void>[] = [];

      // 1. Personal items -> actor's multi-device UserRoom
      const actorOwnItems = params.items.filter(
        (it) => !it.projectOwnerId || it.projectOwnerId === params.actor.id
      );
      if (actorOwnItems.length > 0) {
        const roomKey = `user:${params.actor.id}`;
        tasks.push(
          postToSyncRoom(env, roomKey, {
            kind: 'ITEMS_PATCH',
            roomKey,
            items: actorOwnItems,
            actorUserId: params.actor.id,
            actorUsername: params.actor.username,
            originClientId: params.originClientId,
          })
        );
      }

      // 2. Collaborative project rooms + collaborators' UserRooms
      const seenProjects = new Set<string>();
      const extraUserItems = new Map<string, SyncPushItem[]>();

      for (const ref of params.affectedProjectRefs) {
        if (!ref.ownerId || !ref.projectId || ref.projectId === 'inbox') continue;
        const projKey = `${ref.ownerId}:${ref.projectId}`;
        if (seenProjects.has(projKey)) continue;
        seenProjects.add(projKey);

        const members = await getProjectMemberIds(env, ref.ownerId, ref.projectId);
        if (members.length <= 1) continue;

        const projItems = params.items.filter((it) => {
          const itemOwner = it.projectOwnerId ?? params.actor.id;
          if (itemOwner !== ref.ownerId) return false;
          if (it.entityType === 'project') return it.id === ref.projectId;
          if (it.entityType === 'task' || it.entityType === 'section') {
            const pId = typeof it.data?.projectId === 'string' ? it.data.projectId : null;
            return pId === null || pId === ref.projectId;
          }
          return false;
        });

        if (projItems.length === 0) continue;

        const projectRoomKey = `project:${ref.ownerId}:${ref.projectId}`;
        tasks.push(
          postToSyncRoom(env, projectRoomKey, {
            kind: 'ITEMS_PATCH',
            roomKey: projectRoomKey,
            items: projItems,
            actorUserId: params.actor.id,
            actorUsername: params.actor.username,
            originClientId: params.originClientId,
          })
        );

        for (const memberId of members) {
          // Actor's own-project items were already queued for user:<actor.id> above
          if (memberId === params.actor.id && ref.ownerId === params.actor.id) continue;
          const bucket = extraUserItems.get(memberId) ?? [];
          bucket.push(...projItems);
          extraUserItems.set(memberId, bucket);
        }
      }

      for (const [memberId, memberItems] of extraUserItems.entries()) {
        const userRoomKey = `user:${memberId}`;
        tasks.push(
          postToSyncRoom(env, userRoomKey, {
            kind: 'ITEMS_PATCH',
            roomKey: userRoomKey,
            items: memberItems,
            actorUserId: params.actor.id,
            actorUsername: params.actor.username,
            originClientId: params.originClientId,
          })
        );
      }

      await Promise.all(tasks);
    } catch {
      // Non-fatal background broadcast
    }
  };

  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(run());
  } else {
    void run();
  }
}

export function broadcastSyncRequired(
  env: Env,
  ctx: ExecutionContext | undefined,
  params: {
    userIds: string[];
    projectRoomKeys?: string[];
    reason: string;
    actor: { id: string; username: string };
    originClientId?: string;
  }
): void {
  if (!env.SYNC_ROOM) return;

  const run = async () => {
    try {
      const uniqueUsers = Array.from(new Set(params.userIds.filter(Boolean)));
      const uniqueRooms = Array.from(new Set((params.projectRoomKeys ?? []).filter(Boolean)));

      const tasks: Promise<void>[] = [
        ...uniqueUsers.map((uid) => {
          const roomKey = `user:${uid}`;
          return postToSyncRoom(env, roomKey, {
            kind: 'SYNC_REQUIRED',
            roomKey,
            reason: params.reason,
            actorUserId: params.actor.id,
            actorUsername: params.actor.username,
            originClientId: params.originClientId,
          });
        }),
        ...uniqueRooms.map((roomKey) =>
          postToSyncRoom(env, roomKey, {
            kind: 'SYNC_REQUIRED',
            roomKey,
            reason: params.reason,
            actorUserId: params.actor.id,
            actorUsername: params.actor.username,
            originClientId: params.originClientId,
          })
        ),
      ];

      await Promise.all(tasks);
    } catch {
      // Non-fatal
    }
  };

  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(run());
  } else {
    void run();
  }
}

export async function handleRealtimeRoute(
  request: Request,
  env: Env,
  pathname: string
): Promise<Response | null> {
  if (!pathname.startsWith('/api/realtime/')) {
    return null;
  }

  if (!env.SYNC_ROOM) {
    return jsonResponse({ error: 'Sincronizzazione realtime non configurata.' }, { status: 503 });
  }

  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Metodo non consentito.' }, { status: 405 });
  }

  const auth = await authenticateRequest(request, env);
  if (!auth) {
    return jsonResponse({ error: 'Autenticazione richiesta.' }, { status: 401 });
  }

  const upgrade = request.headers.get('Upgrade');
  if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
    return jsonResponse({ error: 'Connessione WebSocket richiesta.' }, { status: 426 });
  }

  const url = new URL(request.url);
  const clientId = sanitizeClientId(url.searchParams.get('clientId'));

  if (pathname === '/api/realtime/user/ws') {
    const roomKey = `user:${auth.user.id}`;
    const stub = env.SYNC_ROOM.get(env.SYNC_ROOM.idFromName(roomKey));
    const headers = new Headers(request.headers);
    headers.set('X-TF-User-Id', auth.user.id);
    headers.set('X-TF-Username', auth.user.username);
    headers.set('X-TF-Role', 'owner');
    headers.set('X-TF-Room-Key', roomKey);
    headers.set('X-TF-Client-Id', clientId);

    const forwarded = new Request(request.url, {
      method: 'GET',
      headers,
    });
    return stub.fetch(forwarded as unknown as Parameters<typeof stub.fetch>[0]) as unknown as Promise<Response>;
  }

  const projectWsMatch = pathname.match(/^\/api\/realtime\/projects\/([^/]+)\/([^/]+)\/ws$/);
  if (projectWsMatch) {
    const ownerId = decodeURIComponent(projectWsMatch[1]).trim();
    const projectId = decodeURIComponent(projectWsMatch[2]).trim();
    if (!ownerId || !projectId) {
      return jsonResponse({ error: 'Parametri progetto non validi.' }, { status: 400 });
    }

    const role = await resolveProjectRoomRole(env, auth.user.id, ownerId, projectId);
    if (!role) {
      return jsonResponse({ error: 'Accesso al progetto non autorizzato.' }, { status: 403 });
    }

    const roomKey = `project:${ownerId}:${projectId}`;
    const stub = env.SYNC_ROOM.get(env.SYNC_ROOM.idFromName(roomKey));
    const headers = new Headers(request.headers);
    headers.set('X-TF-User-Id', auth.user.id);
    headers.set('X-TF-Username', auth.user.username);
    headers.set('X-TF-Role', role);
    headers.set('X-TF-Room-Key', roomKey);
    headers.set('X-TF-Client-Id', clientId);

    const forwarded = new Request(request.url, {
      method: 'GET',
      headers,
    });
    return stub.fetch(forwarded as unknown as Parameters<typeof stub.fetch>[0]) as unknown as Promise<Response>;
  }

  return null;
}
