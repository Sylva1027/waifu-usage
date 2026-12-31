import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareFace } from "./web/geometry.mjs";

function stroke(poly = false) {
  const model = [[0, 4, "ink", 0, [4, 0, 1]]];
  if (poly) {
    model[0][0] = 1;
    model.unshift([2, 4, "fx", 8]);
  }
  const data = Int32Array.from([
    0, 0, 0, 100, 1000, 0, 0, 100, 2000, 0, 0, 100, 3000, 0, 0, 100, 0, 1000, 0, -100, 0, 1000, 0, -100, 0, 1000, 0,
    -100, 0, 1000, 0, -100, 0, 0, 0, 50, 1000, 0, 0, 50, 2000, 0, 0, 50, 3000, 0, 0, 50,
  ]);
  const face = prepareFace(
    { meta: { pencil: [model], scale: 1000 }, arrays: { pen: data } },
    { ink: [0.25, 0.5, 1], fx: [0, 1, 0] },
  );
  const ink = { meta: { pen: 0, blink: true, count: 2, spin: poly ? [0, 0] : null }, arrays: {} };
  return { model, face, ink };
}
function at({ face, ink }, index, u, amount, closed = false) {
  const a = { index, number: index + 1, closed },
    b = { index: 1 - index, number: 2 - index };
  return face.apply(ink, ink, { a, b, u }, { shapes: [amount] });
}
test("a clamped cubic and the active eye signal give the same stations in either direction", () => {
  const data = stroke();
  const f = at(data, 0, 0.75, 0.75);
  assert.equal(f.count, 96);
  assert.equal(f.nid, 6 * (11 * 8 + 6));
  assert.equal(Math.max(...f.ix.subarray(0, f.nid)), 95);
  for (let i = 0; i < 96; i++) {
    const [x, y, z] = f.pos.subarray(6 * i, 6 * i + 3);
    assert(Math.abs(x - (3 * Math.floor(i / 8)) / 11) < 1e-6);
    assert(Math.abs(Math.hypot(y - 0.75, z) - 0.025) < 1e-6);
  }
  const ref = f.pos.slice(0, 96 * 6);
  assert.deepEqual(at(data, 1, 0.25, 0.75).pos.subarray(0, 96 * 6), ref);
  const closed = at(data, 0, 0.9, 0.75, true);
  for (let i = 0; i < 96; i++) {
    assert.equal(closed.pos[6 * i + 1], 1);
    assert.equal(closed.pos[6 * i + 2], 0);
  }
});
test("a disappearing spiral cannot borrow an iris stroke", () => {
  const data = stroke(true);
  const first = at(data, 0, 0.8, 0.8);
  assert.equal(first.count, 40);
  assert.deepEqual([...first.pos.slice(3, 6)], [0, 1, 0]);
  const second = at(data, 1, 0.2, 0.8);
  assert.equal(second.count, 96);
  assert.deepEqual([...second.pos.slice(3, 6)], [0.25, 0.5, 1]);
});
test("local expression knots retain the source curve across a reversal", () => {
  const data = stroke();
  data.model[0][4][1] = -2;
  data.ink.arrays.penkeys = Int16Array.of(0, 2048, 8190, 18428, 32760, 0, 0, 0);
  const a = at(data, 0, 0.8, 0.01).pos.slice(0, 96 * 6);
  const b = at(data, 1, 0.2, 0.99).pos.slice(0, 96 * 6);
  assert.deepEqual(a, b);
  const y = Array.from({ length: 8 }, (_, i) => a[6 * i + 1]);
  assert(Math.abs(y.reduce((n, k) => n + k, 0) / 8 - 0.64) < 0.0001);
});
