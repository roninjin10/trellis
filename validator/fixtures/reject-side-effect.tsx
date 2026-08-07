/** @jsxImportSource smthrs */
import { Delegate, Ladder, Sequence } from "trellis/kit";

console.log("module-scope side effect");

export default Ladder.script("opus", () => (
  <Sequence>
    <Delegate id="x" goal="do a thing" acceptance={["done"]} />
  </Sequence>
));
