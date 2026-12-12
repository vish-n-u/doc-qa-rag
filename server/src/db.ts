// Database access for user data.
//
// Every query for user data goes through withUser(). It opens a transaction and
// tells Postgres who the current user is. Row-level security policies then hide
// every row that belongs to anyone else, even if a query forgets its WHERE clause.
import pg from "pg";

export function createPool(connectionString: string, max = 10): pg.Pool {
  const pool = new pg.Pool({ connectionString, max });
  // An idle connection can fail (e.g. the database restarts). Log only the
  // error code so nothing sensitive reaches the logs.
  pool.on("error", (err: Error & { code?: string }) => {
    console.error("database pool error", { code: err.code ?? "unknown" });
  });
  return pool;
}

export async function withUser<T>(
  pool: pg.Pool,
  userId: string,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  if (userId.trim() === "") {
    throw new Error("withUser needs a user id");
  }

  const client = await pool.connect();
  let connectionBroken = false;
  try {
    await client.query("BEGIN");
    // The third argument `true` makes the setting last only until this
    // transaction ends, so it can never leak to the next request that
    // borrows this pooled connection.
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      connectionBroken = true;
    }
    throw err;
  } finally {
    // A connection whose rollback failed is thrown away, not reused.
    client.release(connectionBroken);
  }
}
