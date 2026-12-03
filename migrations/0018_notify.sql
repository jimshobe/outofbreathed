-- Email notifications: signed-in people opt in (users.notify); the owner presses [notify] in /manage,
-- which emails everything not yet announced (moments.notified, musings.notified) and logs the send.
ALTER TABLE users ADD COLUMN notify INTEGER NOT NULL DEFAULT 0;
ALTER TABLE moments ADD COLUMN notified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE musings ADD COLUMN notified INTEGER NOT NULL DEFAULT 0;
CREATE INDEX moments_unnotified ON moments (taken_at) WHERE notified = 0;

CREATE TABLE notifications (
  id          INTEGER PRIMARY KEY,
  sent_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  recipients  INTEGER NOT NULL,                 -- 0 when the owner marked things announced without sending
  moments     INTEGER NOT NULL,
  musings     INTEGER NOT NULL,
  subject     TEXT NOT NULL
);
