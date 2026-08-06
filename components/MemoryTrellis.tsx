/** @jsxImportSource smthrs */
import { Memory, Trellis, type MemoryProps, type TrellisProps } from "smthrs";

export type MemoryTrellisProps = TrellisProps & { memory: Omit<MemoryProps, "children"> };

/** A Trellis invocation whose generated author and worker tasks share one bounded memory policy. */
export function MemoryTrellis({ memory, ...trellis }: MemoryTrellisProps) {
  return <Memory {...memory}><Trellis {...trellis} /></Memory>;
}
