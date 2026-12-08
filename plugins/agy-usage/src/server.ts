import {
  experimental_BbHttpError,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import {
  GET_RESOURCE_METHOD,
  hostContract,
  LIST_RESOURCES_METHOD,
  providerUsageV1Contract,
  type UsageResult,
} from "./contracts.ts";

const TARGET_PROVIDER_ID = "acp-antigravity";
const CACHE_TTL_MS = 60_000;

interface CachedEntry {
  observedAt: number | null;
  usage: UsageResult;
}

export default function agyUsagePlugin(bb: BbPluginApi) {
  const hostClient = bb.hosts.experimental_client({ contract: hostContract });
  const cache = new Map<string, CachedEntry>();
  const inflight = new Map<
    string,
    { refresh: boolean; promise: Promise<{ accountKey: null; observedAt: number | null; usage: UsageResult }> }
  >();

  async function loadHostUsage(
    hostId: string,
    refresh: boolean,
    signal?: AbortSignal,
  ): Promise<{ accountKey: null; observedAt: number | null; usage: UsageResult }> {
    const host = await bb.sdk.hosts.get({ hostId }).catch((error: unknown) => {
      if (error instanceof experimental_BbHttpError && error.status === 404) {
        throw new Error("Usage resource no longer exists.");
      }
      throw error;
    });

    const cached = cache.get(hostId);
    const unavailable = (message: string) => ({
      accountKey: null,
      observedAt: cached?.observedAt ?? null,
      usage: {
        status: "error" as const,
        plan: null,
        accountEmail: null,
        planLabel: null,
        message,
      },
    });

    if (host.status === "disconnected") {
      return unavailable("Machine is disconnected.");
    }

    const providers = await bb.sdk.providers.list({ hostId }).catch(() => []);
    if (!providers.some((provider) => provider.id === TARGET_PROVIDER_ID)) {
      throw new Error("Usage resource no longer exists.");
    }

    if (
      !refresh &&
      cached &&
      cached.usage.status === "ok" &&
      cached.observedAt !== null &&
      Date.now() - cached.observedAt < CACHE_TTL_MS
    ) {
      return {
        accountKey: null,
        observedAt: cached.observedAt,
        usage: cached.usage,
      };
    }

    try {
      const usage = await hostClient.call("readAgyUsage", {}, { hostId, signal });
      const observedAt = usage.status === "ok" ? Date.now() : cached?.observedAt ?? null;
      const entry: CachedEntry = { observedAt, usage };
      cache.set(hostId, entry);
      return {
        accountKey: null,
        observedAt,
        usage,
      };
    } catch {
      return unavailable("Antigravity usage could not be collected from this machine.");
    }
  }

  async function collectHostUsage(
    hostId: string,
    refresh: boolean,
    signal?: AbortSignal,
  ): Promise<{ accountKey: null; observedAt: number | null; usage: UsageResult }> {
    const existing = inflight.get(hostId);
    if (existing) {
      if (!refresh || existing.refresh) return existing.promise;
      await existing.promise.catch(() => {});
      return collectHostUsage(hostId, refresh, signal);
    }

    const promise = loadHostUsage(hostId, refresh, signal).finally(() => {
      inflight.delete(hostId);
    });
    inflight.set(hostId, { refresh, promise });
    return promise;
  }

  bb.rpc.register(
    providerUsageV1Contract,
    {
      async [LIST_RESOURCES_METHOD]() {
        const hosts = (await bb.sdk.hosts.list()).filter((host) => host.type !== "ephemeral");
        const resources = (
          await Promise.all(
            hosts.map(async (host) => {
              const providers = await bb.sdk.providers.list({ hostId: host.id }).catch(() => []);
              const agy = providers.find((provider) => provider.id === TARGET_PROVIDER_ID);
              if (!agy) return [];
              return [
                {
                  accountKey: null,
                  id: host.id,
                  providerId: TARGET_PROVIDER_ID,
                  label: agy.displayName || "Antigravity",
                  scope: {
                    kind: "host" as const,
                    hostId: host.id,
                    hostName: host.name,
                  },
                },
              ];
            }),
          )
        ).flat();

        const validIds = new Set(resources.map((resource) => resource.id));
        for (const hostId of cache.keys()) {
          if (!validIds.has(hostId)) cache.delete(hostId);
        }

        return { resources };
      },

      async [GET_RESOURCE_METHOD]({ resourceId, refresh }, context) {
        return collectHostUsage(resourceId, refresh, context.experimental_signal);
      },
    },
    {
      experimental_discoverable: true,
      experimental_description:
        "Host-local Google Antigravity (agy) quota windows for BB's built-in acp-antigravity provider.",
    },
  );
}
