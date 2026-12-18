import { useQueryClient } from "@tanstack/react-query";
import { post } from "@/lib/api";
import { clearOfflineData } from "@/lib/sw-register";
import { clearPersistedCache } from "@/lib/query-persist";
import { markSigningOut } from "@/lib/session";

export function useSignOut() {
  const qc = useQueryClient();
  return async () => {
    markSigningOut();
    clearPersistedCache();
    await post("/auth/logout").catch(() => undefined);
    await clearOfflineData();
    // Drop every cached list so the next person on this device sees nothing of the last one's data.
    // (Keep the ["me"] query itself: clearing it detaches the App's observer, which then never sees the sign-out.)
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
    qc.setQueryData(["me"], null);
  };
}
