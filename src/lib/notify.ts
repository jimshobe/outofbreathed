// Email notifications. Signed-in people opt in at /notify; the owner presses [notify] in /manage →
// settings, which emails everything not yet announced to each subscriber through Resend, then marks
// it announced. Unsubscribing needs no sign-in: each email carries a signed link (and a one-click
// List-Unsubscribe header for Gmail and others).
import { env } from 'cloudflare:workers';
import { sign, verify } from './signed';
import { buildDigest, renderDigest, type Digest, type NewMoment, type NewMusing } from './digest';

const FROM = 'outofbreathed.com <jim@outofbreathed.com>';
const UNSUB_YEARS = 5;

export interface Subscriber { id: string; email: string; first_name: string }
export interface Pending { moments: NewMoment[]; musings: NewMusing[]; digest: Digest | null }
export interface LastSend { sent_at: string; recipients: number; moments: number; musings: number; subject: string }

export async function subscribers(): Promise<Subscriber[]> {
  const { results } = await env.DB.prepare('SELECT id, email, first_name FROM users WHERE notify = 1 AND blocked = 0 ORDER BY first_name').all<Subscriber>();
  return results;
}

/** Everything not yet announced. Names come from moments_public, so zoned photos show only their suburb. */
export async function pending(): Promise<Pending> {
  const [m, u] = await env.DB.batch([
    env.DB.prepare(
      `SELECT p.id, p.taken_at, p.place_name, p.set_id, p.kind, s.title AS set_title
       FROM moments_public p JOIN moments m ON m.id = p.id LEFT JOIN sets s ON s.id = p.set_id
       WHERE m.notified = 0 ORDER BY p.taken_at DESC`),
    env.DB.prepare('SELECT id, title, written_at FROM musings WHERE published = 1 AND notified = 0 ORDER BY written_at DESC'),
  ]);
  const moments = m.results as unknown as NewMoment[], musings = u.results as unknown as NewMusing[];
  return { moments, musings, digest: buildDigest(moments, musings) };
}

export async function lastSend(): Promise<LastSend | null> {
  return env.DB.prepare('SELECT sent_at, recipients, moments, musings, subject FROM notifications ORDER BY id DESC LIMIT 1').first<LastSend>();
}

export async function setNotify(uid: string, on: boolean): Promise<void> {
  await env.DB.prepare('UPDATE users SET notify = ? WHERE id = ?').bind(on ? 1 : 0, uid).run();
}

export async function isSubscribed(uid: string): Promise<boolean> {
  return !!(await env.DB.prepare('SELECT notify FROM users WHERE id = ?').bind(uid).first<number>('notify'));
}

export const unsubscribeToken = (uid: string) => sign({ u: uid, p: 'unsub' }, env.SESSION_SECRET, UNSUB_YEARS * 365 * 86400);
export async function readUnsubscribeToken(t: string | null): Promise<string | null> {
  const d = await verify<{ u: string; p: string }>(t, env.SESSION_SECRET);
  return d?.p === 'unsub' && typeof d.u === 'string' ? d.u : null;
}

export class NotifyError extends Error {}

async function markAnnounced(p: Pending, recipients: number) {
  await env.DB.batch([
    env.DB.prepare('UPDATE moments SET notified = 1 WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(p.moments.map((m) => m.id))),
    env.DB.prepare('UPDATE musings SET notified = 1 WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(p.musings.map((u) => u.id))),
    env.DB.prepare('INSERT INTO notifications (recipients, moments, musings, subject) VALUES (?, ?, ?, ?)')
      .bind(recipients, p.moments.length, p.musings.length, p.digest?.subject ?? ''),
  ]);
}

/** Emails everything not yet announced to every subscriber, then marks it announced. */
export async function sendNotifications(origin: string): Promise<{ recipients: number; moments: number; musings: number }> {
  const p = await pending();
  if (!p.digest) throw new NotifyError('nothing new since the last notification');
  const subs = await subscribers();
  if (!subs.length) throw new NotifyError('nobody has asked for emails yet');
  // Trimmed: a key pasted at wrangler's prompt can carry a stray space or line break.
  const key = env.RESEND_API_KEY?.trim();
  if (!key) throw new NotifyError('RESEND_API_KEY is not set (wrangler secret put RESEND_API_KEY)');

  const emails = await Promise.all(subs.map(async (s) => {
    const unsub = `${origin}/notify/off?t=${encodeURIComponent(await unsubscribeToken(s.id))}`;
    const body = renderDigest(p.digest!, origin, s.first_name, unsub);
    return { from: FROM, to: [s.email], subject: p.digest!.subject, html: body.html, text: body.text,
      headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
  }));
  // Resend's batch endpoint takes up to 100 emails per call.
  for (let i = 0; i < emails.length; i += 100) {
    const res = await fetch('https://api.resend.com/emails/batch', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(emails.slice(i, i + 100)),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { message?: string };
      // The key's shape (never the key) helps tell a bad paste from a revoked key.
      console.error('resend refused', res.status, err, { keyStart: key.slice(0, 3), keyLength: key.length, rawLength: env.RESEND_API_KEY.length });
      // Nothing is marked announced, so pressing [notify] again retries (earlier batches would repeat).
      throw new NotifyError(`Resend refused the emails (${res.status}${err.message ? `: ${err.message}` : ''})`);
    }
  }
  await markAnnounced(p, subs.length);
  return { recipients: subs.length, moments: p.moments.length, musings: p.musings.length };
}

/** Marks everything announced without emailing (for things not worth an email). */
export async function skipNotifications(): Promise<void> {
  const p = await pending();
  if (!p.digest) throw new NotifyError('nothing new since the last notification');
  await markAnnounced(p, 0);
}
