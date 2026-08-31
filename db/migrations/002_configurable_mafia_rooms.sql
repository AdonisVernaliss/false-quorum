ALTER TABLE rooms
  ADD COLUMN IF NOT EXISTS mode varchar(16) NOT NULL DEFAULT 'classic'
    CHECK (mode IN ('classic', 'extended')),
  ADD COLUMN IF NOT EXISTS seat_count smallint NOT NULL DEFAULT 6
    CHECK (seat_count BETWEEN 6 AND 12);

ALTER TABLE room_memberships
  DROP CONSTRAINT IF EXISTS room_memberships_seat_check;

ALTER TABLE room_memberships
  ADD CONSTRAINT room_memberships_seat_check CHECK (seat BETWEEN 0 AND 11);

ALTER TABLE rooms
  DROP CONSTRAINT IF EXISTS rooms_mode_seat_count_check;

ALTER TABLE rooms
  ADD CONSTRAINT rooms_mode_seat_count_check
    CHECK (mode = 'classic' OR seat_count >= 8);
