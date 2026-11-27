import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { D1Database, D1PreparedStatement, D1Result, Fetcher } from '@cloudflare/workers-types';
import { describe, expect, it } from 'vitest';
import worker from '../index.ts';
import type { Env } from '../types.ts';
import {
  base64UrlDecode,
  base64UrlEncode,
  createVapidAuthHeader,
  encryptWebPushPayload,
  getOrCreateVapidKeys,
} from '../webPush.ts';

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
    const row = this.db.prepare(this.sql).get(...this.params) as
      | Record<string, unknown>
      | undefined;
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
    if (this.sql.trimStart().toUpperCase().startsWith('SELECT')) {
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

function createTestEnv(): { env: Env; sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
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

async function apiReq(
  env: Env,
  path: string,
  options: { method?: string; body?: unknown; cookie?: string | null } = {}
): Promise<Response> {
  const method = options.method ?? 'GET';
  const headers = new Headers();
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('X-TaskFlow-Request', '1');
  }
  if (options.cookie) {
    headers.set('Cookie', options.cookie);
  }
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  return worker.fetch(
    new Request(`https://taskflow.example.com${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    }),
    env
  );
}

describe('Web Push cryptography & API routes', () => {
  it('generates and persists VAPID keys and signs valid ES256 VAPID Authorization headers', async () => {
    const { env } = createTestEnv();
    // Ensure schema is initialized via an API hit
    const keyRes = await apiReq(env, '/api/push/vapid-public-key');
    expect(keyRes.status).toBe(200);
    const { publicKey } = (await keyRes.json()) as { publicKey: string };
    expect(publicKey.length).toBeGreaterThan(60);

    // Calling getOrCreateVapidKeys again returns the same persisted keys
    const keys = await getOrCreateVapidKeys(env);
    expect(keys.publicKey).toBe(publicKey);

    const authHeader = await createVapidAuthHeader(
      'https://fcm.googleapis.com/fcm/send/abc',
      'mailto:test@taskflow.app',
      keys
    );
    expect(authHeader.startsWith('vapid t=')).toBe(true);
    const match = /^vapid t=([^,]+), k=([^\s]+)$/.exec(authHeader);
    expect(match).not.toBeNull();
    const jwtParts = match![1].split('.');
    expect(jwtParts).toHaveLength(3);
    expect(match![2]).toBe(publicKey);
  });

  it('encrypts Web Push payloads using RFC 8291 aes128gcm so the subscriber can decrypt them', async () => {
    const uaPair = (await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    )) as CryptoKeyPair;
    const uaPublicRaw = await crypto.subtle.exportKey('raw', uaPair.publicKey);
    const authSecret = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));

    const payloadJson = JSON.stringify({
      title: 'Promemoria attività · TaskFlow',
      body: 'Riunione team (10:30)',
      url: '/?view=today',
    });

    const encrypted = await encryptWebPushPayload(
      payloadJson,
      base64UrlEncode(uaPublicRaw),
      base64UrlEncode(authSecret)
    );

    // Parse RFC 8188 header: salt(16) + rs(4) + idlen(1) + asPublic(65) + ciphertext
    const salt = encrypted.slice(0, 16);
    const rs = new DataView(encrypted.buffer, encrypted.byteOffset + 16, 4).getUint32(0, false);
    const idLen = encrypted[20];
    expect(rs).toBe(4096);
    expect(idLen).toBe(65);
    const asPublicRaw = encrypted.slice(21, 21 + idLen);
    expect(asPublicRaw[0]).toBe(0x04);
    const ciphertext = encrypted.slice(21 + idLen);

    // Decrypt using subscriber private key to verify RFC 8291 interoperability
    const asPublicKey = await crypto.subtle.importKey(
      'raw',
      asPublicRaw,
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      []
    );
    const ecdhSecret = new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: 'ECDH', public: asPublicKey },
        uaPair.privateKey,
        256
      )
    );
    const enc = new TextEncoder();
    const uaPubBytes = new Uint8Array(uaPublicRaw);
    const infoBuf = new Uint8Array(new ArrayBuffer(14 + uaPubBytes.length + asPublicRaw.length));
    infoBuf.set(enc.encode('WebPush: info\0'), 0);
    infoBuf.set(uaPubBytes, 14);
    infoBuf.set(asPublicRaw, 14 + uaPubBytes.length);

    const ecdhHkdf = await crypto.subtle.importKey('raw', ecdhSecret, 'HKDF', false, ['deriveBits']);
    const ikmPrk = await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: authSecret, info: infoBuf },
      ecdhHkdf,
      256
    );
    const prkHkdf = await crypto.subtle.importKey('raw', ikmPrk, 'HKDF', false, ['deriveBits']);
    const cek = await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('Content-Encoding: aes128gcm\0') },
      prkHkdf,
      128
    );
    const nonce = await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('Content-Encoding: nonce\0') },
      prkHkdf,
      96
    );
    const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
    const decryptedPadded = new Uint8Array(
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aesKey, ciphertext)
    );
    expect(decryptedPadded[decryptedPadded.length - 1]).toBe(0x02);
    const decryptedText = new TextDecoder().decode(
      decryptedPadded.slice(0, decryptedPadded.length - 1)
    );
    expect(decryptedText).toBe(payloadJson);
  });

  it('requires authentication and validates push subscription endpoints', async () => {
    const { env, sqlite } = createTestEnv();

    // Unauthenticated subscribe -> 401
    const unauth = await apiReq(env, '/api/push/subscribe', {
      method: 'POST',
      body: {
        endpoint: 'https://push.example.com/sub/1',
        keys: { p256dh: 'AAAAAAAAAAAAAAAA', auth: 'BBBBBBBBBBBBBBBB' },
        timezone: 'Europe/Rome',
      },
    });
    expect(unauth.status).toBe(401);

    // Register first user (auto-active admin)
    const reg = await apiReq(env, '/api/auth/register', {
      method: 'POST',
      body: { username: 'alice', password: 'Password123!' },
    });
    expect(reg.status).toBe(201);
    const cookie = reg.headers.get('Set-Cookie')?.split(';')[0] ?? null;
    expect(cookie).toBeTruthy();

    // Invalid HTTP endpoint -> 400
    const badEndpoint = await apiReq(env, '/api/push/subscribe', {
      method: 'POST',
      cookie,
      body: {
        endpoint: 'http://insecure.example.com/sub',
        keys: { p256dh: 'AAAAAAAAAAAAAAAA', auth: 'BBBBBBBBBBBBBBBB' },
      },
    });
    expect(badEndpoint.status).toBe(400);

    // Valid HTTPS subscription -> 200 and stored in D1
    const okSub = await apiReq(env, '/api/push/subscribe', {
      method: 'POST',
      cookie,
      body: {
        endpoint: 'https://web.push.apple.com/Q123456',
        keys: {
          p256dh: base64UrlEncode(new Uint8Array(65).fill(4)),
          auth: base64UrlEncode(new Uint8Array(16).fill(9)),
        },
        timezone: 'Europe/Rome',
      },
    });
    expect(okSub.status).toBe(200);

    const row = sqlite
      .prepare(`SELECT endpoint, timezone FROM push_subscriptions LIMIT 1`)
      .get() as { endpoint: string; timezone: string } | undefined;
    expect(row).toEqual({
      endpoint: 'https://web.push.apple.com/Q123456',
      timezone: 'Europe/Rome',
    });

    // Unsubscribe -> 200 and removed from D1
    const unsub = await apiReq(env, '/api/push/subscribe', {
      method: 'DELETE',
      cookie,
      body: { endpoint: 'https://web.push.apple.com/Q123456' },
    });
    expect(unsub.status).toBe(200);

    const afterDelete = sqlite
      .prepare(`SELECT COUNT(*) AS cnt FROM push_subscriptions`)
      .get() as { cnt: number };
    expect(afterDelete.cnt).toBe(0);
    expect(base64UrlDecode('AQID')).toEqual(new Uint8Array([1, 2, 3]));
  });
});
