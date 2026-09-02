import type { Pool, PoolClient, QueryResultRow } from "pg";
import { restoreMafiaEvents, restoreMafiaState } from "@false-quorum/ruleset-mafia";

import type {
  ChatMessageRecord,
  FalseQuorumStore,
  GameCommandMutation,
  GameRecord,
  GameSnapshot,
  RoomMemberRecord,
  RoomRecord,
  SessionRecord,
  StoredCommandResult,
} from "../domain/store.js";

interface RoomRow extends QueryResultRow {
  readonly room_id: string;
  readonly code: string;
  readonly host_player_id: string;
  readonly mode: RoomRecord["mode"];
  readonly seat_count: number;
  readonly status: RoomRecord["status"];
  readonly password_hash: string | null;
  readonly game_id: string | null;
}

interface MemberRow extends QueryResultRow {
  readonly player_id: string;
  readonly display_name: string;
  readonly seat: number;
  readonly ready: boolean;
  readonly controller: RoomMemberRecord["controller"];
}

interface SnapshotRow extends QueryResultRow {
  readonly game_id: string;
  readonly room_id: string;
  readonly lifecycle_status: GameRecord["lifecycleStatus"];
  readonly pause_remaining_ms: number | null;
  readonly current_snapshot: unknown;
}

interface GameRow extends SnapshotRow {
  readonly initial_snapshot: unknown;
}

interface CommandRow extends QueryResultRow {
  readonly accepted: boolean;
  readonly code: string | null;
  readonly revision: number;
  readonly result_events: unknown;
}

async function writeMemberships(client: PoolClient, room: RoomRecord): Promise<void> {
  await client.query("DELETE FROM room_memberships WHERE room_id = $1", [room.roomId]);
  for (const member of room.members) {
    await client.query(
      `INSERT INTO room_memberships
        (room_id, player_id, display_name, seat, ready, controller)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        room.roomId,
        member.playerId,
        member.displayName,
        member.seat,
        member.ready,
        member.controller,
      ],
    );
  }
  await client.query(
    `DELETE FROM guest_sessions AS session
     WHERE session.room_id = $1 AND NOT EXISTS (
       SELECT 1 FROM room_memberships AS member
       WHERE member.room_id = session.room_id AND member.player_id = session.player_id
     )`,
    [room.roomId],
  );
}

function toStoredCommand(row: CommandRow, duplicate: boolean): StoredCommandResult {
  return {
    accepted: row.accepted,
    code: row.code,
    revision: row.revision,
    events: restoreMafiaEvents(row.result_events),
    duplicate,
  };
}

export class PostgresStore implements FalseQuorumStore {
  constructor(private readonly pool: Pool) {}

  async createRoom(room: RoomRecord): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO rooms
          (room_id, code, host_player_id, mode, seat_count, status, password_hash, game_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          room.roomId,
          room.code,
          room.hostPlayerId,
          room.mode,
          room.seatCount,
          room.status,
          room.passwordHash,
          room.gameId,
        ],
      );
      await writeMemberships(client, room);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getRoomById(roomId: string): Promise<RoomRecord | null> {
    return this.readRoom("room_id", roomId);
  }

  async getRoomByCode(code: string): Promise<RoomRecord | null> {
    return this.readRoom("code", code);
  }

  async touchRooms(roomIds: readonly string[], now = new Date()): Promise<void> {
    for (let offset = 0; offset < roomIds.length; offset += 1_000) {
      await this.pool.query("UPDATE rooms SET updated_at = $2 WHERE room_id = ANY($1::uuid[])", [
        roomIds.slice(offset, offset + 1_000),
        now,
      ]);
    }
  }

  async saveRoom(room: RoomRecord): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const updated = await client.query(
        `UPDATE rooms
         SET code = $2, host_player_id = $3, mode = $4, seat_count = $5,
             status = $6, password_hash = $7, game_id = $8, updated_at = now()
         WHERE room_id = $1`,
        [
          room.roomId,
          room.code,
          room.hostPlayerId,
          room.mode,
          room.seatCount,
          room.status,
          room.passwordHash,
          room.gameId,
        ],
      );
      if (updated.rowCount !== 1) throw new Error("ROOM_NOT_FOUND");
      await writeMemberships(client, room);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async mutateRoom(roomId: string, mutate: (room: RoomRecord) => RoomRecord): Promise<RoomRecord> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const roomResult = await client.query<RoomRow>(
        `SELECT room_id, code, host_player_id, mode, seat_count, status, password_hash, game_id
         FROM rooms WHERE room_id = $1 FOR UPDATE`,
        [roomId],
      );
      const room = roomResult.rows[0];
      if (room === undefined) throw new Error("ROOM_NOT_FOUND");
      const memberResult = await client.query<MemberRow>(
        `SELECT player_id, display_name, seat, ready, controller
         FROM room_memberships WHERE room_id = $1 ORDER BY seat`,
        [roomId],
      );
      const current: RoomRecord = {
        roomId: room.room_id,
        code: room.code,
        hostPlayerId: room.host_player_id,
        mode: room.mode,
        seatCount: room.seat_count,
        status: room.status,
        passwordHash: room.password_hash,
        gameId: room.game_id,
        members: memberResult.rows.map((member) => ({
          playerId: member.player_id,
          displayName: member.display_name,
          seat: member.seat,
          ready: member.ready,
          controller: member.controller,
        })),
      };
      const updated = mutate(current);
      await client.query(
        `UPDATE rooms
         SET code = $2, host_player_id = $3, mode = $4, seat_count = $5,
             status = $6, password_hash = $7, game_id = $8, updated_at = now()
         WHERE room_id = $1`,
        [
          updated.roomId,
          updated.code,
          updated.hostPlayerId,
          updated.mode,
          updated.seatCount,
          updated.status,
          updated.passwordHash,
          updated.gameId,
        ],
      );
      await writeMemberships(client, updated);
      await client.query("COMMIT");
      return updated;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async activateRoom(
    roomId: string,
    createGame: (room: RoomRecord) => GameRecord,
  ): Promise<{ readonly room: RoomRecord; readonly game: GameRecord }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const roomResult = await client.query<RoomRow>(
        `SELECT room_id, code, host_player_id, mode, seat_count, status, password_hash, game_id
         FROM rooms WHERE room_id = $1 FOR UPDATE`,
        [roomId],
      );
      const room = roomResult.rows[0];
      if (room === undefined) throw new Error("ROOM_NOT_FOUND");
      const memberResult = await client.query<MemberRow>(
        `SELECT player_id, display_name, seat, ready, controller
         FROM room_memberships WHERE room_id = $1 ORDER BY seat`,
        [roomId],
      );
      const current: RoomRecord = {
        roomId: room.room_id,
        code: room.code,
        hostPlayerId: room.host_player_id,
        mode: room.mode,
        seatCount: room.seat_count,
        status: room.status,
        passwordHash: room.password_hash,
        gameId: room.game_id,
        members: memberResult.rows.map((member) => ({
          playerId: member.player_id,
          displayName: member.display_name,
          seat: member.seat,
          ready: member.ready,
          controller: member.controller,
        })),
      };
      const game = createGame(current);
      const updated: RoomRecord = { ...current, status: "active", gameId: game.gameId };
      await client.query(
        `INSERT INTO games
          (game_id, room_id, ruleset_id, ruleset_version, status, current_revision,
           lifecycle_status, pause_remaining_ms, initial_snapshot, current_snapshot)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          game.gameId,
          game.roomId,
          game.state.rulesetId,
          game.state.rulesetVersion,
          game.state.status,
          game.state.revision,
          game.lifecycleStatus,
          game.pauseRemainingMs,
          game.initialState,
          game.state,
        ],
      );
      await client.query(
        `UPDATE rooms SET status = 'active', game_id = $2, updated_at = now()
         WHERE room_id = $1`,
        [roomId, game.gameId],
      );
      await client.query("COMMIT");
      return { room: updated, game };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async saveSession(session: SessionRecord): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT room_id FROM rooms WHERE room_id = $1 FOR UPDATE", [
        session.roomId,
      ]);
      const inserted = await client.query(
        `INSERT INTO guest_sessions (token_digest, player_id, room_id, created_at)
         SELECT $1, $2, $3, $4 FROM room_memberships
         WHERE room_id = $3 AND player_id = $2`,
        [session.tokenDigest, session.playerId, session.roomId, session.createdAt],
      );
      if (inserted.rowCount !== 1) throw new Error("UNAUTHORIZED");
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getSessionByDigest(tokenDigest: string): Promise<SessionRecord | null> {
    const result = await this.pool.query<
      QueryResultRow & {
        readonly token_digest: string;
        readonly player_id: string;
        readonly room_id: string;
        readonly created_at: Date;
      }
    >(
      `SELECT session.token_digest, session.player_id, session.room_id, session.created_at
       FROM guest_sessions AS session
       JOIN room_memberships AS member USING (room_id, player_id)
       WHERE session.token_digest = $1 AND session.revoked_at IS NULL`,
      [tokenDigest],
    );
    const row = result.rows[0];
    return row === undefined
      ? null
      : {
          tokenDigest: row.token_digest,
          playerId: row.player_id,
          roomId: row.room_id,
          createdAt: row.created_at.toISOString(),
        };
  }

  async createGame(game: GameRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO games
        (game_id, room_id, ruleset_id, ruleset_version, status, current_revision,
         lifecycle_status, pause_remaining_ms, initial_snapshot, current_snapshot)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        game.gameId,
        game.roomId,
        game.state.rulesetId,
        game.state.rulesetVersion,
        game.state.status,
        game.state.revision,
        game.lifecycleStatus,
        game.pauseRemainingMs,
        game.initialState,
        game.state,
      ],
    );
  }

  async getGame(gameId: string): Promise<GameRecord | null> {
    const gameResult = await this.pool.query<GameRow>(
      `SELECT game_id, room_id, lifecycle_status, pause_remaining_ms,
              initial_snapshot, current_snapshot
       FROM games WHERE game_id = $1`,
      [gameId],
    );
    const row = gameResult.rows[0];
    if (row === undefined) return null;
    const eventResult = await this.pool.query<
      QueryResultRow & { readonly event: GameRecord["events"][number] }
    >("SELECT event FROM game_events WHERE game_id = $1 ORDER BY sequence", [gameId]);
    return {
      gameId: row.game_id,
      roomId: row.room_id,
      lifecycleStatus: row.lifecycle_status,
      pauseRemainingMs: row.pause_remaining_ms,
      initialState: restoreMafiaState(row.initial_snapshot),
      state: restoreMafiaState(row.current_snapshot),
      events: restoreMafiaEvents(eventResult.rows.map((eventRow) => eventRow.event)),
    };
  }

  async getGameSnapshot(gameId: string): Promise<GameSnapshot | null> {
    const result = await this.pool.query<SnapshotRow>(
      `SELECT game_id, room_id, lifecycle_status, pause_remaining_ms, current_snapshot
       FROM games WHERE game_id = $1`,
      [gameId],
    );
    const row = result.rows[0];
    return row === undefined
      ? null
      : {
          gameId: row.game_id,
          roomId: row.room_id,
          lifecycleStatus: row.lifecycle_status,
          pauseRemainingMs: row.pause_remaining_ms,
          state: restoreMafiaState(row.current_snapshot),
        };
  }

  async updateGameLifecycle(
    gameId: string,
    update: (game: GameSnapshot) => Pick<GameSnapshot, "lifecycleStatus" | "pauseRemainingMs">,
  ): Promise<GameSnapshot> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const gameResult = await client.query<SnapshotRow>(
        `SELECT game_id, room_id, lifecycle_status, pause_remaining_ms,
                current_snapshot
         FROM games WHERE game_id = $1 FOR UPDATE`,
        [gameId],
      );
      const row = gameResult.rows[0];
      if (row === undefined) throw new Error("GAME_NOT_FOUND");
      const current: GameSnapshot = {
        gameId: row.game_id,
        roomId: row.room_id,
        lifecycleStatus: row.lifecycle_status,
        pauseRemainingMs: row.pause_remaining_ms,
        state: restoreMafiaState(row.current_snapshot),
      };
      const lifecycle = update(current);
      await client.query(
        `UPDATE games
         SET lifecycle_status = $2, pause_remaining_ms = $3, updated_at = now()
         WHERE game_id = $1`,
        [gameId, lifecycle.lifecycleStatus, lifecycle.pauseRemainingMs],
      );
      await client.query("COMMIT");
      return { ...current, ...lifecycle };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async saveChatMessage(message: ChatMessageRecord): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO chat_messages (message_id, game_id, player_id, body, created_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (message_id) DO NOTHING`,
      [message.messageId, message.gameId, message.playerId, message.body, message.createdAt],
    );
    return result.rowCount === 1;
  }

  async listChatMessages(gameId: string): Promise<readonly ChatMessageRecord[]> {
    const result = await this.pool.query<
      QueryResultRow & {
        readonly message_id: string;
        readonly game_id: string;
        readonly player_id: string;
        readonly body: string;
        readonly created_at: Date;
      }
    >(
      `SELECT message_id, game_id, player_id, body, created_at
       FROM chat_messages
       WHERE game_id = $1
       ORDER BY created_at, message_id`,
      [gameId],
    );
    return result.rows.map((row) => ({
      messageId: row.message_id,
      gameId: row.game_id,
      playerId: row.player_id,
      body: row.body,
      createdAt: row.created_at.toISOString(),
    }));
  }

  async processGameCommand(
    gameId: string,
    commandId: string,
    mutate: (game: GameSnapshot) => GameCommandMutation,
  ): Promise<StoredCommandResult> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const gameResult = await client.query<SnapshotRow>(
        `SELECT game_id, room_id, lifecycle_status, pause_remaining_ms,
                current_snapshot
         FROM games WHERE game_id = $1 FOR UPDATE`,
        [gameId],
      );
      const gameRow = gameResult.rows[0];
      if (gameRow === undefined) throw new Error("GAME_NOT_FOUND");

      const commandResult = await client.query<CommandRow>(
        `SELECT accepted, code, revision, result_events
         FROM game_commands WHERE game_id = $1 AND command_id = $2`,
        [gameId, commandId],
      );
      const existing = commandResult.rows[0];
      if (existing !== undefined) {
        await client.query("COMMIT");
        return toStoredCommand(existing, true);
      }

      const current: GameSnapshot = {
        gameId: gameRow.game_id,
        roomId: gameRow.room_id,
        lifecycleStatus: gameRow.lifecycle_status,
        pauseRemainingMs: gameRow.pause_remaining_ms,
        state: restoreMafiaState(gameRow.current_snapshot),
      };
      const mutation = mutate(current);

      for (const event of mutation.events) {
        await client.query(
          "INSERT INTO game_events (game_id, sequence, event) VALUES ($1, $2, $3)",
          [gameId, event.revision, event],
        );
      }
      await client.query(
        `UPDATE games
         SET ruleset_id = $2, ruleset_version = $3, status = $4,
             current_revision = $5, current_snapshot = $6,
             lifecycle_status = $7, pause_remaining_ms = $8, updated_at = now()
         WHERE game_id = $1`,
        [
          gameId,
          mutation.state.rulesetId,
          mutation.state.rulesetVersion,
          mutation.state.status,
          mutation.state.revision,
          mutation.state,
          mutation.state.status === "ended" ? "completed" : gameRow.lifecycle_status,
          mutation.state.status === "ended" ? null : gameRow.pause_remaining_ms,
        ],
      );
      await client.query(
        `INSERT INTO game_commands
          (game_id, command_id, accepted, code, revision, result_events)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          gameId,
          commandId,
          mutation.result.accepted,
          mutation.result.code,
          mutation.result.revision,
          JSON.stringify(mutation.result.events),
        ],
      );
      await client.query("COMMIT");
      return { ...mutation.result, duplicate: false };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async readRoom(column: "room_id" | "code", value: string): Promise<RoomRecord | null> {
    const roomResult = await this.pool.query<RoomRow>(
      `SELECT room_id, code, host_player_id, mode, seat_count, status, password_hash, game_id
       FROM rooms WHERE ${column} = $1`,
      [value],
    );
    const room = roomResult.rows[0];
    if (room === undefined) return null;
    const memberResult = await this.pool.query<MemberRow>(
      `SELECT player_id, display_name, seat, ready, controller
       FROM room_memberships WHERE room_id = $1 ORDER BY seat`,
      [room.room_id],
    );
    return {
      roomId: room.room_id,
      code: room.code,
      hostPlayerId: room.host_player_id,
      mode: room.mode,
      seatCount: room.seat_count,
      status: room.status,
      passwordHash: room.password_hash,
      gameId: room.game_id,
      members: memberResult.rows.map((member) => ({
        playerId: member.player_id,
        displayName: member.display_name,
        seat: member.seat,
        ready: member.ready,
        controller: member.controller,
      })),
    };
  }
}
