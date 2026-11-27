import type { Env } from './types.ts';

export interface VapidKeys {
  publicKey: string;
  privateJwk: string;
}

export interface WebPushSubscriptionRecord {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  timezone: string;
}

export interface WebPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  icon?: string;
  badge?: string;
  renotify?: boolean;
  data?: Record<string, unknown>;
}

export interface WebPushSendResult {
  ok: boolean;
  status: number;
  gone: boolean;
}

const DEFAULT_VAPID_SUBJECT = 'mailto:noreply@taskflow.app';
const textEncoder = new TextEncoder();

function utf8(text: string): Uint8Array<ArrayBuffer> {
  const encoded = textEncoder.encode(text);
  const buffer = new ArrayBuffer(encoded.byteLength);
  const out = new Uint8Array(buffer);
  out.set(encoded);
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const part of parts) {
    total += part.byteLength;
  }
  const buffer = new ArrayBuffer(total);
  const out = new Uint8Array(buffer);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

export function base64UrlEncode(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (input.length % 4)) % 4);
  const base64 = (input + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

export async function getOrCreateVapidKeys(env: Env): Promise<VapidKeys> {
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_JWK) {
    return {
      publicKey: env.VAPID_PUBLIC_KEY,
      privateJwk: env.VAPID_PRIVATE_JWK,
    };
  }

  const existing = await env.DB.prepare(
    `SELECT public_key, private_jwk FROM push_vapid_keys WHERE id = 'default' LIMIT 1`
  ).first<{ public_key: string; private_jwk: string }>();

  if (existing) {
    return {
      publicKey: existing.public_key,
      privateJwk: existing.private_jwk,
    };
  }

  const keyPair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;

  const rawPublic = (await crypto.subtle.exportKey('raw', keyPair.publicKey)) as ArrayBuffer;
  const jwkPrivate = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
  const publicKey = base64UrlEncode(rawPublic);
  const privateJwk = JSON.stringify(jwkPrivate);

  await env.DB.prepare(
    `INSERT OR IGNORE INTO push_vapid_keys (id, public_key, private_jwk, created_at)
     VALUES ('default', ?, ?, ?)`
  )
    .bind(publicKey, privateJwk, Date.now())
    .run();

  const stored = await env.DB.prepare(
    `SELECT public_key, private_jwk FROM push_vapid_keys WHERE id = 'default' LIMIT 1`
  ).first<{ public_key: string; private_jwk: string }>();

  return {
    publicKey: stored?.public_key ?? publicKey,
    privateJwk: stored?.private_jwk ?? privateJwk,
  };
}

export async function createVapidAuthHeader(
  endpoint: string,
  subject: string | undefined,
  vapidKeys: VapidKeys
): Promise<string> {
  const audience = new URL(endpoint).origin;
  const headerB64 = base64UrlEncode(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = base64UrlEncode(
    utf8(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 12 * 3600,
        sub: subject?.trim() || DEFAULT_VAPID_SUBJECT,
      })
    )
  );
  const unsignedToken = `${headerB64}.${payloadB64}`;

  const privateKey = await crypto.subtle.importKey(
    'jwk',
    JSON.parse(vapidKeys.privateJwk) as JsonWebKey,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  // Web Crypto returns raw IEEE P1363 (r || s, 64 bytes) which JWS ES256 expects
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    utf8(unsignedToken)
  );

  const jwt = `${unsignedToken}.${base64UrlEncode(signature)}`;
  return `vapid t=${jwt}, k=${vapidKeys.publicKey}`;
}

/**
 * Encrypts a Web Push payload according to RFC 8291 (aes128gcm content encoding).
 */
export async function encryptWebPushPayload(
  plaintext: string,
  p256dhB64: string,
  authB64: string
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublicRaw = base64UrlDecode(p256dhB64);
  const authSecret = base64UrlDecode(authB64);

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicRaw,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );

  const asKeyPair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )) as CryptoKeyPair;

  const asPublicRaw = new Uint8Array(
    (await crypto.subtle.exportKey('raw', asKeyPair.publicKey)) as ArrayBuffer
  );

  // @cloudflare/workers-types types ECDH `public` as `$public`, while Web Crypto expects `public` at runtime
  const ecdhParams = {
    name: 'ECDH',
    public: uaPublicKey,
  } as unknown as Parameters<SubtleCrypto['deriveBits']>[0];

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(ecdhParams, asKeyPair.privateKey, 256)
  );

  const ecdhHkdfKey = await crypto.subtle.importKey('raw', ecdhSecret, 'HKDF', false, [
    'deriveBits',
  ]);
  const keyInfo = concatBytes(utf8('WebPush: info\0'), uaPublicRaw, asPublicRaw);
  const ikmPrk = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: authSecret,
        info: keyInfo,
      },
      ecdhHkdfKey,
      256
    )
  );

  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const prkHkdfKey = await crypto.subtle.importKey('raw', ikmPrk, 'HKDF', false, [
    'deriveBits',
  ]);

  const cekBits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt,
      info: utf8('Content-Encoding: aes128gcm\0'),
    },
    prkHkdfKey,
    128
  );

  const nonceBits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt,
      info: utf8('Content-Encoding: nonce\0'),
    },
    prkHkdfKey,
    96
  );

  const aesKey = await crypto.subtle.importKey('raw', cekBits, 'AES-GCM', false, [
    'encrypt',
  ]);

  // RFC 8188 final record delimiter byte 0x02
  const paddedPlaintext = concatBytes(utf8(plaintext), new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonceBits },
      aesKey,
      paddedPlaintext
    )
  );

  const recordSize = new Uint8Array(new ArrayBuffer(4));
  new DataView(recordSize.buffer).setUint32(0, 4096, false);
  const keyIdLen = new Uint8Array([asPublicRaw.byteLength]);

  return concatBytes(salt, recordSize, keyIdLen, asPublicRaw, ciphertext);
}

export async function sendWebPush(
  sub: Pick<WebPushSubscriptionRecord, 'endpoint' | 'p256dh' | 'auth'>,
  payload: WebPushPayload,
  vapidKeys: VapidKeys,
  subject?: string
): Promise<WebPushSendResult> {
  const encryptedBody = await encryptWebPushPayload(
    JSON.stringify(payload),
    sub.p256dh,
    sub.auth
  );
  const authorization = await createVapidAuthHeader(sub.endpoint, subject, vapidKeys);

  const response = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '3600',
      Urgency: 'high',
    },
    body: encryptedBody,
  });

  return {
    ok: response.ok,
    status: response.status,
    gone: response.status === 404 || response.status === 410,
  };
}
