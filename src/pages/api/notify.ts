import type { APIRoute } from 'astro';
import { sendNotifications, skipNotifications, NotifyError } from '../../lib/notify';

// Owner-only (middleware): { action: 'send' } emails subscribers everything not yet announced;
// { action: 'skip' } marks it announced without emailing.
export const POST: APIRoute = async ({ request, url }) => {
  const body = (await request.json().catch(() => null)) as { action?: string } | null;
  try {
    if (body?.action === 'send') return Response.json(await sendNotifications(url.origin));
    if (body?.action === 'skip') { await skipNotifications(); return Response.json({ ok: true }); }
    return Response.json({ error: "action must be 'send' or 'skip'" }, { status: 400 });
  } catch (e) {
    if (e instanceof NotifyError) return Response.json({ error: e.message }, { status: 409 });
    throw e;
  }
};
