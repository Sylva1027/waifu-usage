// Works in a fresh checkout with Node alone, before obtaining the private art.
import test from "node:test";
import { strict as assert } from "node:assert";
import { design, accept } from "./web/kit/spec.mjs";
import { Form } from "./web/kit/mesh.mjs";
import { model } from "./web/kit/props.mjs";
import { performanceTrack } from "./web/kit/movement.mjs";
import { sub, norm } from "./web/kit/space.mjs";
import { booklet } from "./web/source/binding.mjs";
import { people, score } from "./web/source/score.mjs";
import { dynamics } from "./web/source/clock.mjs";
import { Hz } from "./web/cadence.mjs";

test("exported guide contract catches broken keys and invalid widths", () => {
  assert.equal(accept(design).Hz, Hz);
  for (const mutate of [
    (a) => (a.Hz = 24),
    (a) => (a.props[2].width[0] = 0),
    (a) => (a.props[3].rail[0][1] = 1),
    (a) => (a.motion[0][0][1] = 0.16),
    (a) => (a.motion[1][2][0] = 0),
  ]) {
    const spec = structuredClone(design);
    mutate(spec);
    assert.throws(() => accept(spec));
  }
});
test("procedural ornaments keep lengths, connectivity, repeat and seek identity", () => {
  const mesh = new Form();
  for (const p of design.props) {
    const track = performanceTrack(p);
    const first = model(mesh, track.display(0));
    const start = first.v.slice(),
      index = first.i.slice();
    let wanted;
    for (const f of [107, 203, 240, 107]) {
      const sample = track.display(f);
      const { v, i } = model(mesh, sample);
      assert.deepEqual(i, index);
      assert.ok(v.every(Number.isFinite));
      for (let j = 1; j < sample.guide.length; j++) {
        const d = norm(sub(sample.guide[j], sample.guide[j - 1]));
        assert.ok(Math.abs(d - track.length[j]) < 1e-7, p.id);
      }
      if (f === 107) {
        if (wanted) assert.deepEqual(v, wanted);
        else wanted = v.slice();
      }
      if (f === 240) assert.ok(v.every((x, j) => j % 10 >= 3 || Math.abs(x - start[j]) < 1e-6));
    }
  }
});
test("both messengers accept different props and a bounded drag at either arm length", () => {
  for (const r of people) {
    const track = dynamics(r);
    for (const k of [195, 265, 290, 301, 340, 263]) {
      for (const prop of [undefined, booklet(k / Hz, score)]) {
        const sample = track.advance(k, { prop, drag: [112, 69] });
        assert.equal(sample.letter.held, true);
        const { half, turn, center } = sample.letter;
        assert.equal(half, prop?.half ?? 15);
        for (const a of sample.arms) {
          assert.ok(a.miss < 1e-6);
          if (!a.held) continue;
          const c = Math.cos(turn),
            s = Math.sin(turn);
          const [u, v, w] = sub(a.end, center);
          assert.ok(Math.hypot(u - half * a.side * c - 6 * s, v - half * a.side * s + 6 * c, w) < 1e-6);
        }
      }
    }
  }
});
