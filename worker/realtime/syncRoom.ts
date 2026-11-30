import { DurableObject } from 'cloudflare:workers';
import type { DurableObjectState } from '@cloudflare/workers-types';
import type { Env, SyncEntityType, SyncPushItem } from '../types.ts';

export type RoomMemberRole = 'owner' | 'editor' | 'viewer';

export interface RoomSocketAttachment {
  userId: string;
  username: string;
  role: RoomMemberRole;
  roomKey: string;
  clientId: string;
}

export interface RoomOnlineUser {
  userId: string;
  username: string;
}

export interface RealtimeBroadcastBody {
  kind: 'ITEMS_PATCH' | 'SYNC_REQUIRED';
  roomKey: string;
  items?: SyncPushItem[];
  reason?: string;
  actorUserId: string;
  actorUsername: string;
  originClientId?: string;
}

const VALID_ENTITY_TYPES = new Set<SyncEntityType>([
  'project',
  'section',
  'task',
  'label',
  'filter',
  'folder',
  'habit',
  'habit_checkin',
]);

const ENTITY_ID_REGEX = /^[a-zA-Z0-9._:-]{1,128}$/;
const MAX_WS_ITEMS = 100;
const MAX_RETAINED_EVENTS = 200;

interface StateRow {
  entity_type: string;
  entity_id: string;
  project_id: string | null;
  project_owner_id: string | null;
  payload_json: string;
  updated_at: number;
  deleted_at: number | null;
  [key: string]: string | number | null | ArrayBuffer;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function sanitizeIncomingItems(
  rawItems: unknown,
  roomKey: string,
  defaultOwnerId: string
): SyncPushItem[] {
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > MAX_WS_ITEMS) {
    return [];
  }

  let roomOwnerId: string | null = null;
  let roomProjectId: string | null = null;
  if (roomKey.startsWith('project:')) {
    const parts = roomKey.split(':');
    if (parts.length >= 3) {
      roomOwnerId = parts[1] ?? null;
      roomProjectId = parts.slice(2).join(':') || null;
    }
  }

  const out: SyncPushItem[] = [];
  for (const raw of rawItems) {
    if (!isRecord(raw)) continue;
    const entityType = raw.entityType;
    if (typeof entityType !== 'string' || !VALID_ENTITY_TYPES.has(entityType as SyncEntityType)) {
      continue;
    }
    if (typeof raw.id !== 'string' || !ENTITY_ID_REGEX.test(raw.id)) continue;
    if (typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt) || raw.updatedAt < 0) {
      continue;
    }

    const isDeleted = raw.deletedAt !== undefined && raw.deletedAt !== null;
    const deletedAt =
      isDeleted && typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt)
        ? Math.floor(raw.deletedAt)
        : null;
    if (isDeleted && deletedAt === null) continue;

    const data = isRecord(raw.data) ? raw.data : undefined;
    if (!isDeleted && !data) continue;

    const projectOwnerId =
      typeof raw.projectOwnerId === 'string' && raw.projectOwnerId.trim()
        ? raw.projectOwnerId.trim()
        : (roomOwnerId ?? defaultOwnerId);

    if (roomProjectId) {
      if (entityType !== 'task' && entityType !== 'section' && entityType !== 'project') {
        continue;
      }
      if (roomOwnerId && projectOwnerId !== roomOwnerId) {
        continue;
      }
      if (!isDeleted && entityType !== 'project') {
        const itemProjId = typeof data?.projectId === 'string' ? data.projectId : null;
        if (itemProjId && itemProjId !== roomProjectId) {
          continue;
        }
      }
      if (entityType === 'project' && raw.id !== roomProjectId) {
        continue;
      }
    }

    out.push({
      entityType: entityType as SyncEntityType,
      id: raw.id,
      updatedAt: Math.floor(raw.updatedAt),
      deletedAt,
      projectOwnerId,
      data,
    });
  }

  return out;
}

/**
 * Cloudflare Durable Object with embedded SQLite storage and WebSocket Hibernation.
 * - One isolated instance per shared project (`project:<ownerId>:<projectId>`)
 *   and one per user (`user:<userId>`) for zero-latency multi-device & collaborative push.
 */
export class SyncRoom extends DurableObject<Env> {
  private initialized = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);

    if (
      typeof WebSocketRequestResponsePair !== 'undefined' &&
      typeof this.ctx.setWebSocketAutoResponse === 'function'
    ) {
      this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    }
  }

  private ensureSqlSchema(): void {
    if (this.initialized) return;
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS room_state (
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        project_id TEXT,
        project_owner_id TEXT,
        payload_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER,
        PRIMARY KEY (entity_type, entity_id)
      );
      CREATE TABLE IF NOT EXISTS room_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        room_key TEXT NOT NULL,
        kind TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        actor_user_id TEXT NOT NULL,
        actor_username TEXT NOT NULL,
        origin_client_id TEXT,
        created_at INTEGER NOT NULL
      );
    `);
    this.initialized = true;
  }

  private getCurrentSeq(): number {
    this.ensureSqlSchema();
    const rows = this.ctx.storage.sql
      .exec<{ seq: number | null }>(`SELECT MAX(seq) AS seq FROM room_events`)
      .toArray();
    return Number(rows[0]?.seq ?? 0);
  }

  private getAttachment(ws: WebSocket): RoomSocketAttachment | null {
    try {
      const raw = (ws as unknown as { deserializeAttachment?: () => unknown }).deserializeAttachment?.() as
        | Partial<RoomSocketAttachment>
        | null
        | undefined;
      if (!raw || typeof raw.userId !== 'string' || typeof raw.roomKey !== 'string') {
        return null;
      }
      return {
        userId: raw.userId,
        username: typeof raw.username === 'string' ? raw.username : 'utente',
        role:
          raw.role === 'owner' || raw.role === 'editor' || raw.role === 'viewer'
            ? raw.role
            : 'viewer',
        roomKey: raw.roomKey,
        clientId: typeof raw.clientId === 'string' ? raw.clientId : '',
      };
    } catch {
      return null;
    }
  }

  private getOnlineUsers(excludeWs?: WebSocket): RoomOnlineUser[] {
    const byUser = new Map<string, string>();
    for (const sock of this.ctx.getWebSockets()) {
      if (excludeWs && (sock as unknown as WebSocket) === excludeWs) continue;
      const att = this.getAttachment(sock as unknown as WebSocket);
      if (att) {
        byUser.set(att.userId, att.username);
      }
    }
    return Array.from(byUser.entries()).map(([userId, username]) => ({ userId, username }));
  }

  private persistItemsAndEvent(
    roomKey: string,
    kind: 'ITEMS_PATCH' | 'SYNC_REQUIRED',
    items: SyncPushItem[],
    reason: string | undefined,
    actorUserId: string,
    actorUsername: string,
    originClientId: string | undefined
  ): number {
    this.ensureSqlSchema();
    const now = Date.now();

    for (const item of items) {
      const projectId =
        item.entityType === 'project'
          ? item.id
          : typeof item.data?.projectId === 'string'
            ? item.data.projectId
            : null;
      const projectOwnerId = item.projectOwnerId ?? null;
      const payloadJson = JSON.stringify(item);

      this.ctx.storage.sql.exec(
        `INSERT INTO room_state (
           entity_type, entity_id, project_id, project_owner_id, payload_json, updated_at, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(entity_type, entity_id) DO UPDATE SET
           project_id = excluded.project_id,
           project_owner_id = excluded.project_owner_id,
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at
         WHERE excluded.updated_at >= room_state.updated_at`,
        item.entityType,
        item.id,
        projectId,
        projectOwnerId,
        payloadJson,
        item.updatedAt,
        item.deletedAt ?? null
      );
    }

    this.ctx.storage.sql.exec(
      `INSERT INTO room_events (
         room_key, kind, payload_json, actor_user_id, actor_username, origin_client_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      roomKey,
      kind,
      JSON.stringify({ items, reason }),
      actorUserId,
      actorUsername,
      originClientId ?? null,
      now
    );

    const seq = this.getCurrentSeq();

    if (seq > MAX_RETAINED_EVENTS && seq % 25 === 0) {
      this.ctx.storage.sql.exec(
        `DELETE FROM room_events WHERE seq <= ?`,
        seq - MAX_RETAINED_EVENTS
      );
    }

    return seq;
  }

  private broadcastMessage(
    payload: Record<string, unknown>,
    options: { excludeWs?: WebSocket; excludeClientId?: string } = {}
  ): number {
    const encoded = JSON.stringify(payload);
    let delivered = 0;

    for (const rawSock of this.ctx.getWebSockets()) {
      const sock = rawSock as unknown as WebSocket;
      if (options.excludeWs && sock === options.excludeWs) continue;
      if (options.excludeClientId) {
        const att = this.getAttachment(sock);
        if (att && att.clientId && att.clientId === options.excludeClientId) {
          continue;
        }
      }
      try {
        sock.send(encoded);
        delivered += 1;
      } catch {
        try {
          sock.close(1011, 'Send failed');
        } catch {
          // Ignore close error
        }
      }
    }

    return delivered;
  }

  private getRecentSnapshotItems(limit = 50): SyncPushItem[] {
    this.ensureSqlSchema();
    const rows = this.ctx.storage.sql
      .exec<StateRow>(
        `SELECT entity_type, entity_id, project_id, project_owner_id, payload_json, updated_at, deleted_at
         FROM room_state
         ORDER BY updated_at DESC
         LIMIT ?`,
        limit
      )
      .toArray();

    const items: SyncPushItem[] = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.payload_json) as SyncPushItem;
        if (parsed && typeof parsed.id === 'string' && typeof parsed.entityType === 'string') {
          items.push(parsed);
        }
      } catch {
        // Ignore malformed row
      }
    }
    return items;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/_internal/broadcast' && request.method === 'POST') {
      let body: RealtimeBroadcastBody;
      try {
        body = (await request.json()) as RealtimeBroadcastBody;
      } catch {
        return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const roomKey = typeof body.roomKey === 'string' ? body.roomKey : '';
      const kind = body.kind === 'SYNC_REQUIRED' ? 'SYNC_REQUIRED' : 'ITEMS_PATCH';
      const items =
        kind === 'ITEMS_PATCH' && Array.isArray(body.items)
          ? sanitizeIncomingItems(body.items, roomKey, body.actorUserId)
          : [];

      if (kind === 'ITEMS_PATCH' && items.length === 0) {
        return new Response(JSON.stringify({ ok: true, delivered: 0, seq: this.getCurrentSeq() }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const seq = this.persistItemsAndEvent(
        roomKey,
        kind,
        items,
        body.reason,
        body.actorUserId,
        body.actorUsername,
        body.originClientId
      );

      const delivered = this.broadcastMessage(
        {
          type: kind,
          roomKey,
          seq,
          items: kind === 'ITEMS_PATCH' ? items : undefined,
          reason: body.reason,
          actor: {
            userId: body.actorUserId,
            username: body.actorUsername,
          },
          originClientId: body.originClientId ?? null,
          ts: Date.now(),
        },
        { excludeClientId: body.originClientId }
      );

      return new Response(JSON.stringify({ ok: true, delivered, seq }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const userId = request.headers.get('X-TF-User-Id') ?? '';
    const username = request.headers.get('X-TF-Username') ?? 'utente';
    const rawRole = request.headers.get('X-TF-Role');
    const role: RoomMemberRole =
      rawRole === 'owner' || rawRole === 'editor' || rawRole === 'viewer' ? rawRole : 'viewer';
    const roomKey = request.headers.get('X-TF-Room-Key') ?? `user:${userId}`;
    const clientId = request.headers.get('X-TF-Client-Id') ?? '';

    if (!userId) {
      return new Response('Missing verified user identity', { status: 401 });
    }

    this.ensureSqlSchema();

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    const tags = [userId];
    if (clientId) tags.push(clientId);
    this.ctx.acceptWebSocket(server, tags);

    const attachment: RoomSocketAttachment = {
      userId,
      username,
      role,
      roomKey,
      clientId,
    };
    (server as unknown as { serializeAttachment: (att: RoomSocketAttachment) => void }).serializeAttachment(
      attachment
    );

    const serverWs = server as unknown as WebSocket;
    const seq = this.getCurrentSeq();
    const onlineUsers = this.getOnlineUsers();
    const snapshot = roomKey.startsWith('project:') ? this.getRecentSnapshotItems(50) : undefined;

    try {
      serverWs.send(
        JSON.stringify({
          type: 'CONNECTED',
          roomKey,
          seq,
          onlineUsers,
          snapshot,
          ts: Date.now(),
        })
      );
    } catch {
      // Ignore send failure on closing socket
    }

    if (roomKey.startsWith('project:')) {
      this.broadcastMessage(
        {
          type: 'PRESENCE',
          roomKey,
          onlineUsers,
          ts: Date.now(),
        },
        { excludeWs: serverWs }
      );
    }

    return new Response(null, { status: 101, webSocket: client }) as unknown as Response;
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const rawText = typeof message === 'string' ? message : new TextDecoder().decode(message);

    if (rawText === 'ping') {
      try {
        ws.send('pong');
      } catch {
        // Ignore
      }
      return;
    }

    let parsed: Record<string, unknown>;
    try {
      const json = JSON.parse(rawText);
      if (!isRecord(json)) return;
      parsed = json;
    } catch {
      return;
    }

    if (parsed.type === 'PING') {
      try {
        ws.send(JSON.stringify({ type: 'PONG', ts: Date.now() }));
      } catch {
        // Ignore
      }
      return;
    }

    const att = this.getAttachment(ws);
    if (!att) {
      try {
        ws.close(1008, 'Missing session attachment');
      } catch {
        // Ignore
      }
      return;
    }

    if (parsed.type === 'UPSERT_ITEMS') {
      if (att.role === 'viewer') {
        try {
          ws.send(
            JSON.stringify({
              type: 'ERROR',
              code: 'READ_ONLY',
              error: 'Permessi di sola lettura su questo progetto.',
            })
          );
        } catch {
          // Ignore
        }
        return;
      }

      const items = sanitizeIncomingItems(parsed.items, att.roomKey, att.userId);
      if (items.length === 0) return;

      const seq = this.persistItemsAndEvent(
        att.roomKey,
        'ITEMS_PATCH',
        items,
        'ws_upsert',
        att.userId,
        att.username,
        att.clientId
      );

      this.broadcastMessage(
        {
          type: 'ITEMS_PATCH',
          roomKey: att.roomKey,
          seq,
          items,
          actor: {
            userId: att.userId,
            username: att.username,
          },
          originClientId: att.clientId || null,
          ts: Date.now(),
        },
        { excludeWs: ws, excludeClientId: att.clientId || undefined }
      );

      try {
        ws.send(
          JSON.stringify({
            type: 'ACK',
            roomKey: att.roomKey,
            seq,
            count: items.length,
            ts: Date.now(),
          })
        );
      } catch {
        // Ignore
      }
    }
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    _wasClean?: boolean
  ): Promise<void> {
    const att = this.getAttachment(ws);
    try {
      ws.close(code || 1000, reason || 'Closed');
    } catch {
      // Already closed
    }
    if (att?.roomKey.startsWith('project:')) {
      const onlineUsers = this.getOnlineUsers(ws);
      this.broadcastMessage(
        {
          type: 'PRESENCE',
          roomKey: att.roomKey,
          onlineUsers,
          ts: Date.now(),
        },
        { excludeWs: ws }
      );
    }
  }

  async webSocketError(ws: WebSocket, _error?: unknown): Promise<void> {
    const att = this.getAttachment(ws);
    try {
      ws.close(1011, 'WebSocket error');
    } catch {
      // Ignore
    }
    if (att?.roomKey.startsWith('project:')) {
      const onlineUsers = this.getOnlineUsers(ws);
      this.broadcastMessage(
        {
          type: 'PRESENCE',
          roomKey: att.roomKey,
          onlineUsers,
          ts: Date.now(),
        },
        { excludeWs: ws }
      );
    }
  }
}
