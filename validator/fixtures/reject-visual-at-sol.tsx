/** @jsxImportSource smthrs */
import { Delegate, Ladder, Sequence } from "trellis/kit";

export default Ladder.script("sol", () => (
  <Sequence>
    <Delegate id="visual" goal="build the settings modal" taskClass="ui" acceptance={["done"]} />
  </Sequence>
));
