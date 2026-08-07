/** @jsxImportSource smthrs */
import { Delegate, Gate, Ladder, Parallel, Research, Sequence } from "trellis/kit";

export default Ladder.script("fable", (ctx) => (
  <Sequence>
    <Research id="prior-art" question="Existing run-tree panels in the repo" sources={["repo", "docs"]} />
    <Parallel>
      <Delegate
        id="ui-panel"
        goal="Ship the live run-tree panel"
        taskClass="ui"
        acceptance={[{ id: "renders", criterion: "panel renders live runs" }]}
        budget={{ fuel: 2, tokens: 200_000 }}
      />
      <Delegate
        id="ledger-dash"
        goal="Ship the score-ledger dashboard"
        acceptance={[{ id: "rows", criterion: "ledger rows visible" }]}
        budget={{ fuel: 2 }}
      />
    </Parallel>
    <Gate id="typecheck" command="bun run typecheck" />
  </Sequence>
));
