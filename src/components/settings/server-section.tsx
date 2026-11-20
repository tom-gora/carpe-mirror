import { useCallback, useEffect, useState } from "react";

import { EditorModal } from "@/components/editor-modal";
import { ValueRow } from "@/components/value-row";
import {
  defaultApiUrl,
  forgetApiUrl,
  verifyConnection,
} from "@/data/remote";
import { getServerUrl, setServerUrl } from "@/data/settings";

/**
 * The server this client talks to.
 *
 * The URL baked in at build time is the default; this overrides it for
 * this device only. Changing it takes effect after a restart, because the
 * running app's WebSocket and in-flight requests are bound to the old
 * server.
 */
export function ServerSection() {
  const [saved, setSaved] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    void getServerUrl().then(setSaved);
  }, []);

  const apply = useCallback(async (next: string) => {
    // A URL that cannot be reached is not stored. Only a verified one is.
    await verifyConnection(next);
    await setServerUrl(next);
    forgetApiUrl();

    try {
      const { reloadAsync } = await import("expo-updates");
      await reloadAsync();
    } catch {
      // The address is stored; the next launch picks it up.
    }
  }, []);

  const display = saved ?? defaultApiUrl();

  return (
    <>
      <ValueRow
        subtitle="Server URL"
        value={display === "" ? null : display}
        placeholder="Not set"
        onPress={() => setOpen(true)}
      />
      {/*
        Conditional render so each open starts with a fresh draft. The
        EditorModal's own draft state is initialised from `initialValue`
        on mount; remounting on open is what keeps things consistent
        without a reset effect.
      */}
      {open && (
        <EditorModal
          visible
          title="Server URL"
          initialValue={display}
          placeholder="https://your-server.example"
          apply={apply}
          onDismiss={() => setOpen(false)}
        />
      )}
    </>
  );
}
