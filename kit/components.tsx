/** @jsxImportSource smthrs */
import { Memory, Sequence, Task } from "smthrs";
import { trellisMemoryPolicy } from "../memory/policy";
import { admitAuthoredScript, generateWithChain, parseAuthorReturn, settleAuthorSeat, settleWorkerSeat } from "../runtime/author";
import { TRELLIS_META, type TrellisNodeMeta } from "./contract";
import { runGateCommand } from "./gate";
import { kitOutputs } from "./Ladder";
import { authorSeatPrompt, evidenceFileFor, researchPrompt, workerSeatPrompt } from "./prompts";
import {
  authorReturnSchema,
  claimSchema,
  normalizeAcceptance,
  researchReturnSchema,
  RESEARCH_SOURCES,
  type AcceptanceInput,
  type Budget,
  type ResearchSource,
} from "./schemas";
import { useKitScope } from "./scope";
import { delegateSeat, seatLane, seatSpec, seatWritable, type AuthorRole, type TaskClass } from "./seats";

export type DelegateProps = {
  id: string;
  goal: string;
  acceptance: readonly AcceptanceInput[];
  budget?: Budget;
  taskClass?: TaskClass;
};

export function Delegate(props: DelegateProps) {
  const scope = useKitScope();
  const seat = delegateSeat(scope.role, props.taskClass);
  if (!seat) {
    throw new Error(
      `trellis: taskClass "${props.taskClass}" has no lane at author level "${scope.role}" — visual work must be routed at fable/opus level`,
    );
  }
  const taskClass = props.taskClass ?? "general";
  const acceptance = normalizeAcceptance(props.acceptance);
  const budget = props.budget ?? {};
  const spec = seatSpec(seat, scope.seed);
  const memory = trellisMemoryPolicy(scope.missionId, seat, seatLane(seat), taskClass, scope.mode);
  const seatMeta: TrellisNodeMeta = seatWritable(seat)
    ? { kind: "delegate-worker", id: props.id, seat, taskClass, goalLength: props.goal.length, acceptance, budget }
    : { kind: "delegate-author", id: props.id, seat, taskClass, goalLength: props.goal.length, acceptance, budget };
  const auxMeta = (kind: "delegate-admit" | "delegate-settle"): TrellisNodeMeta => ({ kind, id: props.id, seat, taskClass });

  if (seatWritable(seat)) {
    return (
      <Sequence label={`delegate:${props.id}`}>
        <Memory {...memory}>
          <Task id={props.id} output={kitOutputs.claim} agent={spec.agent} allowTools={spec.allowTools} outputSchema={claimSchema} meta={{ [TRELLIS_META]: seatMeta }}>
            {workerSeatPrompt({ seat, missionId: scope.missionId, runId: scope.seed, goal: props.goal, acceptance, budget })}
          </Task>
        </Memory>
        <Task
          id={`${props.id}__settle`}
          output={kitOutputs.settlement}
          deps={{ claim: kitOutputs.claim }}
          needs={{ claim: props.id }}
          depsOptional
          meta={{ [TRELLIS_META]: auxMeta("delegate-settle") }}
        >
          {async (deps: { claim: unknown }) =>
            settleWorkerSeat({
              claim: deps.claim,
              acceptanceIds: acceptance.map((item) => item.id),
              missionId: scope.missionId,
              seat,
              taskClass,
              nodeId: props.id,
            })}
        </Task>
      </Sequence>
    );
  }

  const authorRole = seat as AuthorRole;
  // One prompt string for both the author turn and its repair turn, so a repair
  // is a correction of the same assignment rather than a subtly different one.
  const authorPrompt = authorSeatPrompt({
    seat,
    missionId: scope.missionId,
    goal: props.goal,
    acceptance,
    budget,
    childRole: delegateSeat(authorRole, "general") ?? "worker",
  });
  return (
    <Sequence label={`delegate:${props.id}`}>
      <Memory {...memory}>
        <Task id={props.id} output={kitOutputs.authorReturn} agent={spec.agent} allowTools={spec.allowTools} outputSchema={authorReturnSchema} meta={{ [TRELLIS_META]: seatMeta }}>
          {authorPrompt}
        </Task>
      </Memory>
      <Task
        id={`${props.id}__admit`}
        output={kitOutputs.admission}
        deps={{ authored: kitOutputs.authorReturn }}
        needs={{ authored: props.id }}
        depsOptional
        meta={{ [TRELLIS_META]: auxMeta("delegate-admit") }}
      >
        {async (deps: { authored: unknown }) => {
          const authored = authorReturnSchema.parse(deps.authored);
          return admitAuthoredScript(authored.script, {
            missionId: scope.missionId,
            role: authorRole,
            goal: props.goal,
            memoryMode: scope.mode,
            fuel: budget.fuel ?? 1,
            // Nested authors previously got NO repair turn: a single lint error
            // (e.g. an oversized goal) killed the whole subtree, while the root
            // author had one. The design grants one repair at every level.
            repair: async (packet) => {
              const raw = await generateWithChain(spec.agent, `${authorPrompt}\n\n${packet}`);
              return parseAuthorReturn(raw)?.script ?? null;
            },
          });
        }}
      </Task>
      <Task
        id={`${props.id}__settle`}
        output={kitOutputs.settlement}
        deps={{ admission: kitOutputs.admission }}
        needs={{ admission: `${props.id}__admit` }}
        depsOptional
        meta={{ [TRELLIS_META]: auxMeta("delegate-settle") }}
      >
        {async (deps: { admission: unknown }) =>
          settleAuthorSeat({
            admission: deps.admission,
            acceptanceIds: acceptance.map((item) => item.id),
            missionId: scope.missionId,
            seat,
            taskClass,
            nodeId: props.id,
            wallMs: budget.wallMs,
          })}
      </Task>
    </Sequence>
  );
}

export type ResearchProps = { id: string; question: string; sources: readonly ResearchSource[] };

export function Research(props: ResearchProps) {
  const scope = useKitScope();
  const invalid = props.sources.filter((source) => !(RESEARCH_SOURCES as readonly string[]).includes(source));
  if (invalid.length > 0) throw new Error(`trellis: research sources must be a subset of web|repo|docs, got ${invalid.join(", ")}`);
  const memory = trellisMemoryPolicy(scope.missionId, "luna", "general", "research", scope.mode);
  const meta: TrellisNodeMeta = { kind: "research", id: props.id, seat: "luna", question: props.question, sources: [...props.sources] };
  return (
    <Memory {...memory}>
      <Task id={props.id} output={kitOutputs.researchReturn} agent={seatSpec("luna", scope.seed).agent} outputSchema={researchReturnSchema} meta={{ [TRELLIS_META]: meta }}>
        {researchPrompt({ missionId: scope.missionId, question: props.question, sources: props.sources })}
      </Task>
    </Memory>
  );
}

export type GateProps = { id: string; command: string; cwd?: string };

export function Gate(props: GateProps) {
  const scope = useKitScope();
  const meta: TrellisNodeMeta = { kind: "gate", id: props.id, command: props.command, cwd: props.cwd };
  return (
    <Task id={props.id} output={kitOutputs.gateResult} noRetry meta={{ [TRELLIS_META]: meta }}>
      {() => runGateCommand({ ...props, evidencePath: evidenceFileFor(scope.missionId, props.id, scope.seed) })}
    </Task>
  );
}
