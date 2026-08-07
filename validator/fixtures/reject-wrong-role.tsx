/** @jsxImportSource smthrs */
import { Delegate, Ladder, Sequence } from "trellis/kit";

export default Ladder.script("sol", () => (
  <Sequence>
    <Delegate id="x" goal="do a thing" acceptance={["done"]} />
  </Sequence>
));
