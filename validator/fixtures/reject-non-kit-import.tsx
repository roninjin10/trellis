/** @jsxImportSource smthrs */
import { readFileSync } from "node:fs";
import { Delegate, Ladder, Sequence } from "trellis/kit";

export default Ladder.script("opus", () => (
  <Sequence>
    <Delegate id="x" goal={readFileSync("/etc/hostname", "utf8").slice(0, 10)} acceptance={["done"]} />
  </Sequence>
));
