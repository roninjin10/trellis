/** @jsxImportSource smthrs */
import { Delegate, Ladder, Sequence } from "trellis/kit";

export default Ladder.script("fable", () => (
  <Sequence>
    <Delegate id="a" goal="first objective" acceptance={["done"]} budget={{ fuel: 5 }} />
    <Delegate id="b" goal="second objective" acceptance={["done"]} budget={{ fuel: 5 }} />
  </Sequence>
));
