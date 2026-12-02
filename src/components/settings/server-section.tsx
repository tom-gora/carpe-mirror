import { useCallback, useEffect, useState } from "react";

import { EditorModal } from "@/components/editor-modal";
import { ValueRow } from "@/components/value-row";
import { clearAllNotes } from "@/data/notes";
import { defaultApiUrl, forgetApiUrl, verifyConnection } from "@/remote/rest";
import {
  clearSyncBookkeeping,
  getStoredServerUrl,
  storeServerUrl,
} from "@/data/settings";
import { pushOnlyTo } from "@/remote/sync-engine";

export function ServerSection() {
  const [saved, setSaved] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    void getStoredServerUrl().then(setSaved);
  }, []);

  const apply = useCallback(async (next: string) => {
    // this hits the /health endpoint to see if we talk to a carpe server
    // NOTE: not too safe. in the future would be nice to have some sort of verification
    // on the server that what's calling is a valid carpe client and cache some sort of identifier
    // or a client's key or something even simnplistic but better than nothing
    await verifyConnection(next);

    const oldUrl = (await getStoredServerUrl()) ?? defaultApiUrl();
    if (oldUrl && oldUrl !== next) {
      await pushOnlyTo(oldUrl);
    }

    await clearAllNotes();
    await clearSyncBookkeeping();
    await storeServerUrl(next);
    forgetApiUrl();

    try {
      const { reloadAsync } = await import("expo-updates");
      await reloadAsync();
    } catch {
      // noop
    }
  }, []);

  const display = saved ?? defaultApiUrl();

  return (
    <>
      <ValueRow
        value={display === "" ? null : display}
        placeholder="Not set"
        onPress={() => setOpen(true)}
      />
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
