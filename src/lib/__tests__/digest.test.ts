import { describe, it, expect } from 'vitest';
import { buildDigest, renderDigest, type NewMoment } from '../digest';

const m = (id: string, taken_at: string, o: Partial<NewMoment> = {}): NewMoment =>
  ({ id, taken_at, place_name: 'Fingal Head', set_id: null, set_title: null, kind: 'photo', ...o });

describe('buildDigest', () => {
  it('is null when nothing is new', () => {
    expect(buildDigest([], [])).toBeNull();
  });

  it('makes one line per set, per loose place and per musing, newest first', () => {
    const d = buildDigest([
      m('a', '2026-11-29T11:00:00+11:00', { set_id: 's1', set_title: 'Fingal Head' }),
      m('b', '2026-11-30T12:00:00+10:00', { set_id: 's1', set_title: 'Fingal Head', kind: 'video' }),
      m('c', '2026-11-29T11:05:00+11:00', { set_id: 's1', set_title: 'Fingal Head' }),
      m('d', '2026-12-01T09:00:00+10:00', { place_name: 'Burleigh Heads' }),
      m('e', '2026-12-01T10:00:00+10:00', { place_name: 'Burleigh Heads' }),
    ], [{ id: 'u1', title: 'On moving', written_at: '2026-11-30T20:00:00+10:00' }])!;
    expect(d.lines.map((l) => [l.text, l.detail, l.path])).toEqual([
      ['Burleigh Heads', '2 photos', '/#m-e'],
      ['On moving', 'musing', '/musings/u1'],
      ['Fingal Head', '2 photos, 1 video', '/sets/s1'],
    ]);
    expect(d.subject).toBe('new on outofbreathed.com: burleigh heads, on moving, fingal head');
  });

  it('shortens the subject past three lines', () => {
    const d = buildDigest(['A', 'B', 'C', 'D', 'E'].map((p, i) => m(p, `2026-12-0${i + 1}T09:00:00+10:00`, { place_name: p })), [])!;
    expect(d.subject).toBe('new on outofbreathed.com: e, d, c and 2 more');
  });
});

describe('renderDigest', () => {
  it('escapes names and includes links and the unsubscribe link', () => {
    const d = buildDigest([m('a', '2026-12-01T09:00:00+10:00', { place_name: 'Tom & <Jerry>' })], [])!;
    const { html, text } = renderDigest(d, 'https://outofbreathed.com', 'Sam', 'https://outofbreathed.com/notify/off?t=x');
    expect(html).toContain('tom &amp; &lt;jerry&gt;');
    expect(html).not.toContain('<jerry>');
    expect(html).toContain('href="https://outofbreathed.com/#m-a"');
    expect(text).toContain('https://outofbreathed.com/notify/off?t=x');
    expect(text.startsWith('hi sam,')).toBe(true);
  });
});
