/** Owner console data (docs/adr/0071). Every key starts with "owner", which is never kept in the browser (lib/query-persist.ts). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CompanyNumbersInput, CompanyStatus, OwnerCompanyDetail, OwnerCompanyRow, OwnerHealth, OwnerLogEntry, OwnerMe, OwnerSignUp } from "@scribe-ops/shared";
import { API_URL, ApiError, api, get, post } from "@/lib/api";
import { clearPersistedCache } from "@/lib/query-persist";

export const useOwnerMe = () => useQuery({ queryKey: ["owner", "me"], queryFn: () => get<OwnerMe>("/api/owner/me"), retry: false, staleTime: 5 * 60_000 });
export const useCompanies = () => useQuery({ queryKey: ["owner", "companies"], queryFn: () => get<OwnerCompanyRow[]>("/api/owner/companies") });
export const useCompany = (id: string) => useQuery({ queryKey: ["owner", "company", id], queryFn: () => get<OwnerCompanyDetail>(`/api/owner/companies/${encodeURIComponent(id)}`), retry: false });
export const useSignUps = () => useQuery({ queryKey: ["owner", "sign-ups"], queryFn: () => get<OwnerSignUp[]>("/api/owner/sign-ups") });
export const useHealth = () => useQuery({ queryKey: ["owner", "health"], queryFn: () => get<OwnerHealth>("/api/owner/health"), refetchInterval: 5 * 60_000 });
export const useStaffLog = () => useQuery({ queryKey: ["owner", "log"], queryFn: () => get<OwnerLogEntry[]>("/api/owner/log") });

export function useSetStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; status: CompanyStatus; confirmName?: string }) => api<OwnerCompanyDetail>(`/api/owner/companies/${encodeURIComponent(id)}/status`, { method: "PUT", body: JSON.stringify(body) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["owner"] }),
  });
}

export function useSetNumbers() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, numbers }: { id: string; numbers: CompanyNumbersInput }) => api<OwnerCompanyDetail>(`/api/owner/companies/${encodeURIComponent(id)}/numbers`, { method: "PUT", body: JSON.stringify(numbers) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["owner"] }),
  });
}

/** Opens the company's own app, read only. This browser's saved lists go first: they may be another company's. */
export const useOpenSupport = () =>
  useMutation({
    mutationFn: (id: string) => post<{ to: string }>(`/api/owner/companies/${encodeURIComponent(id)}/support`),
    onSuccess: ({ to }) => {
      clearPersistedCache();
      window.location.assign(to);
    },
  });

/** Downloads a closed company's data. */
export function useExportCompany() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`${API_URL}/api/owner/companies/${encodeURIComponent(id)}/export`, { method: "POST", credentials: "include" });
      if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
      const name = res.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "roster-export.zip";
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["owner"] }),
  });
}

export const problem = (e: unknown, fallback = "That didn't work. Try again."): string => (e instanceof ApiError && (e.body as { message?: string } | null)?.message) || fallback;
