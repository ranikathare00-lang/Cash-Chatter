import session from "express-session";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { PIN_CREDENTIALS_CHANGED_ERROR } from "./authSession";

const DEFAULT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const EXPIRED_SESSION_CLEANUP_INTERVAL_MS = 15 * 60 * 1000;
const EXPIRED_SESSION_CLEANUP_BATCH_SIZE = 500;

type SessionDatabase = Pick<typeof pool, "query">;
type SessionRevocationExecutor = (
  userId: number,
  currentSessionId: string,
) => Promise<unknown>;

type SessionCallback = (
  error: unknown,
  session?: session.SessionData | null,
) => void;

export type UserSession = {
  deviceId: string;
  deviceName: string;
  isCurrent: boolean;
  createdAt: string | null;
  lastSeenAt: string | null;
};

type StoredSession = session.SessionData & {
  userId?: number;
  deviceId?: string;
  deviceName?: string;
  createdAt?: string;
  lastSeenAt?: string;
};

/**
 * PostgreSQL-backed session store.
 *
 * Autoscale instances do not share process memory, so express-session's
 * default MemoryStore loses a login between requests. Keeping the session
 * record in the shared database makes login and authenticated API calls stable
 * across instances.
 */
export class PostgresSessionStore extends session.Store {
  private closed = false;
  private expiredSessionCleanupTimer: ReturnType<typeof setInterval> | null = null;
  private expiredSessionCleanupRunning = false;

  constructor(private readonly database: SessionDatabase = pool) {
    super();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.expiredSessionCleanupTimer) {
      clearInterval(this.expiredSessionCleanupTimer);
      this.expiredSessionCleanupTimer = null;
    }
    this.emit("disconnect");
  }

  startExpiredSessionCleanup(onError: (error: unknown) => void): void {
    if (this.closed || this.expiredSessionCleanupTimer) return;

    const cleanup = () => {
      void this.cleanupExpiredSessions().catch(onError);
    };
    cleanup();
    this.expiredSessionCleanupTimer = setInterval(
      cleanup,
      EXPIRED_SESSION_CLEANUP_INTERVAL_MS,
    );
    this.expiredSessionCleanupTimer.unref();
  }

  async cleanupExpiredSessions(): Promise<number> {
    const closedError = this.closedError();
    if (closedError) throw closedError;
    if (this.expiredSessionCleanupRunning) return 0;

    this.expiredSessionCleanupRunning = true;
    try {
      const result = await this.database.query(
        `WITH expired_sessions AS (
           SELECT sid
           FROM session
           WHERE expire <= NOW()
           ORDER BY expire ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED
         )
         DELETE FROM session
         WHERE sid IN (SELECT sid FROM expired_sessions)
           AND expire <= NOW()`,
        [EXPIRED_SESSION_CLEANUP_BATCH_SIZE],
      );
      return result.rowCount ?? 0;
    } finally {
      this.expiredSessionCleanupRunning = false;
    }
  }

  private closedError(): Error | null {
    return this.closed ? new Error("Session store is closed") : null;
  }

  get(sid: string, callback: SessionCallback): void {
    const closedError = this.closedError();
    if (closedError) {
      callback(closedError);
      return;
    }
    void this.database
      .query<{ sess: session.SessionData; expire: Date }>(
        "SELECT sess, expire FROM session WHERE sid = $1 LIMIT 1",
        [sid],
      )
      .then(({ rows }) => {
        const row = rows[0];
        if (!row) {
          callback(null, null);
          return;
        }
        if (row.expire.getTime() <= Date.now()) {
          void this.destroy(sid, () => undefined);
          callback(null, null);
          return;
        }
        callback(null, row.sess);
      })
      .catch((error) => callback(error));
  }

  set(
    sid: string,
    sess: session.SessionData,
    callback: (error?: unknown) => void,
  ): void {
    const closedError = this.closedError();
    if (closedError) {
      callback(closedError);
      return;
    }
    const expiresAt = sess.cookie?.expires
      ? new Date(sess.cookie.expires)
      : new Date(Date.now() + DEFAULT_SESSION_TTL_MS);

    const loginSession = sess as session.SessionData & {
      userId?: number;
      pinHashAtAuthentication?: string;
    };
    const pinHashAtAuthentication = loginSession.pinHashAtAuthentication;
    const pinGuardedLogin = loginSession.userId !== undefined && pinHashAtAuthentication !== undefined;
    const statement = pinGuardedLogin
      ? `INSERT INTO session (sid, sess, expire)
         SELECT $1, $2::jsonb, $3
         FROM users
         WHERE id = $4 AND pin_hash = $5
         FOR UPDATE
         ON CONFLICT (sid)
         DO UPDATE SET sess = EXCLUDED.sess, expire = EXCLUDED.expire`
      : `INSERT INTO session (sid, sess, expire)
         VALUES ($1, $2::jsonb, $3)
         ON CONFLICT (sid)
         DO UPDATE SET sess = EXCLUDED.sess, expire = EXCLUDED.expire`;
    const values = pinGuardedLogin
      ? [sid, JSON.stringify(sess), expiresAt, loginSession.userId, pinHashAtAuthentication]
      : [sid, JSON.stringify(sess), expiresAt];

    void this.database
      .query(statement, values)
      .then((result) => {
        if (pinGuardedLogin && result.rowCount === 0) {
          const error = new Error("PIN changed before the login session could be saved");
          Object.assign(error, { code: PIN_CREDENTIALS_CHANGED_ERROR });
          callback(error);
          return;
        }
        callback();
      })
      .catch((error) => callback(error));
  }

  destroy(sid: string, callback: (error?: unknown) => void): void {
    const closedError = this.closedError();
    if (closedError) {
      callback(closedError);
      return;
    }
    void this.database
      .query("DELETE FROM session WHERE sid = $1", [sid])
      .then(() => callback())
      .catch((error) => callback(error));
  }

  async destroyOtherUserSessions(
    userId: number,
    currentSessionId: string,
    execute: SessionRevocationExecutor = (id, keepSessionId) =>
      this.database.query(
        `DELETE FROM session
         WHERE sess->>'userId' = $1
           AND sid <> $2`,
        [String(id), keepSessionId],
      ),
  ): Promise<void> {
    const closedError = this.closedError();
    if (closedError) throw closedError;
    await execute(userId, currentSessionId);
  }

  async listUserSessions(userId: number, currentSessionId: string): Promise<UserSession[]> {
    const closedError = this.closedError();
    if (closedError) throw closedError;
    const { rows } = await this.database.query<{
      sid: string;
      sess: StoredSession;
      expire: Date;
    }>(
      `SELECT sid, sess, expire
       FROM session
       WHERE sess->>'userId' = $1 AND expire > NOW()
       ORDER BY expire DESC`,
      [String(userId)],
    );

    const sessions: UserSession[] = [];
    for (const row of rows) {
      const stored = row.sess;
      if (!stored.deviceId) {
        stored.deviceId = randomUUID();
        stored.deviceName = "Earlier session";
        await this.database.query(
          `UPDATE session
           SET sess = jsonb_set(
             jsonb_set(sess, '{deviceId}', to_jsonb($2::text), true),
             '{deviceName}', to_jsonb('Earlier session'::text), true
           )
           WHERE sid = $1
             AND sess->>'userId' = $3
             AND sess->>'deviceId' IS NULL`,
          [row.sid, stored.deviceId, String(userId)],
        );
      }
      sessions.push({
        deviceId: stored.deviceId,
        deviceName: stored.deviceName ?? "Device",
        isCurrent: row.sid === currentSessionId,
        createdAt: stored.createdAt ?? null,
        lastSeenAt: stored.lastSeenAt ?? null,
      });
    }
    return sessions;
  }

  async destroyUserSession(
    userId: number,
    deviceId: string,
    currentSessionId: string,
  ): Promise<"revoked" | "current" | "not-found"> {
    const closedError = this.closedError();
    if (closedError) throw closedError;
    const { rows } = await this.database.query<{ sid: string }>(
      `SELECT sid
       FROM session
       WHERE sess->>'userId' = $1
         AND sess->>'deviceId' = $2
         AND expire > NOW()
       LIMIT 1`,
      [String(userId), deviceId],
    );
    const target = rows[0];
    if (!target) return "not-found";
    if (target.sid === currentSessionId) return "current";

    const result = await this.database.query(
      `DELETE FROM session
       WHERE sid = $1 AND sess->>'userId' = $2`,
      [target.sid, String(userId)],
    );
    return result.rowCount ? "revoked" : "not-found";
  }

  touch(
    sid: string,
    sess: session.SessionData,
    callback: () => void,
  ): void {
    const closedError = this.closedError();
    if (closedError) {
      callback();
      return;
    }
    const expiresAt = sess.cookie?.expires
      ? new Date(sess.cookie.expires)
      : new Date(Date.now() + DEFAULT_SESSION_TTL_MS);

    void this.database
      .query("UPDATE session SET sess = $2::jsonb, expire = $3 WHERE sid = $1", [
        sid,
        JSON.stringify({ ...sess, lastSeenAt: new Date().toISOString() }),
        expiresAt,
      ])
      .then(() => callback())
      .catch(() => callback());
  }
}

export const sessionStore = new PostgresSessionStore();