export const TRELLIS_META = "trellis";
export const AUTHOR_ROLES = ["fable", "opus", "sol", "kimi"] as const;
export type AuthorRole = (typeof AUTHOR_ROLES)[number];

export const LIMITS = {
  goalChars: 2_000,
  questionChars: 2_000,
  criterionChars: 500,
  acceptanceCount: 16,
  commandChars: 500,
  repairPacketChars: 4_000,
  gateOutputChars: 4_000,
} as const;

export type TrellisNodeMeta =
  | { kind: "delegate-author" | "delegate-worker"; id: string; seat: string; taskClass: string; goalLength: number; acceptance: { id: string; criterion: string }[]; budget: { tokens?: number; wallMs?: number; fuel?: number } }
  | { kind: "delegate-admit" | "delegate-settle"; id: string; seat: string; taskClass: string }
  | { kind: "research"; id: string; seat: "luna"; question: string; sources: string[] }
  | { kind: "gate"; id: string; command: string; cwd?: string };

export const KIT_CONTRACT = [
  "Trellis kit contract (trellis/kit is the ONLY legal value import):",
  "- export default Ladder.script(role, (ctx) => <Sequence|Parallel>…</…>); role fixes your author level.",
  "- <Delegate id goal acceptance budget taskClass /> delegates exactly one level down; taskClass ui|3d|tui|design at fable/opus routes to the kimi visual lane.",
  "- <Research id question sources /> schedules a read-only Luna lookup; sources subset of web|repo|docs.",
  "- <Gate id command cwd? /> is a deterministic command task; a failed gate's bounded output feeds one retry.",
  "- ctx.settled(...ids) gates conditional structure on settled outputs.",
  "- acceptance entries are {id, criterion}; every settled claim must cite a real evidence artifact per criterion.",
  "- evidence is machine-verified: file/artifact locators must be existing workspace-relative paths, and command/test locators must exactly match a <Gate> command in the same workflow. Give each criterion a gate whose command a worker can cite verbatim, or expect an implementer's honest claim to be rejected.",
  `- HARD LIMITS, enforced by the validator: a <Delegate> goal must be <= ${LIMITS.goalChars} characters, each acceptance criterion <= ${LIMITS.criterionChars}, at most ${LIMITS.acceptanceCount} criteria, and a <Gate> command <= ${LIMITS.commandChars}. Put detail in acceptance criteria and gates rather than one long goal; an over-length goal is rejected.`,
  "- budget.fuel is child author-turn fuel; the sum of child fuel plus one parent continuation turn may not exceed your grant.",
].join("\n");
