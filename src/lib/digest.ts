// The "new on outofbreathed.com" email: what's new, grouped the way the timeline groups it (a set is one
// line, loose photos one line per place, each musing a line), newest first. Pure, so it's unit-tested.

export interface NewMoment { id: string; taken_at: string; place_name: string | null; set_id: string | null; set_title: string | null; kind: 'photo' | 'video' }
export interface NewMusing { id: string; title: string; written_at: string }
export interface DigestLine { text: string; detail: string; path: string; at: string }
export interface Digest { subject: string; lines: DigestLine[] }

const count = (photos: number, videos: number) =>
  [photos && `${photos} photo${photos > 1 ? 's' : ''}`, videos && `${videos} video${videos > 1 ? 's' : ''}`].filter(Boolean).join(', ');

export function buildDigest(moments: NewMoment[], musings: NewMusing[]): Digest | null {
  type Group = { text: string; path: string; at: string; photos: number; videos: number };
  const groups = new Map<string, Group>();
  for (const m of moments) {
    const key = m.set_id ? `s:${m.set_id}` : `p:${m.place_name ?? ''}`;
    let g = groups.get(key);
    if (!g) {
      g = m.set_id
        ? { text: m.set_title || 'untitled set', path: `/sets/${m.set_id}`, at: m.taken_at, photos: 0, videos: 0 }
        : { text: m.place_name || 'photos', path: `/#m-${m.id}`, at: m.taken_at, photos: 0, videos: 0 };
      groups.set(key, g);
    }
    if (m.kind === 'video') g.videos++; else g.photos++;
    if (m.taken_at > g.at) { g.at = m.taken_at; if (!m.set_id) g.path = `/#m-${m.id}`; }
  }
  const lines: DigestLine[] = [
    ...[...groups.values()].map((g) => ({ text: g.text, detail: count(g.photos, g.videos), path: g.path, at: g.at })),
    ...musings.map((u) => ({ text: u.title || 'untitled', detail: 'musing', path: `/musings/${u.id}`, at: u.written_at })),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  if (!lines.length) return null;
  const names = lines.slice(0, 3).map((l) => l.text.toLowerCase());
  const subject = `new on outofbreathed.com: ${names.join(', ')}${lines.length > 3 ? ` and ${lines.length - 3} more` : ''}`;
  return { subject, lines };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** HTML and plain-text bodies for one recipient (each has their own unsubscribe link). */
export function renderDigest(d: Digest, origin: string, name: string, unsubscribeUrl: string): { html: string; text: string } {
  const greet = `hi ${name.toLowerCase()}, there's something new on outofbreathed.com:`;
  const text = [greet, '', ...d.lines.map((l) => `- ${l.text.toLowerCase()} (${l.detail})\n  ${origin}${l.path}`), '',
    `${origin}/`, '', `stop these emails: ${unsubscribeUrl}`].join('\n');
  const mono = "font-family:ui-monospace,'SF Mono',Menlo,Consolas,monospace";
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#000;color:#f2f2f2;${mono};font-size:14px;line-height:1.6">
<p style="margin:0 0 16px">${esc(greet)}</p>
${d.lines.map((l) => `<p style="margin:0 0 8px">&gt; <a href="${esc(origin + l.path)}" style="color:#f2f2f2">${esc(l.text.toLowerCase())}</a> <span style="color:#7a7a7a">${esc(l.detail)}</span></p>`).join('\n')}
<p style="margin:20px 0 0"><a href="${esc(origin)}/" style="color:#f2f2f2">outofbreathed.com</a></p>
<p style="margin:28px 0 0;color:#7a7a7a;font-size:12px">you asked for these when you signed in. <a href="${esc(unsubscribeUrl)}" style="color:#7a7a7a">stop these emails</a></p>
</body></html>`;
  return { html, text };
}
