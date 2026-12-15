-- Screenshot metadata and jobs are additive. No existing links are backfilled.
CREATE TABLE link_screenshots (
  link_id TEXT PRIMARY KEY NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  generation_id TEXT NOT NULL,
  target_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'idle'
    CHECK (status IN ('idle', 'queued', 'running', 'ready', 'failed', 'blocked')),
  current_job_id TEXT,
  object_key TEXT,
  object_etag TEXT,
  content_type TEXT CHECK (content_type IS NULL OR content_type = 'image/jpeg'),
  size_bytes INTEGER CHECK (size_bytes IS NULL OR size_bytes BETWEEN 0 AND 2097152),
  width INTEGER CHECK (width IS NULL OR width > 0),
  height INTEGER CHECK (height IS NULL OR height > 0),
  captured_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  last_error_code TEXT,
  next_retry_at INTEGER,
  CHECK ((object_key IS NULL) = (content_type IS NULL)),
  CHECK ((object_key IS NULL) = (size_bytes IS NULL))
);

CREATE INDEX link_screenshots_status_updated
  ON link_screenshots (status, updated_at, link_id);
CREATE INDEX link_screenshots_current_job
  ON link_screenshots (current_job_id)
  WHERE current_job_id IS NOT NULL;

CREATE UNIQUE INDEX link_screenshots_object
  ON link_screenshots (object_key) WHERE object_key IS NOT NULL;

CREATE TABLE screenshot_jobs (
  id TEXT PRIMARY KEY NOT NULL,
  link_id TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  generation_id TEXT NOT NULL,
  target_hash TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('manual', 'create', 'destination_changed')),
  status TEXT NOT NULL
    CHECK (status IN ('pending_dispatch', 'queued', 'running', 'retry_wait', 'succeeded', 'failed', 'cancelled')),
  settings_epoch TEXT NOT NULL DEFAULT '',
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 3),
  available_at INTEGER NOT NULL DEFAULT (unixepoch()),
  queued_at INTEGER,
  lease_token TEXT,
  lease_expires_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  completed_at INTEGER,
  last_error_code TEXT,
  CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL))
);

CREATE UNIQUE INDEX screenshot_jobs_one_active_per_link
  ON screenshot_jobs (link_id)
  WHERE status IN ('pending_dispatch', 'queued', 'running', 'retry_wait');
CREATE INDEX screenshot_jobs_active_age
  ON screenshot_jobs (status, created_at, id)
  WHERE status IN ('pending_dispatch', 'queued', 'running', 'retry_wait');
CREATE INDEX screenshot_jobs_due
  ON screenshot_jobs (status, available_at, id)
  WHERE status IN ('pending_dispatch', 'retry_wait');
CREATE INDEX screenshot_jobs_queued
  ON screenshot_jobs (queued_at, id)
  WHERE status = 'queued';
CREATE INDEX screenshot_jobs_expired_lease
  ON screenshot_jobs (lease_expires_at, id)
  WHERE status = 'running';
CREATE INDEX screenshot_jobs_link_generation
  ON screenshot_jobs (link_id, generation_id, status);
CREATE INDEX screenshot_jobs_completed
  ON screenshot_jobs (completed_at, id)
  WHERE status IN ('succeeded', 'failed', 'cancelled');

CREATE TABLE screenshot_cleanup (
  id INTEGER PRIMARY KEY,
  object_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  available_at INTEGER NOT NULL DEFAULT (unixepoch()),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_error_code TEXT
);

CREATE INDEX screenshot_cleanup_due
  ON screenshot_cleanup (available_at, id);

CREATE TABLE screenshot_usage (
  period_kind TEXT NOT NULL CHECK (period_kind IN ('day', 'month')),
  bucket TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  reserved_seconds INTEGER NOT NULL DEFAULT 0 CHECK (reserved_seconds >= 0),
  successes INTEGER NOT NULL DEFAULT 0 CHECK (successes >= 0),
  failures INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0),
  bytes INTEGER NOT NULL DEFAULT 0 CHECK (bytes >= 0),
  PRIMARY KEY (period_kind, bucket)
);

CREATE TABLE screenshot_attempts (
  id TEXT PRIMARY KEY NOT NULL,
  job_id TEXT NOT NULL,
  link_id TEXT NOT NULL,
  generation_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  reserved_seconds INTEGER NOT NULL CHECK (reserved_seconds BETWEEN 1 AND 30),
  status TEXT NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'succeeded', 'failed', 'unknown_charge')),
  finished_at INTEGER,
  elapsed_seconds INTEGER CHECK (elapsed_seconds IS NULL OR elapsed_seconds >= 0),
  byte_size INTEGER CHECK (byte_size IS NULL OR byte_size BETWEEN 0 AND 2097152)
);

CREATE INDEX screenshot_attempts_started
  ON screenshot_attempts (started_at, id);
CREATE INDEX screenshot_attempts_job
  ON screenshot_attempts (job_id, started_at);

-- The attempt insert is the atomic reservation point for both UTC quota periods.
CREATE TRIGGER screenshot_attempt_reserve_usage
AFTER INSERT ON screenshot_attempts
BEGIN
  INSERT INTO screenshot_usage (period_kind, bucket, attempts, reserved_seconds)
  VALUES ('day', strftime('%Y-%m-%d', NEW.started_at, 'unixepoch'), 1, NEW.reserved_seconds)
  ON CONFLICT(period_kind, bucket) DO UPDATE SET
    attempts = attempts + 1,
    reserved_seconds = reserved_seconds + excluded.reserved_seconds;

  INSERT INTO screenshot_usage (period_kind, bucket, attempts, reserved_seconds)
  VALUES ('month', strftime('%Y-%m', NEW.started_at, 'unixepoch'), 1, NEW.reserved_seconds)
  ON CONFLICT(period_kind, bucket) DO UPDATE SET
    attempts = attempts + 1,
    reserved_seconds = reserved_seconds + excluded.reserved_seconds;
END;

CREATE TRIGGER screenshot_attempt_settle_usage
AFTER UPDATE OF status ON screenshot_attempts
WHEN OLD.status = 'reserved' AND NEW.status <> 'reserved'
BEGIN
  UPDATE screenshot_usage
  SET successes = successes + CASE WHEN NEW.status = 'succeeded' THEN 1 ELSE 0 END,
      failures = failures + CASE WHEN NEW.status IN ('failed', 'unknown_charge') THEN 1 ELSE 0 END,
      bytes = bytes + COALESCE(NEW.byte_size, 0)
  WHERE (period_kind = 'day' AND bucket = strftime('%Y-%m-%d', NEW.started_at, 'unixepoch'))
     OR (period_kind = 'month' AND bucket = strftime('%Y-%m', NEW.started_at, 'unixepoch'));
END;

-- Keep R2 deletion durable whenever the current image pointer is replaced or removed.
CREATE TRIGGER link_screenshot_cleanup_update
AFTER UPDATE OF object_key ON link_screenshots
WHEN OLD.object_key IS NOT NULL AND OLD.object_key <> COALESCE(NEW.object_key, '')
BEGIN
  INSERT OR IGNORE INTO screenshot_cleanup (object_key) VALUES (OLD.object_key);
END;

CREATE TRIGGER link_screenshot_cleanup_delete
AFTER DELETE ON link_screenshots
WHEN OLD.object_key IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO screenshot_cleanup (object_key) VALUES (OLD.object_key);
END;

-- A target change always fences its old image and active job. Other edits invalidate
-- when the current or previous link was ineligible. Redemption only updates
-- columns outside the trigger.
CREATE TRIGGER links_screenshot_invalidate
AFTER UPDATE OF destination_url, is_active, protection_mode, starts_at, expires_at, deleted_at ON links
WHEN (
   EXISTS (SELECT 1 FROM link_screenshots WHERE link_id = NEW.id)
   OR EXISTS (
     SELECT 1 FROM screenshot_jobs
     WHERE link_id = NEW.id
       AND status IN ('pending_dispatch', 'queued', 'running', 'retry_wait')
   )
 )
 AND (
   OLD.destination_url <> NEW.destination_url
   OR NOT (
     OLD.protection_mode = 'none'
     AND OLD.is_active = 1
     AND OLD.deleted_at IS NULL
     AND (OLD.starts_at IS NULL OR OLD.starts_at <= unixepoch())
     AND (OLD.expires_at IS NULL OR OLD.expires_at > unixepoch())
     AND NEW.protection_mode = 'none'
     AND NEW.is_active = 1
     AND NEW.deleted_at IS NULL
     AND (NEW.starts_at IS NULL OR NEW.starts_at <= unixepoch())
     AND (NEW.expires_at IS NULL OR NEW.expires_at > unixepoch())
   )
 )
BEGIN
  UPDATE screenshot_jobs
  SET status = 'cancelled', completed_at = unixepoch(), updated_at = unixepoch(),
      lease_token = NULL, lease_expires_at = NULL
  WHERE link_id = NEW.id
    AND status IN ('pending_dispatch', 'queued', 'running', 'retry_wait');

  DELETE FROM link_screenshots WHERE link_id = NEW.id;
END;
