import type { Pool } from "pg";

export interface RetentionOptions {
  readonly now?: Date;
  readonly lobbyRetentionHours: number;
  readonly gameRetentionDays: number;
  readonly maxGamesPerRoom: number;
  readonly batchSize: number;
}

export interface RetentionResult {
  readonly deletedRooms: number;
  readonly deletedGames: number;
  readonly skipped: boolean;
}

const RETENTION_LOCK_ID = 15_478_528;

export async function cleanupExpiredData(
  pool: Pool,
  options: RetentionOptions,
): Promise<RetentionResult> {
  const client = await pool.connect();
  const now = options.now ?? new Date();
  try {
    await client.query("BEGIN");
    const lock = await client.query<{ readonly locked: boolean }>(
      "SELECT pg_try_advisory_xact_lock($1) AS locked",
      [RETENTION_LOCK_ID],
    );
    if (lock.rows[0]?.locked !== true) {
      await client.query("ROLLBACK");
      return { deletedRooms: 0, deletedGames: 0, skipped: true };
    }

    const staleLobbies = await client.query(
      `WITH expired AS (
         SELECT room.room_id
         FROM rooms AS room
         WHERE room.status = 'lobby'
           AND room.game_id IS NULL
           AND room.updated_at < $1::timestamptz - ($2 * interval '1 hour')
           AND NOT EXISTS (
             SELECT 1 FROM games AS game WHERE game.room_id = room.room_id
             AND (game.lifecycle_status IN ('running', 'paused')
               OR game.updated_at >= $1::timestamptz - ($4 * interval '1 day'))
           )
         ORDER BY room.updated_at
         LIMIT $3
         FOR UPDATE OF room SKIP LOCKED
       )
       DELETE FROM rooms AS room
       USING expired
       WHERE room.room_id = expired.room_id`,
      [now, options.lobbyRetentionHours, options.batchSize, options.gameRetentionDays],
    );

    const finishedRooms = await client.query(
      `WITH expired AS (
         SELECT room.room_id
         FROM rooms AS room
         JOIN games AS game ON game.game_id = room.game_id
         WHERE game.lifecycle_status IN ('completed', 'aborted')
           AND greatest(room.updated_at, game.updated_at) <
             $1::timestamptz - ($2 * interval '1 day')
         ORDER BY greatest(room.updated_at, game.updated_at)
         LIMIT $3
         FOR UPDATE OF room SKIP LOCKED
       )
       DELETE FROM rooms AS room
       USING expired
       WHERE room.room_id = expired.room_id`,
      [now, options.gameRetentionDays, options.batchSize],
    );

    const completedGames = await client.query(
      `WITH ranked AS (
         SELECT game.game_id,
                game.room_id,
                game.created_at,
                row_number() OVER (
                  PARTITION BY game.room_id
                  ORDER BY game.created_at DESC, game.game_id DESC
                ) AS history_position
         FROM games AS game
         WHERE game.lifecycle_status IN ('completed', 'aborted')
       ), expired AS (
         SELECT ranked.game_id
         FROM ranked
         JOIN rooms AS room ON room.room_id = ranked.room_id
         WHERE room.game_id IS DISTINCT FROM ranked.game_id
           AND (
             ranked.created_at < $1::timestamptz - ($2 * interval '1 day')
             OR ranked.history_position > $3
           )
         ORDER BY ranked.created_at
         LIMIT $4
       )
       DELETE FROM games AS game
       USING expired
       WHERE game.game_id = expired.game_id`,
      [now, options.gameRetentionDays, options.maxGamesPerRoom, options.batchSize],
    );

    await client.query("COMMIT");
    return {
      deletedRooms: (staleLobbies.rowCount ?? 0) + (finishedRooms.rowCount ?? 0),
      deletedGames: completedGames.rowCount ?? 0,
      skipped: false,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
