import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
  DurableObjectId,
  DurableObjectNamespace,
  DurableObjectState,
  DurableObjectStub,
  Fetcher,
} from '@cloudflare/workers-types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import worker, { SyncRoom } from '../index.ts';
import type { Env } from '../types.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL =
  readFileSync(resolve(__dirname, '../../migrations/0001_init.sql'), 'utf-8') +
  '\n' +
  readFileSync(resolve(__dirname, '../../migrations/0002_project_sharing.sql'), 'utf-8');

class MockWebSocket {
  readonly sent: string[] = [];
  closed = false;
  closeCode?: number;
  closeReason?: string;
  private attachment: unknown = null;
  peer: MockWebSocket | null = null;

  send(data: string): void {
    if (this.closed) throw new Error('Socket is closed');
    if (this.peer) {
      this.peer.sent.push(data);
    } else {
      this.sent.push(data);
    }
  }

  close(code = 1000, reason = ''): void {
    this.closed = true;
    this.closeCode = code;
    this.closeReason = reason;
  }

  serializeAttachment(value: unknown): void {
    this.attachment = value;
  }

  deserializeAttachment(): unknown {
    return this.attachment;
  }

  parseMessages<T = Record<string, unknown>>(): T[] {
    return this.sent.map((raw) => JSON.parse(raw) as T);
  }
}

class MockWebSocketPair {
  0: MockWebSocket;
  1: MockWebSocket;

  constructor() {
    const client = new MockWebSocket();
    const server = new MockWebSocket();
    client.peer = server;
    server.peer = client;
    this[0] = client;
    this[1] = server;
  }
}

function createMockDurableObjectState(): { state: DurableObjectState; sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  const sockets = new Set<MockWebSocket>();

  const sql = {
    exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]) {
      const normalized = bindings.map((v) => (v === undefined ? null : (v as SQLInputValue)));
      const trimmed = query.trimStart().toUpperCase();
      if (trimmed.startsWith('SELECT') || trimmed.startsWith('WITH')) {
        const stmt = sqlite.prepare(query);
        const rows = stmt.all(...normalized) as T[];
        return {
          toArray: () => rows,
          one: () => rows[0] ?? null,
        };
      }
      sqlite.exec('BEGIN IMMEDIATE;');
      try {
        // Support multi-statement schema init when no bindings are provided
        if (normalized.length === 0) {
          sqlite.exec(query);
        } else {
          sqlite.prepare(query).run(...normalized);
        }
        sqlite.exec('COMMIT;');
      } catch (err) {
        sqlite.exec('ROLLBACK;');
        throw err;
      }
      return {
        toArray: () => [] as T[],
        one: () => null,
      };
    },
  };

  const state = {
    storage: { sql },
    acceptWebSocket(ws: unknown) {
      sockets.add(ws as MockWebSocket);
    },
    getWebSockets() {
      return Array.from(sockets).filter((s) => !s.closed);
    },
    setWebSocketAutoResponse() {
      // No-op in Node test environment
    },
  } as unknown as DurableObjectState;

  return { state, sqlite };
}

function createMockSyncNamespace(envRef: { env: Env }) {
  const rooms = new Map<string, { room: SyncRoom; sqlite: DatabaseSync; state: DurableObjectState }>();

  const getOrCreate = (name: string) => {
    let entry = rooms.get(name);
    if (!entry) {
      const { state, sqlite } = createMockDurableObjectState();
      const room = new SyncRoom(state, envRef.env);
      entry = { room, sqlite, state };
      rooms.set(name, entry);
    }
    return entry;
  };

  const ns = {
    idFromName(name: string) {
      return { toString: () => name, name } as unknown as DurableObjectId;
    },
    get(id: DurableObjectId) {
      const name = (id as unknown as { name?: string }).name ?? id.toString();
      return {
        fetch(input: Request | string, init?: RequestInit) {
          const req =
            typeof input === 'string'
              ? new Request(input, init)
              : input;
          return getOrCreate(name).room.fetch(req);
        },
      } as unknown as DurableObjectStub;
    },
  } as unknown as DurableObjectNamespace;

  return { ns, rooms, getOrCreate };
}

class SqliteD1Statement {
  private readonly db: DatabaseSync;
  private readonly sql: string;
  private readonly params: SQLInputValue[];

  constructor(db: DatabaseSync, sql: string, params: SQLInputValue[] = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    const normalized = values.map((v) => (v === undefined ? null : (v as SQLInputValue)));
    return new SqliteD1Statement(this.db, this.sql, normalized) as unknown as D1PreparedStatement;
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.params) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName) return (row[colName] as T) ?? null;
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const rows = this.db.prepare(this.sql).all(...this.params) as T[];
    return {
      results: rows,
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: rows.length,
        rows_written: 0,
        last_row_id: 0,
        changed_db: false,
        changes: 0,
      },
    };
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const trimmed = this.sql.trimStart().toUpperCase();
    if (trimmed.startsWith('SELECT')) {
      return this.all<T>();
    }
    const info = this.db.prepare(this.sql).run(...this.params);
    return {
      results: [] as T[],
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: 0,
        rows_written: Number(info.changes),
        last_row_id: Number(info.lastInsertRowid),
        changed_db: Number(info.changes) > 0,
        changes: Number(info.changes),
      },
    };
  }

  async raw<T = unknown[]>(): Promise<T[]> {
    const all = await this.all<Record<string, unknown>>();
    return all.results.map((r) => Object.values(r) as T);
  }
}

function createTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec(MIGRATION_SQL);

  const db = {
    prepare(sql: string) {
      return new SqliteD1Statement(sqlite, sql) as unknown as D1PreparedStatement;
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      sqlite.exec('BEGIN IMMEDIATE;');
      try {
        const results: D1Result<T>[] = [];
        for (const s of statements) {
          results.push(await (s as unknown as SqliteD1Statement).run<T>());
        }
        sqlite.exec('COMMIT;');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK;');
        throw err;
      }
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
    async dump() {
      return new ArrayBuffer(0);
    },
  } as unknown as D1Database;

  const assets = {
    async fetch() {
      return new Response('ASSET_OK', { status: 200 });
    },
  } as unknown as Fetcher;

  const envRef: { env: Env } = { env: null as unknown as Env };
  const doMock = createMockSyncNamespace(envRef);
  envRef.env = { DB: db, ASSETS: assets, SYNC_ROOM: doMock.ns };

  return { env: envRef.env, sqlite, doMock };
}

function extractCookieValue(setCookieHeader: string | null): string | null {
  if (!setCookieHeader) return null;
  return setCookieHeader.split(';')[0] || null;
}

async function apiReq(
  env: Env,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    cookie?: string | null;
    clientId?: string;
    upgradeWs?: boolean;
  } = {}
): Promise<Response> {
  const method = options.method ?? 'GET';
  const headers = new Headers();
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('X-TaskFlow-Request', '1');
  }
  if (options.cookie) headers.set('Cookie', options.cookie);
  if (options.clientId) headers.set('X-TaskFlow-Client-Id', options.clientId);
  if (options.upgradeWs) headers.set('Upgrade', 'websocket');

  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }

  return worker.fetch(new Request(`https://taskflow.test${path}`, { method, headers, body }), env);
}

describe('Durable Object SyncRoom & Realtime Sync', () => {
  const OriginalResponse = globalThis.Response;
  const OriginalWebSocketPair = (globalThis as { WebSocketPair?: unknown }).WebSocketPair;

  beforeAll(() => {
    class TestResponse extends OriginalResponse {
      readonly webSocket?: unknown;
      constructor(body?: BodyInit | null, init?: ResponseInit & { webSocket?: unknown }) {
        if (init?.status === 101) {
          super(null, { ...init, status: 200 });
          Object.defineProperty(this, 'status', { value: 101 });
          this.webSocket = init.webSocket;
        } else {
          super(body, init);
        }
      }
    }
    globalThis.Response = TestResponse as unknown as typeof Response;
    (globalThis as { WebSocketPair?: unknown }).WebSocketPair = MockWebSocketPair;
  });

  afterAll(() => {
    globalThis.Response = OriginalResponse;
    (globalThis as { WebSocketPair?: unknown }).WebSocketPair = OriginalWebSocketPair;
  });

  beforeEach(() => {
    // Clean state handled per test via createTestEnv()
  });

  it('connects two clients to a project room, broadcasts presence & UPSERT_ITEMS, and persists SQLite state with LWW', async () => {
    const { doMock } = createTestEnv();
    const roomKey = 'project:owner-1:proj-1';
    const entry = doMock.getOrCreate(roomKey);

    const reqA = new Request('https://taskflow.test/api/realtime/projects/owner-1/proj-1/ws', {
      headers: {
        Upgrade: 'websocket',
        'X-TF-User-Id': 'owner-1',
        'X-TF-Username': 'alice',
        'X-TF-Role': 'owner',
        'X-TF-Room-Key': roomKey,
        'X-TF-Client-Id': 'tab-a',
      },
    });
    const resA = await entry.room.fetch(reqA);
    expect(resA.status).toBe(101);
    const clientA = (resA as unknown as { webSocket: MockWebSocket }).webSocket;

    const reqB = new Request('https://taskflow.test/api/realtime/projects/owner-1/proj-1/ws', {
      headers: {
        Upgrade: 'websocket',
        'X-TF-User-Id': 'collab-2',
        'X-TF-Username': 'bob',
        'X-TF-Role': 'editor',
        'X-TF-Room-Key': roomKey,
        'X-TF-Client-Id': 'tab-b',
      },
    });
    const resB = await entry.room.fetch(reqB);
    expect(resB.status).toBe(101);
    const clientB = (resB as unknown as { webSocket: MockWebSocket }).webSocket;

    // Client A got CONNECTED then PRESENCE when Bob joined
    const msgsABefore = clientA.parseMessages<{ type: string; onlineUsers?: Array<{ username: string }> }>();
    expect(msgsABefore[0].type).toBe('CONNECTED');
    expect(msgsABefore[1].type).toBe('PRESENCE');
    expect(msgsABefore[1].onlineUsers?.map((u) => u.username).sort()).toEqual(['alice', 'bob']);

    const msgsBBefore = clientB.parseMessages<{ type: string; onlineUsers?: Array<{ username: string }> }>();
    expect(msgsBBefore[0].type).toBe('CONNECTED');
    expect(msgsBBefore[0].onlineUsers?.map((u) => u.username).sort()).toEqual(['alice', 'bob']);

    // Client A moves a Kanban task to in_progress
    const serverWsA = clientA.peer as unknown as WebSocket;
    const now = Date.now();
    await entry.room.webSocketMessage(
      serverWsA,
      JSON.stringify({
        type: 'UPSERT_ITEMS',
        items: [
          {
            entityType: 'task',
            id: 'task-1',
            updatedAt: now + 100,
            projectOwnerId: 'owner-1',
            data: {
              title: 'Design API',
              projectId: 'proj-1',
              kanbanStatus: 'in_progress',
              order: 0,
            },
          },
        ],
      })
    );

    const msgsAAfter = clientA.parseMessages<{ type: string; count?: number }>();
    expect(msgsAAfter[msgsAAfter.length - 1].type).toBe('ACK');
    expect(msgsAAfter[msgsAAfter.length - 1].count).toBe(1);

    const msgsBAfter = clientB.parseMessages<{
      type: string;
      items?: Array<{ id: string; data?: { kanbanStatus?: string } }>;
      actor?: { username: string };
    }>();
    const patchMsg = msgsBAfter[msgsBAfter.length - 1];
    expect(patchMsg.type).toBe('ITEMS_PATCH');
    expect(patchMsg.actor?.username).toBe('alice');
    expect(patchMsg.items?.[0].id).toBe('task-1');
    expect(patchMsg.items?.[0].data?.kanbanStatus).toBe('in_progress');

    // Older stale timestamp does not overwrite newer SQLite state (LWW)
    await entry.room.webSocketMessage(
      serverWsA,
      JSON.stringify({
        type: 'UPSERT_ITEMS',
        items: [
          {
            entityType: 'task',
            id: 'task-1',
            updatedAt: now - 500,
            projectOwnerId: 'owner-1',
            data: {
              title: 'Stale Title',
              projectId: 'proj-1',
              kanbanStatus: 'todo',
              order: 0,
            },
          },
        ],
      })
    );

    const row = entry.sqlite
      .prepare(`SELECT payload_json, updated_at FROM room_state WHERE entity_type = 'task' AND entity_id = 'task-1'`)
      .get() as { payload_json: string; updated_at: number };
    expect(row.updated_at).toBe(now + 100);
    expect(JSON.parse(row.payload_json).data.kanbanStatus).toBe('in_progress');
  });

  it('rejects UPSERT_ITEMS from viewer role and isolates items to the room project/owner', async () => {
    const { doMock } = createTestEnv();
    const roomKey = 'project:owner-1:proj-1';
    const entry = doMock.getOrCreate(roomKey);

    const resOwner = await entry.room.fetch(
      new Request('https://taskflow.test/ws', {
        headers: {
          Upgrade: 'websocket',
          'X-TF-User-Id': 'owner-1',
          'X-TF-Username': 'alice',
          'X-TF-Role': 'owner',
          'X-TF-Room-Key': roomKey,
          'X-TF-Client-Id': 'tab-owner',
        },
      })
    );
    const clientOwner = (resOwner as unknown as { webSocket: MockWebSocket }).webSocket;

    const resViewer = await entry.room.fetch(
      new Request('https://taskflow.test/ws', {
        headers: {
          Upgrade: 'websocket',
          'X-TF-User-Id': 'viewer-1',
          'X-TF-Username': 'carol',
          'X-TF-Role': 'viewer',
          'X-TF-Room-Key': roomKey,
          'X-TF-Client-Id': 'tab-viewer',
        },
      })
    );
    const clientViewer = (resViewer as unknown as { webSocket: MockWebSocket }).webSocket;

    const initialOwnerMsgCount = clientOwner.sent.length;
    await entry.room.webSocketMessage(
      clientViewer.peer as unknown as WebSocket,
      JSON.stringify({
        type: 'UPSERT_ITEMS',
        items: [
          {
            entityType: 'task',
            id: 'task-illegal',
            updatedAt: Date.now(),
            data: { title: 'Nope', projectId: 'proj-1' },
          },
        ],
      })
    );

    const viewerMsgs = clientViewer.parseMessages<{ type: string; code?: string }>();
    expect(viewerMsgs[viewerMsgs.length - 1]).toMatchObject({ type: 'ERROR', code: 'READ_ONLY' });
    expect(clientOwner.sent.length).toBe(initialOwnerMsgCount);

    // Owner tries pushing an item belonging to a different project -> ignored by room isolation
    await entry.room.webSocketMessage(
      clientOwner.peer as unknown as WebSocket,
      JSON.stringify({
        type: 'UPSERT_ITEMS',
        items: [
          {
            entityType: 'task',
            id: 'task-other-proj',
            updatedAt: Date.now(),
            projectOwnerId: 'owner-1',
            data: { title: 'Wrong project', projectId: 'proj-OTHER' },
          },
        ],
      })
    );
    const foreignRow = entry.sqlite
      .prepare(`SELECT 1 FROM room_state WHERE entity_id = 'task-other-proj'`)
      .get();
    expect(foreignRow).toBeUndefined();
  });

  it('enforces auth & permissions on /api/realtime/* and fans out POST /api/sync/push to project & collaborator rooms', async () => {
    const { env, doMock } = createTestEnv();

    // Register Alice (admin) and Bob (pending -> approved) and Charlie (outsider)
    const regA = await apiReq(env, '/api/auth/register', {
      method: 'POST',
      body: { username: 'alice', password: 'AlicePassword123!' },
    });
    const cookieA = extractCookieValue(regA.headers.get('Set-Cookie'));

    await apiReq(env, '/api/auth/register', {
      method: 'POST',
      body: { username: 'bob', password: 'BobPassword123!' },
    });
    await apiReq(env, '/api/auth/register', {
      method: 'POST',
      body: { username: 'charlie', password: 'CharliePassword123!' },
    });

    const users = ((await (await apiReq(env, '/api/admin/users', { cookie: cookieA })).json()) as {
      users: Array<{ id: string; username: string }>;
    }).users;
    const aliceId = users.find((u) => u.username === 'alice')!.id;
    const bobId = users.find((u) => u.username === 'bob')!.id;
    const charlieId = users.find((u) => u.username === 'charlie')!.id;

    await apiReq(env, `/api/admin/users/${bobId}/approve`, { method: 'POST', cookie: cookieA });
    await apiReq(env, `/api/admin/users/${charlieId}/approve`, { method: 'POST', cookie: cookieA });

    const loginB = await apiReq(env, '/api/auth/login', {
      method: 'POST',
      body: { username: 'bob', password: 'BobPassword123!' },
    });
    const cookieB = extractCookieValue(loginB.headers.get('Set-Cookie'));

    const loginC = await apiReq(env, '/api/auth/login', {
      method: 'POST',
      body: { username: 'charlie', password: 'CharliePassword123!' },
    });
    const cookieC = extractCookieValue(loginC.headers.get('Set-Cookie'));

    // Create project & share with Bob
    const now = Date.now();
    await apiReq(env, '/api/sync/push', {
      method: 'POST',
      cookie: cookieA,
      body: {
        items: [
          {
            entityType: 'project',
            id: 'proj-team',
            updatedAt: now,
            data: {
              name: 'Team Board',
              color: '#DC4C3E',
              isFavorite: false,
              isInbox: false,
              viewMode: 'workflow',
              order: 0,
              createdAt: now,
            },
          },
        ],
      },
    });
    await apiReq(env, '/api/projects/proj-team/shares', {
      method: 'POST',
      cookie: cookieA,
      body: { username: 'bob', role: 'editor' },
    });

    // Unauthenticated WS upgrade -> 401
    const unauthWs = await apiReq(env, `/api/realtime/projects/${aliceId}/proj-team/ws`, {
      upgradeWs: true,
    });
    expect(unauthWs.status).toBe(401);

    // Charlie (non-member) WS upgrade -> 403
    const outsiderWs = await apiReq(env, `/api/realtime/projects/${aliceId}/proj-team/ws`, {
      cookie: cookieC,
      upgradeWs: true,
    });
    expect(outsiderWs.status).toBe(403);

    // Connect Alice (origin tab-a), Alice's phone (tab-a-phone), Bob in project room, and Bob's user room
    const wsA1Res = await apiReq(
      env,
      `/api/realtime/projects/${aliceId}/proj-team/ws?clientId=tab-a`,
      { cookie: cookieA, upgradeWs: true }
    );
    expect(wsA1Res.status).toBe(101);
    const sockA1 = (wsA1Res as unknown as { webSocket: MockWebSocket }).webSocket;

    const wsA2Res = await apiReq(env, `/api/realtime/user/ws?clientId=tab-a-phone`, {
      cookie: cookieA,
      upgradeWs: true,
    });
    expect(wsA2Res.status).toBe(101);
    const sockA2 = (wsA2Res as unknown as { webSocket: MockWebSocket }).webSocket;

    const wsBProjRes = await apiReq(
      env,
      `/api/realtime/projects/${aliceId}/proj-team/ws?clientId=tab-b`,
      { cookie: cookieB, upgradeWs: true }
    );
    expect(wsBProjRes.status).toBe(101);
    const sockBProj = (wsBProjRes as unknown as { webSocket: MockWebSocket }).webSocket;

    const wsBUserRes = await apiReq(env, `/api/realtime/user/ws?clientId=tab-b-user`, {
      cookie: cookieB,
      upgradeWs: true,
    });
    expect(wsBUserRes.status).toBe(101);
    const sockBUser = (wsBUserRes as unknown as { webSocket: MockWebSocket }).webSocket;

    const a1Before = sockA1.sent.length;
    const a2Before = sockA2.sent.length;
    const bProjBefore = sockBProj.sent.length;
    const bUserBefore = sockBUser.sent.length;

    // Alice pushes a task from tab-a via HTTP /api/sync/push
    const pushRes = await apiReq(env, '/api/sync/push', {
      method: 'POST',
      cookie: cookieA,
      clientId: 'tab-a',
      body: {
        items: [
          {
            entityType: 'task',
            id: 'task-live-1',
            updatedAt: now + 500,
            data: {
              title: 'Ship Durable Objects',
              description: '',
              projectId: 'proj-team',
              sectionId: null,
              parentId: null,
              priority: 1,
              dueDate: null,
              dueTime: null,
              recurrence: null,
              labelIds: [],
              isCompleted: false,
              completedAt: null,
              order: 0,
              kanbanStatus: 'in_progress',
              createdAt: now + 500,
            },
          },
        ],
      },
    });
    expect(pushRes.status).toBe(200);

    // Give background broadcast promises a microtask tick
    await new Promise((r) => setTimeout(r, 20));

    // Origin tab-a should NOT receive echo; Alice's phone, Bob's project room, and Bob's user room SHOULD receive ITEMS_PATCH
    expect(sockA1.sent.length).toBe(a1Before);
    expect(sockA2.sent.length).toBe(a2Before + 1);
    expect(sockBProj.sent.length).toBe(bProjBefore + 1);
    expect(sockBUser.sent.length).toBe(bUserBefore + 1);

    const bProjMsg = JSON.parse(sockBProj.sent[sockBProj.sent.length - 1]) as {
      type: string;
      items: Array<{ id: string }>;
    };
    expect(bProjMsg.type).toBe('ITEMS_PATCH');
    expect(bProjMsg.items[0].id).toBe('task-live-1');
    expect(doMock.rooms.has(`project:${aliceId}:proj-team`)).toBe(true);
  });

  it('syncs Pomodoro timer state across logged-in devices via D1 pull/push and UserRoom WebSocket', async () => {
    const { env } = createTestEnv();

    const reg = await apiReq(env, '/api/auth/register', {
      method: 'POST',
      body: { username: 'alice', password: 'AlicePassword123!' },
    });
    const cookie = extractCookieValue(reg.headers.get('Set-Cookie'));

    const wsPhoneRes = await apiReq(env, '/api/realtime/user/ws?clientId=phone-1', {
      cookie,
      upgradeWs: true,
    });
    expect(wsPhoneRes.status).toBe(101);
    const sockPhone = (wsPhoneRes as unknown as { webSocket: MockWebSocket }).webSocket;
    const phoneMsgsBefore = sockPhone.sent.length;

    const now = Date.now();
    const endTimeMs = now + 25 * 60 * 1000;
    const pushRes = await apiReq(env, '/api/sync/push', {
      method: 'POST',
      cookie,
      clientId: 'desktop-1',
      body: {
        items: [
          {
            entityType: 'pomodoro',
            id: 'default',
            updatedAt: now,
            data: {
              phase: 'focus',
              secondsLeft: 1500,
              endTimeMs,
              isRunning: true,
              taskId: 'task-focus-1',
              habitId: null,
              completedPomodoros: 2,
              sessionMinutes: 25,
              durations: { focus: 25, shortBreak: 5, longBreak: 15 },
              controllerClientId: 'desktop-1',
            },
          },
        ],
      },
    });
    expect(pushRes.status).toBe(200);

    await new Promise((r) => setTimeout(r, 20));

    // Phone receives instant ITEMS_PATCH via UserRoom WebSocket
    expect(sockPhone.sent.length).toBe(phoneMsgsBefore + 1);
    const patchMsg = JSON.parse(sockPhone.sent[sockPhone.sent.length - 1]) as {
      type: string;
      items: Array<{
        entityType: string;
        id: string;
        data: { isRunning: boolean; endTimeMs: number; taskId: string | null; completedPomodoros: number };
      }>;
    };
    expect(patchMsg.type).toBe('ITEMS_PATCH');
    expect(patchMsg.items[0].entityType).toBe('pomodoro');
    expect(patchMsg.items[0].data.isRunning).toBe(true);
    expect(patchMsg.items[0].data.endTimeMs).toBe(endTimeMs);
    expect(patchMsg.items[0].data.taskId).toBe('task-focus-1');
    expect(patchMsg.items[0].data.completedPomodoros).toBe(2);

    // A newly logged-in tablet pulling full state from D1 gets the exact active Pomodoro
    const pullRes = await apiReq(env, '/api/sync?since=0', { cookie });
    expect(pullRes.status).toBe(200);
    const pullData = (await pullRes.json()) as {
      pomodoro: {
        id: string;
        phase: string;
        secondsLeft: number;
        endTimeMs: number | null;
        isRunning: boolean;
        taskId: string | null;
        completedPomodoros: number;
        durations: { focus: number; shortBreak: number; longBreak: number };
      } | null;
    };
    expect(pullData.pomodoro).toMatchObject({
      id: 'default',
      phase: 'focus',
      secondsLeft: 1500,
      endTimeMs,
      isRunning: true,
      taskId: 'task-focus-1',
      completedPomodoros: 2,
      durations: { focus: 25, shortBreak: 5, longBreak: 15 },
    });

    // Older stale timestamp does not overwrite newer Pomodoro state
    const staleRes = await apiReq(env, '/api/sync/push', {
      method: 'POST',
      cookie,
      clientId: 'tablet-old',
      body: {
        items: [
          {
            entityType: 'pomodoro',
            id: 'default',
            updatedAt: now - 5000,
            data: {
              phase: 'shortBreak',
              secondsLeft: 300,
              endTimeMs: null,
              isRunning: false,
              taskId: null,
              habitId: null,
              completedPomodoros: 0,
              sessionMinutes: 25,
              durations: { focus: 25, shortBreak: 5, longBreak: 15 },
            },
          },
        ],
      },
    });
    expect(staleRes.status).toBe(200);
    const staleJson = (await staleRes.json()) as { applied: number; skipped: number };
    expect(staleJson.applied).toBe(0);
    expect(staleJson.skipped).toBe(1);
  });
});
