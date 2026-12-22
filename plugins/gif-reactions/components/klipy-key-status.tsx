import { useCallback, useEffect, useState } from "react";
import { experimental_usePluginId, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "@/server";

/** bb shows a stored secret only as "[set]"; this tells which key it is. */
export function KlipyKeyStatus() {
  const pluginId = experimental_usePluginId();
  const rpc = useRpc<typeof rpcContract>();
  // undefined until the first reply, null when no key is stored.
  const [maskedKey, setMaskedKey] = useState<string | null | undefined>(undefined);

  const load = useCallback(() => {
    rpc
      .call("config_status")
      .then((status) => setMaskedKey(status.maskedKlipyKey))
      .catch(() => setMaskedKey(undefined));
  }, [rpc]);

  useEffect(load, [load]);
  useRealtime("klipy-key-changed", load);

  return (
    <div
      data-bb-plugin-root
      data-bb-plugin={pluginId}
      className="flex min-h-9 items-center justify-between gap-4 text-sm"
    >
      <span className="text-foreground">Current key</span>
      {maskedKey === undefined ? null : maskedKey ? (
        <code className="font-mono text-muted-foreground">{maskedKey}</code>
      ) : (
        <span className="text-muted-foreground">Not set</span>
      )}
    </div>
  );
}
