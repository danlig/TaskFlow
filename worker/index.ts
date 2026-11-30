import type { ExecutionContext, ScheduledController } from '@cloudflare/workers-types';
import { runScheduledPushNotifications } from './pushScheduler.ts';
import { handleAdminRoute } from './routes/admin.ts';
import { handleAuthRoute } from './routes/auth.ts';
import { handlePushRoute } from './routes/push.ts';
import { handleRealtimeRoute } from './routes/realtime.ts';
import { handleSharesRoute } from './routes/shares.ts';
import { handleSyncRoute } from './routes/sync.ts';
import { ensureDatabaseSchema } from './schema.ts';
import { jsonResponse, validateCsrf } from './security.ts';
import type { Env } from './types.ts';

export { SyncRoom } from './realtime/syncRoom.ts';

export async function handleApiRequest(
  request: Request,
  env: Env,
  ctx?: ExecutionContext
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;

  const csrfError = validateCsrf(request);
  if (csrfError) {
    return csrfError;
  }

  try {
    await ensureDatabaseSchema(env.DB);

    const realtimeRes = await handleRealtimeRoute(request, env, pathname);
    if (realtimeRes) return realtimeRes;

    const authRes = await handleAuthRoute(request, env, pathname);
    if (authRes) return authRes;

    const pushRes = await handlePushRoute(request, env, pathname);
    if (pushRes) return pushRes;

    const sharesRes = await handleSharesRoute(request, env, pathname, ctx);
    if (sharesRes) return sharesRes;

    const syncRes = await handleSyncRoute(request, env, pathname, ctx);
    if (syncRes) return syncRes;

    const adminRes = await handleAdminRoute(request, env, pathname);
    if (adminRes) return adminRes;

    return jsonResponse({ error: 'Endpoint API non trovato.' }, { status: 404 });
  } catch (err) {
    console.error('Unhandled API error:', err);
    return jsonResponse({ error: 'Errore interno del server.' }, { status: 500 });
  }
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return handleApiRequest(request, env, ctx);
    }
    if (url.pathname === '/sw.js') {
      const assetRes = await env.ASSETS.fetch(request);
      const headers = new Headers(assetRes.headers);
      headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
      headers.set('Service-Worker-Allowed', '/');
      return new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers,
      });
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    ctx.waitUntil(runScheduledPushNotifications(env));
  },
};
