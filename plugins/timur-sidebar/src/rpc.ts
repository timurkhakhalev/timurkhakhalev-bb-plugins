// Hidden threads, shared by the server handler and the app.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const HIDDEN_CHANNEL = "hidden";

export const rpcContract = defineRpcContract({
  listHidden: {
    input: z.object({}).strict(),
    /** threadId → when it was hidden (epoch ms); negative: shown by hand at -value. */
    output: z.object({ hidden: z.record(z.string(), z.number()) }),
  },
  setHidden: {
    input: z.object({ threadIds: z.array(z.string().min(1)).min(1).max(500), hidden: z.boolean() }).strict(),
    output: z.object({ ok: z.literal(true) }),
  },
});
