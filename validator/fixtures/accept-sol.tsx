/** @jsxImportSource smthrs */
import { Delegate, Gate, Ladder, Sequence } from "trellis/kit";

export default Ladder.script("sol", () => (
  <Sequence>
    <Delegate
      id="implement"
      goal="Implement the parser"
      acceptance={[
        { id: "parses", criterion: "parses the fixture corpus" },
        { id: "tested", criterion: "unit tests pass" },
      ]}
      budget={{ tokens: 50_000 }}
    />
    <Gate id="tests" command="bun test" />
  </Sequence>
));
