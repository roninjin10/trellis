import { createContext, useContext } from "react";
import type { MemoryMode } from "../memory/policy";
import type { AuthorRole } from "./seats";

/**
 * `seed` is the run id, threaded to every seat so its fallback chain stays
 * stable across renders and retries of this run (see seatSpec). It falls back
 * to the mission id when a render has no run id, e.g. static validation.
 */
export type KitScope = { role: AuthorRole; missionId: string; mode: MemoryMode; fuel: number; seed: string };

export const KitScopeContext = createContext<KitScope | null>(null);

export function useKitScope(): KitScope {
  const scope = useContext(KitScopeContext);
  if (!scope) throw new Error("trellis/kit components must render inside Ladder.script(...)");
  return scope;
}
