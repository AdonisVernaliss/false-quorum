import { createHash, randomBytes } from "node:crypto";

import type { FalseQuorumStore, SessionRecord } from "../domain/store.js";

function digestToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export class SessionService {
  constructor(private readonly store: FalseQuorumStore) {}

  async issueSession(playerId: string, roomId: string): Promise<string> {
    const token = randomBytes(32).toString("base64url");
    await this.store.saveSession({
      tokenDigest: digestToken(token),
      playerId,
      roomId,
      createdAt: new Date().toISOString(),
    });
    return token;
  }

  async resumeSession(token: string): Promise<SessionRecord> {
    const session = await this.store.getSessionByDigest(digestToken(token));
    if (session === null) throw new Error("UNAUTHORIZED");
    return session;
  }
}
