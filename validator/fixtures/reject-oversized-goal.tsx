/** @jsxImportSource smthrs */
import { Delegate, Ladder, Sequence } from "trellis/kit";

export default Ladder.script("opus", () => (
  <Sequence>
    <Delegate id="bloated" goal={"x".repeat(9_000)} acceptance={["done"]} />
  </Sequence>
));
