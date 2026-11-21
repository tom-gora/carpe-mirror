import { useCallback, useEffect, useState } from "react";

import { EditorModal } from "@/components/editor-modal";
import { ValueRow } from "@/components/value-row";
import { clearAllNotes } from "@/data/notes";
import {
  defaultApiUrl,
  forgetApiUrl,
  verifyConnection,
} from "@/data/remote";
import {
  clearSyncBookkeeping,
  getServerUrl,
  setServerUrl,
} from "@/data/settings";
import { pushOnlyTo } from "@/data/sync";

export function ServerSection() {
  const [saved, setSaved] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    void getServerUrl().then(setSaved);
  }, []);

  const apply = useCallback(async (next: string) => {
    await verifyConnection(next);

    const oldUrl = (await getServerUrl()) ?? defaultApiUrl();
    if (oldUrl && oldUrl !== next) {
      await pushOnlyTo(oldUrl);
    }

    await clearAllNotes();
    await clearSyncBookkeeping();
    await setServerUrl(next);
    forgetApiUrl();

    try {
      const { reloadAsync } = await import("expo-updates");
      await reloadAsync();
    } catch {
      // address stored; next launch picks it up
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
