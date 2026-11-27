import {
  authenticateRequest,
  jsonResponse,
  readJsonBody,
  withRefreshedCookie,
} from '../security.ts';
import type { Env } from '../types.ts';
import { getOrCreateVapidKeys, sendWebPush } from '../webPush.ts';

const MAX_PUSH_BODY_BYTES = 16 * 1024;
const DEFAULT_TIMEZONE = 'Europe/Rome';

interface SubscribeBody {
  endpoint?: unknown;
  keys?: {
    p256dh?: unknown;
    auth?: unknown;
  };
  timezone?: unknown;
}

interface UnsubscribeBody {
  endpoint?: unknown;
}

interface PushSubRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

function normalizeTimezone(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 100) {
    return DEFAULT_TIMEZONE;
  }
  const candidate = raw.trim();
  try {
    Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

function isValidPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string') return false;
  const trimmed = endpoint.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidBase64UrlKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 12 &&
    value.length <= 512 &&
    /^[A-Za-z0-9_-]+={0,2}$/.test(value)
  );
}

export async function handlePushRoute(
  request: Request,
  env: Env,
  pathname: string
): Promise<Response | null> {
  if (pathname === '/api/push/vapid-public-key' && request.method === 'GET') {
    const keys = await getOrCreateVapidKeys(env);
    return jsonResponse({ publicKey: keys.publicKey });
  }

  if (pathname === '/api/push/subscribe' && request.method === 'POST') {
    const auth = await authenticateRequest(request, env);
    if (!auth) {
      return jsonResponse({ error: 'Autenticazione richiesta.' }, { status: 401 });
    }

    const parsed = await readJsonBody<SubscribeBody>(request, MAX_PUSH_BODY_BYTES);
    if (!parsed.ok) return parsed.response;

    const { endpoint, keys, timezone } = parsed.data;
    if (!isValidPushEndpoint(endpoint)) {
      return jsonResponse({ error: 'Endpoint push non valido.' }, { status: 400 });
    }
    if (!keys || !isValidBase64UrlKey(keys.p256dh) || !isValidBase64UrlKey(keys.auth)) {
      return jsonResponse({ error: 'Chiavi crittografiche push non valide.' }, { status: 400 });
    }

    const now = Date.now();
    const tz = normalizeTimezone(timezone);
    const ua = request.headers.get('User-Agent')?.slice(0, 256) ?? null;
    const id = crypto.randomUUID();

    await env.DB.prepare(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, timezone, user_agent, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         user_id = excluded.user_id,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         timezone = excluded.timezone,
         user_agent = excluded.user_agent,
         updated_at = excluded.updated_at`
    )
      .bind(id, auth.user.id, endpoint.trim(), keys.p256dh, keys.auth, tz, ua, now, now)
      .run();

    return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
  }

  if (pathname === '/api/push/subscribe' && request.method === 'DELETE') {
    const auth = await authenticateRequest(request, env);
    if (!auth) {
      return jsonResponse({ error: 'Autenticazione richiesta.' }, { status: 401 });
    }

    const parsed = await readJsonBody<UnsubscribeBody>(request, MAX_PUSH_BODY_BYTES);
    if (!parsed.ok) return parsed.response;

    const endpoint = typeof parsed.data.endpoint === 'string' ? parsed.data.endpoint.trim() : '';
    if (!endpoint) {
      return jsonResponse({ error: 'Endpoint obbligatorio.' }, { status: 400 });
    }

    await env.DB.prepare(
      `DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?`
    )
      .bind(auth.user.id, endpoint)
      .run();

    return withRefreshedCookie(jsonResponse({ ok: true }), auth.refreshedCookie);
  }

  if (pathname === '/api/push/test' && request.method === 'POST') {
    const auth = await authenticateRequest(request, env);
    if (!auth) {
      return jsonResponse({ error: 'Autenticazione richiesta.' }, { status: 401 });
    }

    const subsRes = await env.DB.prepare(
      `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?`
    )
      .bind(auth.user.id)
      .all<PushSubRow>();

    const subs = subsRes.results ?? [];
    if (subs.length === 0) {
      return withRefreshedCookie(
        jsonResponse({ sent: 0, failed: 0, removed: 0 }),
        auth.refreshedCookie
      );
    }

    const vapidKeys = await getOrCreateVapidKeys(env);
    let sent = 0;
    let failed = 0;
    let removed = 0;

    for (const sub of subs) {
      try {
        const res = await sendWebPush(
          sub,
          {
            title: 'Notifica di test · TaskFlow',
            body: 'Le notifiche push PWA sono attive anche in background su questo dispositivo.',
            url: '/?view=today',
            tag: 'taskflow-test',
            renotify: true,
          },
          vapidKeys,
          env.VAPID_SUBJECT
        );
        if (res.ok) {
          sent += 1;
        } else {
          failed += 1;
          if (res.gone) {
            await env.DB.prepare(`DELETE FROM push_subscriptions WHERE id = ?`)
              .bind(sub.id)
              .run();
            removed += 1;
          }
        }
      } catch {
        failed += 1;
      }
    }

    return withRefreshedCookie(
      jsonResponse({ sent, failed, removed }),
      auth.refreshedCookie
    );
  }

  return null;
}
