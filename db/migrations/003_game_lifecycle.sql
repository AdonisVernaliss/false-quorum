ALTER TABLE games
  ADD COLUMN IF NOT EXISTS lifecycle_status varchar(16) NOT NULL DEFAULT 'running'
    CHECK (lifecycle_status IN ('running', 'paused', 'completed', 'aborted')),
  ADD COLUMN IF NOT EXISTS pause_remaining_ms integer
    CHECK (pause_remaining_ms IS NULL OR pause_remaining_ms >= 0);

UPDATE games
SET lifecycle_status = 'completed', pause_remaining_ms = NULL
WHERE status = 'ended' AND lifecycle_status = 'running';

CREATE INDEX IF NOT EXISTS rooms_status_updated_idx
  ON rooms (status, updated_at);

CREATE INDEX IF NOT EXISTS games_room_created_idx
  ON games (room_id, created_at DESC);

CREATE INDEX IF NOT EXISTS games_lifecycle_updated_idx
  ON games (lifecycle_status, updated_at);
