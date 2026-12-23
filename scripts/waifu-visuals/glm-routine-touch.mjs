import { mountInteractions, petLimit } from "./diorama-interaction.mjs";
import { fps, response } from "./glm-routine-cels.mjs";

export function mountFoxTouch({ signal, stage, enabled, current, show, hold, restore }) {
  const pet = petLimit();
  let lastLook = -Infinity;
  return mountInteractions({
    signal,
    enabled,
    hold,
    hit(p) {
      const { part, head } = current();
      if (!part.touch || !head) return;
      const { site, touch: mode } = part;
      const high = site === "model" || site === "chart";
      const x = p.x - head.x,
        y = p.y - head.y;
      const inside = (cx, cy, w, h) => ((x - cx) / w) ** 2 + ((y - cy) / h) ** 2 <= 1;
      const sleeping = mode === "sleep";
      const zone = { site, mode, right: x >= 0, cursor: "pointer", scale: 1 };
      if (inside(0, 1, 22, 23)) return { ...zone, part: "head", stroke: 5, dwell: 90 };
      if (inside(-29, sleeping ? -9 : 1, 12, 9) || (!high && inside(28, -4, 9, 9)))
        return { ...zone, part: "ear", stroke: 7, dwell: 140, speed: 0.17 };
      if ((mode === "read" || mode === "nod") && inside(high ? 6 : 0, high ? 39 : 40, 18, 11))
        return { ...zone, part: "book" };
      const distance = Math.hypot(x, y);
      if (!sleeping && mode !== "nod" && distance < 80 && y < 22)
        return { site, mode, part: "look", passive: true, distance, stroke: 14, dwell: 110 };
    },
    begin(zone, first, pressed) {
      const { site, mode } = zone;
      if (zone.passive && first.time - lastLook < 9000) return;
      lastLook = first.time;
      function perform(name) {
        stage.dataset.interaction = name;
        const keys = response(site, mode, name, zone.right);
        const passive = name === "notice";
        const petting = name === "head";
        let down = pressed,
          due = 0,
          index = 0,
          until = 0;
        const pivot = Math.floor(keys.length / 2);
        return {
          passive,
          step(now) {
            if (now < due) return true;
            if (index >= keys.length) return false;
            const start = index,
              key = keys[index];
            show(key);
            if (petting && index === pivot && (now < until || (down && now - first.time < 2200))) {
              index -= 3;
            } else {
              index++;
              while (index < keys.length && keys[index] === key && index !== pivot) index++;
            }
            const span = index < start ? 4 : index - start;
            due = Math.max(due || now, now - 14) + (span * 1000) / fps;
            return true;
          },
          canYield(next) {
            return name !== "curl" && (next.part !== zone.part || index > keys.length - 6);
          },
          press(next, p) {
            if (!petting || next.part !== "head") return false;
            down = true;
            until = p.time + 700;
            if (index > pivot) index = pivot - 3;
            return true;
          },
          up() {
            down = false;
          },
        };
      }
      if (zone.passive) return perform("notice");
      if (zone.part === "ear") return perform("ear");
      if (zone.part === "book") return perform("book");
      return pet(zone, first, pressed, perform("head"), () => perform("curl"));
    },
    restore() {
      delete stage.dataset.interaction;
      restore();
    },
  });
}
