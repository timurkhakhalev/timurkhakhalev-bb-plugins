import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { registerProjectIcons } from "./project-icon-server";
import { HIDDEN_CHANNEL, rpcContract } from "./rpc";

export { rpcContract } from "./rpc";

export default async function plugin(bb: BbPluginApi) {
  bb.settings.define({
    threadsPerProject: {
      type: "number",
      label: "Threads per project",
      description: "How many threads an open project folder shows before “Show more”.",
      default: 5,
    },
    autoHideDays: {
      type: "number",
      label: "Hide threads idle for (days)",
      description:
        "Threads with no activity for this many days move to Hidden. 0 hides only threads you hide by hand. Pinned, running, unread and waiting threads always stay visible.",
      default: 7,
    },
  });

  const db = bb.storage.database();
  bb.storage.migrate(db, [
    `CREATE TABLE IF NOT EXISTS hidden_threads (thread_id TEXT PRIMARY KEY, hidden_at INTEGER NOT NULL)`,
  ]);

  bb.rpc.register(rpcContract, {
    async listHidden() {
      const rows = db.prepare(`SELECT thread_id, hidden_at FROM hidden_threads`).all() as {
        thread_id: string;
        hidden_at: number;
      }[];
      return { hidden: Object.fromEntries(rows.map((r) => [r.thread_id, r.hidden_at])) };
    },
    async setHidden({ threadIds, hidden }) {
      const now = Date.now();
      const put = db.prepare(
        `INSERT INTO hidden_threads (thread_id, hidden_at) VALUES (?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET hidden_at = excluded.hidden_at`,
      );
      // A negative mark records "shown by hand", which restarts the idle clock.
      db.transaction(() => {
        for (const id of threadIds) put.run(id, hidden ? now : -now);
      })();
      bb.realtime.publish(HIDDEN_CHANNEL, { threadIds, hidden });
      return { ok: true as const };
    },
  });

  // A deleted thread's row would linger forever otherwise.
  bb.events.on("thread.deleted", ({ thread }) => {
    db.prepare(`DELETE FROM hidden_threads WHERE thread_id = ?`).run(thread.id);
  });

  registerProjectIcons(bb);
}
