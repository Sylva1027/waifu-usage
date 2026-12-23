import assert from "node:assert/strict";
import test from "node:test";
import { ANCHOR, BOOK_X, IMPACT, PERIOD } from "../public/dev/waifu-visuals/glm-diorama/keys.js";
import { story, storyTime, PEAK, PREVIOUS, TRACK } from "../public/dev/waifu-visuals/glm-diorama/story.js";
import { contacts } from "../public/dev/waifu-visuals/glm-diorama/turn.js";
import { coverGrip } from "../public/dev/waifu-visuals/glm-diorama/hold.js";
import { d } from "../public/dev/waifu-visuals/glm-diorama/ink.js";

function near(value, expected, epsilon = 1e-6) {
  assert.ok(Math.abs(value - expected) < epsilon, `expected ${value} near ${expected} ± ${epsilon}`);
}
function finite(value, t) {
  if (typeof value === "number") assert.ok(Number.isFinite(value), `invalid coordinate at ${t}`);
  else if (value && typeof value === "object") for (const item of Object.values(value)) finite(item, t);
}

test("GLM follows the two measured lamp columns and reaches the same point on both endings", () => {
  near(story(PREVIOUS).lamp.point[0], 90.5);
  near(PEAK - PREVIOUS, 0.1675);
  for (const target of [ANCHOR, ANCHOR - 16, ANCHOR + 20]) {
    const opt = { target, catchLight: true };
    const caught = story(PEAK, opt);
    const miss = story(IMPACT, { target });
    near(caught.impact, 0);
    near(miss.impact, 0);
    near(storyTime(PEAK - 0.36, true), 3.06);
    // The knuckle is 2.4 px behind the tip of the extended fingers.
    for (const s of [caught, miss]) {
      near(s.hands[1][0] + 2.4, target);
      near(s.hands[1][1], TRACK);
    }
    near(caught.lamp.point[0], target);
    near(caught.lamp.point[1], TRACK);
    assert.ok(miss.lamp.point[0] - target > 32);
    const cupped = story(5.32, opt);
    for (const hand of cupped.hands) assert.ok(d(hand, cupped.lamp.point) < 3.1);
    assert.equal(story(5.32).lamp, null);
    assert.ok(story(6.49, opt).lamp.point[0] > cupped.lamp.point[0]);
    assert.equal(story(7.29, opt).lamp, null);
  }
});

test("GLM prop stays put until lifted, both hands share the painted grips, and the book returns", () => {
  const rest = [BOOK_X, -7.47, 1, 0];
  for (const t of [0, 1.8, 3.3, 5.1, 7.68, 10.79, 17.88, 19.4, PERIOD]) assert.deepEqual(story(t).book, rest);
  for (let tick = 722; tick < 970; tick++) {
    const s = story(tick / 60);
    near(s.hug, 1);
    for (const [index, hand] of s.hands.entries()) {
      const expected = coverGrip(s.book, index);
      for (let i = 0; i < 4; i++) near(hand[i], expected[i]);
    }
  }
  const touched = story(0.73, { guard: 1 });
  assert.deepEqual(touched.book, rest);
  assert.ok(touched.leftEar > story(0.73).leftEar);
  assert.deepEqual(story(3.17, { guard: 1 }).hands, story(3.17).hands);
});

// Measure clearance from the current lane. The floor moves in screen space
// as she steps out from behind the book, even when the sole stays planted.
function checkStep(at, start, end, moving, minLift) {
  const support = 1 - moving;
  const [x, , angle] = at(start).feet[support];
  let peak = 0;
  for (let sample = 0; sample <= 24; sample++) {
    const t = sample === 24 ? end : start + ((end - start) * sample) / 24;
    const s = at(t);
    const planted = s.feet[support];
    near(planted[0], x);
    near(planted[1], s.ground);
    near(planted[2], angle);
    const height = s.ground - s.feet[moving][1];
    assert.ok(height >= -1e-6, `sole sank into the floor at ${t}`);
    if (sample === 0 || sample === 24) near(height, 0);
    peak = Math.max(peak, height);
  }
  assert.ok(peak >= minLift, `foot ${moving} shuffled from ${start} to ${end}`);
}

test("GLM braces on the moved cover, releases it and tracks it once through the turn", () => {
  for (const bookOffset of [-16, 0, 20]) {
    const at = (t) => story(t, { bookOffset, catchLight: true });
    for (let j = 0; j <= 12; j++) {
      const s = at(6.865 + (0.195 * j) / 12);
      const [x, y] = s.hands[0];
      near(x, s.book[0] + 6);
      // Fingertips just overlap the top edge of the flat cover.
      near(y + 2.5, s.book[1] - 3.65, 0.2);
      assert.ok(s.hands[1][0] - x > 10);
    }
    assert.ok(at(7.15).hands[0][1] < at(7.06).hands[0][1] - 5);
    assert.ok(at(7.52).gaze < -0.75 && at(9.41).gaze > 0.75);
    let previous = -1;
    for (let j = 0; j <= 168; j++) {
      const s = at(6.61 + j / 60);
      assert.ok(s.gaze >= previous - 1e-6, `gaze reversed at ${s.t}`);
      previous = s.gaze;
    }
    for (const t of [6.61, 8.91]) {
      assert.ok(at(t).eyes < 0.01);
      assert.notEqual(!!at(t - 0.02).reverse, !!at(t + 0.02).reverse);
    }
  }
  assert.ok(story(8.17, { bookOffset: 20 }).gaze > story(8.17, { bookOffset: -16 }).gaze + 1);
});

test("GLM tucks one foot at a time under her before rising over both planted soles", () => {
  checkStep(story, 6.61, 6.835, 0, 3);
  checkStep(story, 6.835, 7.065, 1, 2);
  for (let frame = 0; frame <= 30; frame++) {
    const s = story(7.065 + ((contacts[0] - 7.065) * frame) / 30);
    for (const [i, x] of [134, 148].entries()) {
      near(s.feet[i][0], x);
      near(s.feet[i][1], s.ground);
    }
  }
  // The pelvis starts the push. The head catches up as she straightens.
  const low = story(6.96),
    push = story(7.055),
    rise = story(7.235);
  assert.ok(low.hip[1] - push.hip[1] > low.head[1] - push.head[1] + 3);
  assert.ok(push.head[1] - rise.head[1] > push.hip[1] - rise.hip[1] + 5);
});

test("GLM crosses the book in four alternating steps and loads the newly planted foot", () => {
  assert.equal(contacts.length, 5);
  for (const bookOffset of [-16, 0, 20]) {
    const at = (t) => story(t, { bookOffset });
    for (let i = 0; i < contacts.length - 1; i++) {
      const start = contacts[i],
        end = contacts[i + 1],
        moving = 1 - (i % 2);
      checkStep(at, start, end, moving, 6);
      const land = at(end),
        load = at(end + 0.06);
      assert.ok(land.feet[moving][0] < at(start).feet[moving][0]);
      near(load.supportX, land.feet[moving][0]);
      assert.ok(load.footfall > 0.8);
      assert.ok(load.hip[1] - load.ground > land.hip[1] - land.ground + 1);
    }
    const finish = at(contacts.at(-1));
    near(finish.feet[0][0], 62 + bookOffset);
    near(finish.feet[1][0], 76 + bookOffset);
  }
});

test("GLM counter-swings the arms and turns her head while the pelvis is still travelling", () => {
  // The leading wrist also rises. Symmetric opening and closing of both
  // arms would leave the same wrist higher at all three contacts.
  for (const i of [1, 2, 3]) {
    const { hands } = story(contacts[i]);
    const leading = hands[i % 2],
      trailing = hands[1 - (i % 2)];
    assert.ok(leading[0] < trailing[0] - 8);
    assert.ok(leading[1] < trailing[1] - 3);
  }
  const turn = story(contacts[3]),
    glance = story(9.19);
  assert.ok(glance.hip[0] < turn.hip[0] - 8);
  assert.ok(glance.head[0] > turn.head[0] + 2);
  const stop = story(contacts.at(-1)),
    settle = story(9.49),
    rebound = story(9.63);
  assert.ok(settle.hip[0] < stop.hip[0]);
  assert.ok(rebound.hip[1] - rebound.ground < settle.hip[1] - settle.ground - 3);
});

test("GLM keeps one foot planted on each of the two steps while carrying the book", () => {
  checkStep(story, 11.08, 11.4, 1, 4);
  checkStep(story, 11.54, 11.95, 0, 5);
  // The head is still rising when the first step starts to come down.
  assert.ok(story(12.61).head[1] < story(12.4925).head[1]);
  assert.ok(story(12.61).hip[1] > story(12.4925).hip[1]);
  for (const [start, end, moving] of [
    [12.17, 12.815, 0],
    [12.815, 13.46, 1],
  ]) {
    checkStep(story, start, end, moving, 6);
    const mid = story((start + end) / 2);
    near(mid.feet[moving][1], mid.ground - 6.5);
  }
});

test("GLM can be sampled backwards and across the loop without retaining frame history", () => {
  const snapshot = (t) => {
    const s = story(t, { catchLight: true });
    return [
      s.head,
      s.shoulder,
      s.hip,
      s.hem,
      s.hands,
      s.feet,
      s.tail,
      s.bells,
      s.book,
      s.eyes,
      s.tilt,
      s.leftEar,
      s.rightEar,
      s.ribbon,
      s.hairWave,
      s.mask,
    ].flat(3);
  };
  const start = snapshot(0),
    end = snapshot(PERIOD);
  for (let i = 0; i < start.length; i++) near(start[i], end[i]);
  const sample = snapshot(5.26);
  snapshot(19.1);
  snapshot(1.2);
  assert.deepEqual(snapshot(5.26), sample);
  for (const catchLight of [false, true]) {
    let prev;
    for (let i = 0; i <= 1248; i++) {
      const s = story(i / 60, { catchLight });
      finite(s, i / 60);
      if (prev) {
        assert.ok(d(s.head, prev.head) < 7.6, `head jumped at ${i / 60}`);
        assert.ok(d(s.tail[3], prev.tail[3]) < 11, `tail jumped at ${i / 60}`);
        for (const [j, hand] of s.hands.entries()) assert.ok(d(hand, prev.hands[j]) < 8.5, `hand jumped at ${i / 60}`);
      }
      prev = s;
    }
  }
});

test("Moving the book changes the run-up and the return, without moving the light or a supporting foot", () => {
  for (const bookOffset of [-16, 0, 20]) {
    const at = (t) => story(t, { bookOffset, catchLight: true });
    near(at(0).head[0], story(0).head[0] + bookOffset);
    near(at(0).book[0], BOOK_X + bookOffset);
    near(at(PEAK).hands[1][0] + 2.4, ANCHOR);
    near(at(5.2).book[0], BOOK_X + bookOffset);
    near(at(7.68).feet[0][0], 134);
    near(at(7.86).feet[0][0], 134);
    near(at(9.41).hip[0], 69 + bookOffset);
    const pickup = at(10.79);
    near((pickup.hands[0][0] + pickup.hands[1][0]) / 2, BOOK_X + bookOffset);
    near(at(PERIOD).book[0], BOOK_X + bookOffset);
    near(at(PERIOD).head[0], at(0).head[0]);
  }
});
