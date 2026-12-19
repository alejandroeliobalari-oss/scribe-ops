/** Org structure (docs/adr/0055): Settings > Structure. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LevelInput, LevelPatch, NodeInput, NodePatch, StructurePage } from "@scribe-ops/shared";
import { api, del, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

const put = <T,>(path: string, body: unknown) => api<T>(path, { method: "PUT", body: JSON.stringify(body) });

export const useStructure = () => useQuery({ queryKey: liveKey("division", "structure"), queryFn: () => get<StructurePage>("/api/structure") });

/** Every structure change refreshes the page and everything that shows Clients, Divisions or the team. */
export function useStructureChange() {
  const qc = useQueryClient();
  const done = () => Promise.all(["division", "site", "team", "chat"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const m = <V,>(f: (v: V) => Promise<unknown>) => ({ mutationFn: f, onSettled: done });
  return {
    addLevel: useMutation(m((v: LevelInput) => post<{ id: string }>("/api/structure/levels", v))),
    patchLevel: useMutation(m((v: { id: string } & LevelPatch) => patch(`/api/structure/levels/${v.id}`, { name: v.name, plural: v.plural }))),
    orderLevels: useMutation(m((levelIds: string[]) => put("/api/structure/levels/order", { levelIds }))),
    deleteLevel: useMutation(m((id: string) => del(`/api/structure/levels/${id}`))),
    setWall: useMutation(m((levelId: string | null) => put("/api/structure/wall", { levelId }))),
    addNode: useMutation(m((v: NodeInput) => post<{ id: string }>("/api/structure/nodes", v))),
    patchNode: useMutation(m((v: { id: string } & NodePatch) => patch(`/api/structure/nodes/${v.id}`, { name: v.name, parentId: v.parentId }))),
    deleteNode: useMutation(m((id: string) => del(`/api/structure/nodes/${id}`))),
    setSite: useMutation(m((v: { siteId: string; nodeId: string | null }) => put(`/api/structure/sites/${v.siteId}`, { nodeId: v.nodeId }))),
    setManager: useMutation(m((v: { userId: string; nodeIds: string[] }) => put(`/api/structure/managers/${v.userId}`, { nodeIds: v.nodeIds }))),
  };
}
