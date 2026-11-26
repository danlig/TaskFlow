import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type { D1Database, D1PreparedStatement, D1Result, Fetcher } from '@cloudflare/workers-types';
import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../index.ts';
import type { Env } from '../types.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = readFileSync(resolve(__dirname, '../../migrations/0001_init.sql'), 'utf-8');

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
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...this.params) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName) {
      return (row[colName] as T) ?? null;
    }
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const rows = stmt.all(...this.params) as T[];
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
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...this.params);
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

function createTestEnv(applyMigration = true): { env: Env; sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  if (applyMigration) {
    sqlite.exec(MIGRATION_SQL);
  }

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

  return { env: { DB: db, ASSETS: assets }, sqlite };
}

function extractCookieValue(setCookieHeader: string | null): string | null {
  if (!setCookieHeader) return null;
  const firstPair = setCookieHeader.split(';')[0];
  return firstPair || null;
}

async function apiReq(
  env: Env,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    cookie?: string | null;
    csrf?: boolean;
    origin?: string;
    ip?: string;
  } = {}
): Promise<Response> {
  const method = options.method ?? 'GET';
  const headers = new Headers();
  if (options.csrf !== false && method !== 'GET' && method !== 'HEAD') {
    headers.set('X-TaskFlow-Request', '1');
  }
  if (options.origin) {
    headers.set('Origin', options.origin);
  }
  if (options.cookie) {
    headers.set('Cookie', options.cookie);
  }
  if (options.ip) {
    headers.set('CF-Connecting-IP', options.ip);
  }
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  const req = new Request(`https://taskflow.example.com${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  return worker.fetch(req, env);
}

describe('TaskFlow Worker API', () => {
  let env: Env;

  beforeEach(() => {
    ({ env } = createTestEnv());
  });

  it('auto-initializes schema on an empty D1 database', async () => {
    const { env: emptyEnv } = createTestEnv(false);
    const statusRes = await apiReq(emptyEnv, '/api/auth/status');
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({
      authenticated: false,
      user: null,
      hasUsers: false,
    });

    const regRes = await apiReq(emptyEnv, '/api/auth/register', {
      method: 'POST',
      body: { username: 'firstadmin', password: 'StrongPassword123!' },
    });
    expect(regRes.status).toBe(201);
  });

  it('registers first user as active admin and subsequent users as pending', async () => {
    const status0 = await (await apiReq(env, '/api/auth/status')).json();
    expect(status0).toEqual({ authenticated: false, user: null, hasUsers: false });

    // First user becomes admin & active immediately with session cookie
    const regAdmin = await apiReq(env, '/api/auth/register', {
      method: 'POST',
      body: { username: 'adminUser', password: 'StrongPassword123!' },
    });
    expect(regAdmin.status).toBe(201);
    const adminCookie = extractCookieValue(regAdmin.headers.get('Set-Cookie'));
    expect(adminCookie).toContain('taskflow_session=');
    const adminBody = (await regAdmin.json()) as { pending: boolean; user: { role: string; status: string } };
    expect(adminBody.pending).toBe(false);
    expect(adminBody.user.role).toBe('admin');
    expect(adminBody.user.status).toBe('active');

    // Second user is pending and cannot log in yet
    const regBob = await apiReq(env, '/api/auth/register', {
      method: 'POST',
      body: { username: 'bob', password: 'BobPassword123!' },
    });
    expect(regBob.status).toBe(201);
    expect(regBob.headers.get('Set-Cookie')).toBeNull();
    const bobBody = (await regBob.json()) as { pending: boolean };
    expect(bobBody.pending).toBe(true);

    const bobLoginBefore = await apiReq(env, '/api/auth/login', {
      method: 'POST',
      body: { username: 'bob', password: 'BobPassword123!' },
    });
    expect(bobLoginBefore.status).toBe(403);
    expect(((await bobLoginBefore.json()) as { code: string }).code).toBe('ACCOUNT_PENDING');

    // Admin approves bob
    const usersRes = await apiReq(env, '/api/admin/users', { cookie: adminCookie });
    expect(usersRes.status).toBe(200);
    const usersJson = (await usersRes.json()) as {
      users: Array<{ id: string; username: string; status: string }>;
      pendingCount: number;
    };
    expect(usersJson.pendingCount).toBe(1);
    const bobRecord = usersJson.users.find((u) => u.username === 'bob')!;

    const approveRes = await apiReq(env, `/api/admin/users/${bobRecord.id}/approve`, {
      method: 'POST',
      cookie: adminCookie,
    });
    expect(approveRes.status).toBe(200);

    // Bob can now log in
    const bobLoginAfter = await apiReq(env, '/api/auth/login', {
      method: 'POST',
      body: { username: 'bob', password: 'BobPassword123!' },
    });
    expect(bobLoginAfter.status).toBe(200);
    expect(extractCookieValue(bobLoginAfter.headers.get('Set-Cookie'))).toContain('taskflow_session=');
  });

  it('prevents IDOR across users even with identical project/task IDs (including inbox)', async () => {
    const regA = await apiReq(env, '/api/auth/register', {
      method: 'POST',
      body: { username: 'alice', password: 'AlicePassword123!' },
    });
    const cookieA = extractCookieValue(regA.headers.get('Set-Cookie'));

    await apiReq(env, '/api/auth/register', {
      method: 'POST',
      body: { username: 'bob', password: 'BobPassword123!' },
    });
    const listRes = await apiReq(env, '/api/admin/users', { cookie: cookieA });
    const bobId = ((await listRes.json()) as { users: Array<{ id: string; username: string }> }).users.find(
      (u) => u.username === 'bob'
    )!.id;
    await apiReq(env, `/api/admin/users/${bobId}/approve`, { method: 'POST', cookie: cookieA });
    const loginB = await apiReq(env, '/api/auth/login', {
      method: 'POST',
      body: { username: 'bob', password: 'BobPassword123!' },
    });
    const cookieB = extractCookieValue(loginB.headers.get('Set-Cookie'));

    const now = Date.now();
    // Alice creates Inbox customization + shared-looking task ID
    const pushA = await apiReq(env, '/api/sync/push', {
      method: 'POST',
      cookie: cookieA,
      body: {
        items: [
          {
            entityType: 'project',
            id: 'inbox',
            updatedAt: now,
            data: { name: 'Inbox', color: '#246FE0', isFavorite: true, isInbox: true, viewMode: 'board', order: 0, createdAt: now },
          },
          {
            entityType: 'task',
            id: 'shared-id-1',
            updatedAt: now,
            data: {
              title: 'Alice secret task',
              description: '',
              projectId: 'inbox',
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
              createdAt: now,
            },
          },
        ],
      },
    });
    expect(pushA.status).toBe(200);

    // Bob pulls -> sees nothing from Alice
    const pullB1 = await (await apiReq(env, '/api/sync?since=0', { cookie: cookieB })).json() as {
      tasks: unknown[];
      projects: unknown[];
    };
    expect(pullB1.tasks).toHaveLength(0);
    expect(pullB1.projects).toHaveLength(0);

    // Bob tries to delete or overwrite Alice's 'shared-id-1' using same ID
    await apiReq(env, '/api/sync/push', {
      method: 'POST',
      cookie: cookieB,
      body: {
        items: [
          {
            entityType: 'task',
            id: 'shared-id-1',
            updatedAt: now + 5000,
            deletedAt: now + 5000,
          },
        ],
      },
    });

    // Alice's task is completely untouched
    const pullA = await (await apiReq(env, '/api/sync?since=0', { cookie: cookieA })).json() as {
      tasks: Array<{ id: string; title: string }>;
      projects: Array<{ id: string; viewMode: string }>;
    };
    expect(pullA.tasks).toHaveLength(1);
    expect(pullA.tasks[0].title).toBe('Alice secret task');
    expect(pullA.projects[0].viewMode).toBe('board');
  });

  it('enforces admin authorization, self-protection, password reset, and session revocation', async () => {
    const regAdmin = await apiReq(env, '/api/auth/register', {
      method: 'POST',
      body: { username: 'admin', password: 'AdminPassword123!' },
    });
    const adminCookie = extractCookieValue(regAdmin.headers.get('Set-Cookie'));
    const adminId = ((await regAdmin.json()) as { user: { id: string } }).user.id;

    await apiReq(env, '/api/auth/register', {
      method: 'POST',
      body: { username: 'carol', password: 'CarolPassword123!' },
    });
    const users = ((await (await apiReq(env, '/api/admin/users', { cookie: adminCookie })).json()) as {
      users: Array<{ id: string; username: string }>;
    }).users;
    const carolId = users.find((u) => u.username === 'carol')!.id;

    await apiReq(env, `/api/admin/users/${carolId}/approve`, { method: 'POST', cookie: adminCookie });
    const loginCarol = await apiReq(env, '/api/auth/login', {
      method: 'POST',
      body: { username: 'carol', password: 'CarolPassword123!' },
    });
    const carolCookie = extractCookieValue(loginCarol.headers.get('Set-Cookie'));

    // Non-admin cannot access admin API
    const forbiddenAdmin = await apiReq(env, '/api/admin/users', { cookie: carolCookie });
    expect(forbiddenAdmin.status).toBe(403);

    // Admin cannot suspend or delete self
    const selfPatch = await apiReq(env, `/api/admin/users/${adminId}`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { status: 'suspended' },
    });
    expect(selfPatch.status).toBe(400);

    // Admin resets Carol's password -> invalidates Carol's existing session
    const resetRes = await apiReq(env, `/api/admin/users/${carolId}/reset-password`, {
      method: 'POST',
      cookie: adminCookie,
      body: { temporaryPassword: 'TempPassword999!' },
    });
    expect(resetRes.status).toBe(200);

    const carolOldSessionStatus = await (await apiReq(env, '/api/auth/status', { cookie: carolCookie })).json() as {
      authenticated: boolean;
    };
    expect(carolOldSessionStatus.authenticated).toBe(false);

    // Carol logs in with temporary password -> mustChangePassword is true
    const loginTemp = await apiReq(env, '/api/auth/login', {
      method: 'POST',
      body: { username: 'carol', password: 'TempPassword999!' },
    });
    expect(loginTemp.status).toBe(200);
    const tempCookie = extractCookieValue(loginTemp.headers.get('Set-Cookie'));
    const tempBody = (await loginTemp.json()) as { user: { mustChangePassword: boolean } };
    expect(tempBody.user.mustChangePassword).toBe(true);

    // Carol changes password -> flag clears and cookie rotates
    const changeRes = await apiReq(env, '/api/auth/change-password', {
      method: 'POST',
      cookie: tempCookie,
      body: { currentPassword: 'TempPassword999!', newPassword: 'NewPersonalPassword1!' },
    });
    expect(changeRes.status).toBe(200);
    const rotatedCookie = extractCookieValue(changeRes.headers.get('Set-Cookie'));
    expect(rotatedCookie).not.toBe(tempCookie);

    const oldCookieCheck = await (await apiReq(env, '/api/auth/status', { cookie: tempCookie })).json() as {
      authenticated: boolean;
    };
    expect(oldCookieCheck.authenticated).toBe(false);
  });

  it('enforces CSRF protection and login rate limiting', async () => {
    const noHeader = await apiReq(env, '/api/auth/register', {
      method: 'POST',
      csrf: false,
      body: { username: 'alice', password: 'AlicePassword123!' },
    });
    expect(noHeader.status).toBe(403);

    const badOrigin = await apiReq(env, '/api/auth/register', {
      method: 'POST',
      origin: 'https://evil.example.org',
      body: { username: 'alice', password: 'AlicePassword123!' },
    });
    expect(badOrigin.status).toBe(403);

    await apiReq(env, '/api/auth/register', {
      method: 'POST',
      body: { username: 'alice', password: 'AlicePassword123!' },
    });

    for (let i = 0; i < 5; i++) {
      const fail = await apiReq(env, '/api/auth/login', {
        method: 'POST',
        ip: '198.51.100.1',
        body: { username: 'alice', password: 'WrongPassword!' },
      });
      expect(fail.status).toBe(401);
    }

    const blocked = await apiReq(env, '/api/auth/login', {
      method: 'POST',
      ip: '198.51.100.2',
      body: { username: 'alice', password: 'AlicePassword123!' },
    });
    expect(blocked.status).toBe(429);
  });

  it('supports delta sync cursors, LWW conflict resolution, tombstones, and full replace', async () => {
    const reg = await apiReq(env, '/api/auth/register', {
      method: 'POST',
      body: { username: 'syncer', password: 'SyncerPassword123!' },
    });
    const cookie = extractCookieValue(reg.headers.get('Set-Cookie'));
    const t0 = 1_700_000_000_000;

    const push1 = await apiReq(env, '/api/sync/push', {
      method: 'POST',
      cookie,
      body: {
        items: [
          {
            entityType: 'task',
            id: 't1',
            updatedAt: t0 + 1000,
            data: {
              title: 'Newer title',
              description: '',
              projectId: 'inbox',
              sectionId: null,
              parentId: null,
              priority: 2,
              dueDate: null,
              dueTime: null,
              recurrence: null,
              labelIds: [],
              isCompleted: false,
              completedAt: null,
              order: 0,
              createdAt: t0,
            },
          },
        ],
      },
    });
    const seq1 = ((await push1.json()) as { cursor: number }).cursor;
    expect(seq1).toBe(1);

    // Older write is skipped by LWW
    const pushStale = await apiReq(env, '/api/sync/push', {
      method: 'POST',
      cookie,
      body: {
        items: [
          {
            entityType: 'task',
            id: 't1',
            updatedAt: t0 + 500,
            data: {
              title: 'Stale title',
              description: '',
              projectId: 'inbox',
              sectionId: null,
              parentId: null,
              priority: 4,
              dueDate: null,
              dueTime: null,
              recurrence: null,
              labelIds: [],
              isCompleted: false,
              completedAt: null,
              order: 0,
              createdAt: t0,
            },
          },
        ],
      },
    });
    expect(((await pushStale.json()) as { skipped: number }).skipped).toBe(1);

    // Delete produces tombstone visible to delta pull
    const pushDel = await apiReq(env, '/api/sync/push', {
      method: 'POST',
      cookie,
      body: {
        items: [{ entityType: 'task', id: 't1', updatedAt: t0 + 2000, deletedAt: t0 + 2000 }],
      },
    });
    expect(((await pushDel.json()) as { applied: number }).applied).toBe(1);

    const deltaPull = await (await apiReq(env, `/api/sync?since=${seq1}`, { cookie })).json() as {
      full: boolean;
      tasks: Array<{ id: string; deletedAt: number | null }>;
    };
    expect(deltaPull.full).toBe(false);
    expect(deltaPull.tasks).toHaveLength(1);
    expect(deltaPull.tasks[0].deletedAt).toBe(t0 + 2000);

    // ReplaceAll sets clean snapshot
    const replaceRes = await apiReq(env, '/api/sync/replace', {
      method: 'POST',
      cookie,
      body: {
        items: [
          {
            entityType: 'label',
            id: 'lbl-1',
            updatedAt: t0 + 3000,
            data: { name: 'urgente', color: '#DC4C3E', isFavorite: true, order: 0 },
          },
        ],
      },
    });
    expect(replaceRes.status).toBe(200);

    const fullPull = await (await apiReq(env, '/api/sync?since=0', { cookie })).json() as {
      tasks: unknown[];
      labels: Array<{ id: string; name: string }>;
    };
    expect(fullPull.tasks).toHaveLength(0);
    expect(fullPull.labels).toHaveLength(1);
    expect(fullPull.labels[0].name).toBe('urgente');
  });
});
