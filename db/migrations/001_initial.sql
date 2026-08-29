CREATE TABLE IF NOT EXISTS rooms (
  room_id uuid PRIMARY KEY,
  code varchar(6) NOT NULL UNIQUE,
  host_player_id uuid NOT NULL,
  status varchar(16) NOT NULL CHECK (status IN ('lobby', 'active')),
  password_hash text,
  game_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS room_memberships (
  room_id uuid NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
  player_id uuid NOT NULL,
  display_name varchar(32) NOT NULL,
  seat smallint NOT NULL CHECK (seat BETWEEN 0 AND 5),
  ready boolean NOT NULL DEFAULT false,
  controller varchar(8) NOT NULL CHECK (controller IN ('human', 'bot')),
  PRIMARY KEY (room_id, player_id),
  UNIQUE (room_id, seat)
);

CREATE TABLE IF NOT EXISTS guest_sessions (
  token_digest char(64) PRIMARY KEY,
  player_id uuid NOT NULL,
  room_id uuid NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS guest_sessions_player_idx
  ON guest_sessions (room_id, player_id)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS games (
  game_id uuid PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
  ruleset_id varchar(64) NOT NULL,
  ruleset_version varchar(32) NOT NULL,
  status varchar(16) NOT NULL CHECK (status IN ('active', 'ended')),
  current_revision integer NOT NULL CHECK (current_revision >= 0),
  initial_snapshot jsonb NOT NULL,
  current_snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'rooms_game_id_fkey'
  ) THEN
    ALTER TABLE rooms
      ADD CONSTRAINT rooms_game_id_fkey
      FOREIGN KEY (game_id) REFERENCES games(game_id) ON DELETE SET NULL;
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS game_commands (
  game_id uuid NOT NULL REFERENCES games(game_id) ON DELETE CASCADE,
  command_id uuid NOT NULL,
  accepted boolean NOT NULL,
  code varchar(64),
  revision integer NOT NULL CHECK (revision >= 0),
  result_events jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, command_id)
);

CREATE TABLE IF NOT EXISTS game_events (
  game_id uuid NOT NULL REFERENCES games(game_id) ON DELETE CASCADE,
  sequence integer NOT NULL CHECK (sequence > 0),
  event jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, sequence)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  message_id uuid PRIMARY KEY,
  game_id uuid NOT NULL REFERENCES games(game_id) ON DELETE CASCADE,
  player_id uuid NOT NULL,
  body varchar(500) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_messages_game_time_idx
  ON chat_messages (game_id, created_at);
