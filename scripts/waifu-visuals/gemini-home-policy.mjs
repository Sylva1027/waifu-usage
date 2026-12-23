// Decisions happen only between takes, with both cat and chain at rest.
export function createGeminiPolicy(random = Math.random, opening) {
  let sleepy, ledgeReady;
  const rest = (take, min, max) => ({ take, count: Math.round(12 * (min + random() * (max - min))) });

  function* sleepOnLedge(alreadyAsleep = false) {
    if (!alreadyAsleep) yield { take: "ledge", count: 256 };
    const depth = random();
    const dayLoops = 6 + Math.floor(depth * 7);
    const nightLoops = 1 + Math.floor(depth * 3);
    let loops = 0;
    let sleptInLight = false;
    // Each loop ends on the drawing that opens the wake-up. If the rim
    // has scrolled away from the chain, stay curled up until she can reach it.
    do {
      sleptInLight ||= sleepy;
      yield { take: "sleep", count: 44 };
      loops++;
    } while (!ledgeReady || (sleepy ? loops < dayLoops : !sleptInLight && loops < nightLoops));
    yield { take: "wake", count: 216 };
  }

  function* visits() {
    // Optional preview links start on a stable drawing. Later visits
    // always follow the same policy as the default page.
    let first = true;
    if (opening === "sleep" && ledgeReady) {
      yield* sleepOnLedge(true);
      first = false;
    }
    while (true) {
      if (!first || opening !== "c") {
        if (!first) yield sleepy ? rest("rest-a", 5, 8) : rest("rest-a", 1.5, 4);
        for (let gust = 1; gust <= 3; gust++) {
          yield { take: "swing", count: 108 };
          yield sleepy ? rest("rest-a", 4.5, 7) : rest("rest-a", 1, 4);
          if (first || sleepy || gust === 3 || random() < (gust === 1 ? 0.45 : 0.75)) break;
        }
        yield { take: "slide", count: 108 };
      }

      // On shorter visits she can just look around. Never repeat the same
      // skirt adjustment twice on one visit to the lower star.
      const brief = !sleepy && !first && random() >= 0.65;
      if (sleepy) yield rest("rest-c", 0.25, 0.75);
      else if (brief) yield rest("rest-c", 4, 8);
      else yield first ? rest("rest-c", 0.25, 1.5) : rest("rest-c", 1, 3.5);

      let tidied = false;
      if (!sleepy && !brief) {
        tidied = true;
        yield { take: "idle-c", count: 144 };
        yield rest("rest-c", 0.75, 4);
      }
      let toLedge = !sleepy && !first && ledgeReady && random() < 0.1;
      for (let nap = 1; sleepy && nap <= 3; nap++) {
        yield { take: "nap-c", count: 240 };
        yield sleepy ? rest("rest-c", 3, 7) : rest("rest-c", 0.5, 1.5);
        toLedge = sleepy && nap === 1 && ledgeReady && (first || random() < 0.7);
        if (toLedge || !sleepy || nap === 3 || random() < (nap === 1 ? 0.1 : 0.45)) break;
        if (!tidied && random() < 0.4) {
          tidied = true;
          yield { take: "idle-c", count: 144 };
          yield sleepy ? rest("rest-c", 2, 4) : rest("rest-c", 0.5, 1.5);
        }
      }
      if (toLedge) yield* sleepOnLedge();
      else yield { take: "climb", count: 180 };
      first = false;
    }
  }

  const plan = visits();
  return function next(theme = "dark", canUseLedge = false) {
    sleepy = theme === "light";
    ledgeReady = canUseLedge;
    return plan.next().value;
  };
}
