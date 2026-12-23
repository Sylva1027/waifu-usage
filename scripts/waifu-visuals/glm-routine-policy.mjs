import { action, bookend, still } from "./glm-routine-cels.mjs";

// A decision belongs to a supported posture. Check the current theme and
// reachable corners again there, never redirect a launch in midair.
export function createGlmPolicy(story, random = Math.random, opening) {
  let day, model, chart, glint;
  const range = (lo, hi) => lo + (hi - lo) * random();
  const rest = (site, mode, min, max) => still(site, mode, range(min, max));
  const pounce = () => ({ take: "pounce", site: "pillow", to: "floor", count: story.count });

  function* read(site, quick = false, introductory = false) {
    const floor = site === "floor";
    const rounds = quick ? 1 : floor ? (day ? 3 : 2) : 1;
    for (let i = 0; i < rounds; i++) {
      if (i === 0 && introductory) yield rest(site, "read", 8, 10);
      else yield quick ? rest(site, "read", 2, 3) : day ? rest(site, "read", 4, 8) : rest(site, "read", 2.2, 5);
      yield action(site, "page");
      if (!quick && random() < (day ? 0.78 : 0.14)) {
        yield action(site, "drowse");
        yield day ? rest(site, "nod", 5, 11) : rest(site, "nod", 1, 2.5);
        yield action(site, "rouse");
      }
    }
    yield quick ? rest(site, "read", 1.4, 2) : day ? rest(site, "read", 3, 6) : rest(site, "read", 1.5, 3.5);
  }

  function* visit(site, quick, alreadySeated = false) {
    if (!alreadySeated) yield action(site, "perch");
    yield* read(site, quick, alreadySeated);
    yield action(site, "rise");
  }

  function* climb(from, first = false, quick = false) {
    // Launch upward from the ribbon, return by the same two corners.
    if (from === "floor") {
      yield action("floor", "turn");
      yield action("floor", "jump", "model");
    }
    if (from === "model" || (from === "floor" && (quick || !chart || random() < (day ? 0.8 : 0.45))))
      yield* visit("model", quick, from === "model");
    else if (from === "floor") yield rest("model", "pause", 0.6, 1.8);
    if (from === "chart" || (chart && (quick || (!day && first) || random() < (day ? 0.32 : 0.74)))) {
      if (from !== "chart") yield action("model", "jump", "chart");
      yield* visit("chart", quick, from === "chart");
      yield action("chart", "drop", "model");
      if (!quick && random() < (day ? 0.4 : 0.15)) yield* visit("model", true);
      else yield rest("model", "pause", 0.7, 1.8);
    }
    yield action("model", "drop", "floor");
    yield action("floor", "return");
  }

  function* sleep(inBed = false, introductory = false) {
    if (!inBed) {
      yield action("floor", "walk", "bedside");
      yield action("bedside", "turn");
      yield bookend(story, false);
    }
    const depth = random();
    for (let i = 0; i < (day ? 3 + Math.floor(depth * 4) : 1 + Math.floor(depth * 2)); i++) {
      if (!i && introductory) yield rest("pillow", "sleep", 8, 10);
      else yield day ? rest("pillow", "sleep", 4, 9) : rest("pillow", "sleep", 1.5, 4);
      yield action("pillow", "dream");
    }
    if (glint && random() < (day ? 0.22 : 0.75)) yield pounce();
    else {
      yield bookend(story, true);
      yield action("bedside", "back", "floor");
      yield action("floor", "return");
    }
  }

  function* visits() {
    let first = true,
      seated = true;
    if ((opening === "model" && model) || (opening === "chart" && chart) || (opening === "jump" && model)) {
      yield* climb(opening === "jump" ? "floor" : opening, true, opening === "jump");
      first = seated = false;
    } else if (opening === "pounce" && glint) {
      yield pounce();
      seated = false;
    } else if (opening === "sleep" || (day && !opening)) {
      yield* sleep(true, opening === "sleep");
      seated = false;
    }
    // Ground habits dominate. A climb never jumps directly into another
    // climb. A return from the high perch always has a quiet interval.
    let sinceNap = 0,
      sinceClimb = 0;
    while (true) {
      if (!seated) {
        yield rest("floor", "hug", 1, 2.5);
        yield action("floor", "sit");
      }
      yield* read("floor", first && !day && !opening, first && opening === "read");
      yield action("floor", "stand");
      yield action("floor", "look");
      yield rest("floor", "hug", 1.2, 3.2);
      if (model && ((first && !day) || sinceClimb >= 3 || random() < (day ? 0.2 : 0.7))) {
        yield* climb("floor", first);
        sinceClimb = 0;
        yield rest("floor", "hug", 1.8, 4.3);
      } else sinceClimb++;
      if (day || sinceNap >= 2 || random() < 0.64) {
        yield* sleep();
        sinceNap = 0;
      } else sinceNap++;
      first = seated = false;
    }
  }
  const plan = visits();
  return (theme, layout) => {
    day = theme === "light";
    model = layout.canClimb;
    chart = model && layout.canSummit;
    glint = layout.canPounce;
    return plan.next().value;
  };
}
