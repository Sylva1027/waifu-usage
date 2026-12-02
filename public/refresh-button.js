const ROTATION_MS = 2200;
const BREATH_MS = 6000;
const ANGULAR_SPEED = 360 / ROTATION_MS;
const TURN = 2 * Math.PI;
const SCALE_MIDDLE = 0.9975;
const SCALE_AMPLITUDE = 0.0375;

// Cubic interpolation carries the live velocity into the return and reaches rest at zero velocity.
function settle(from, to, velocity, duration, progress) {
  const remaining = 1 - progress;
  return to + remaining ** 2 * ((from - to) * (1 + 2 * progress) + velocity * duration * progress);
}

function frames(steps, sample) {
  return Array.from({ length: steps + 1 }, (_, index) => sample(index / steps));
}

export function mountRefreshButton(button) {
  const rotor = button.querySelector(".manual-refresh-rotor");
  const pulse = button.querySelector(".manual-refresh-pulse");
  if (!rotor || !pulse) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const events = new AbortController();
  const options = { signal: events.signal };
  let focused = document.hasFocus();
  let busy = false;
  let spin;
  let breath;
  let phase = 0;

  function clear() {
    if (spin) {
      spin.onfinish = null;
      spin.cancel();
    }
    breath?.cancel();
    spin = breath = undefined;
  }

  function start() {
    const angle = (parseFloat(getComputedStyle(rotor).rotate) || 0) % 180;
    const scale = parseFloat(getComputedStyle(pulse).scale) || 1;
    phase = Math.asin(Math.max(-1, Math.min(1, (scale - SCALE_MIDDLE) / SCALE_AMPLITUDE)));
    clear();
    spin = rotor.animate([{ rotate: `${angle}deg` }, { rotate: `${angle + 360}deg` }], {
      duration: ROTATION_MS,
      iterations: Infinity,
    });
    breath = pulse.animate(
      frames(48, (t) => ({ scale: String(SCALE_MIDDLE + SCALE_AMPLITUDE * Math.sin(phase + TURN * t)) })),
      { duration: BREATH_MS, iterations: Infinity },
    );
  }

  function finish() {
    const angle = (parseFloat(getComputedStyle(rotor).rotate) || 0) % 180;
    const scale = parseFloat(getComputedStyle(pulse).scale) || 1;
    const breathVelocity =
      (SCALE_AMPLITUDE * TURN * Math.cos(phase + (TURN * breath.currentTime) / BREATH_MS)) / BREATH_MS;
    // The two arrows have the same appearance every half turn. Aim near the direction of travel.
    const rest = Math.round((angle + 12) / 180) * 180;
    const duration = Math.max(520, (2 * Math.abs(rest - angle)) / ANGULAR_SPEED);
    clear();
    spin = rotor.animate(
      frames(36, (t) => ({ rotate: `${settle(angle, rest, ANGULAR_SPEED, duration, t)}deg` })),
      duration,
    );
    breath = pulse.animate(
      frames(36, (t) => ({ scale: String(settle(scale, 1, breathVelocity, duration, t)) })),
      duration,
    );
    spin.onfinish = clear;
  }

  function sync() {
    const visible = focused && !document.hidden && !reduced.matches;
    button.toggleAttribute("data-refresh-motion-paused", !visible);
    if (reduced.matches || (!visible && !busy)) clear();
    else if (!visible) {
      spin?.pause();
      breath?.pause();
    } else if (busy) {
      if (spin) {
        spin.play();
        breath.play();
      } else start();
    }
  }

  window.addEventListener(
    "focus",
    () => {
      focused = true;
      sync();
    },
    options,
  );
  window.addEventListener(
    "blur",
    () => {
      focused = false;
      sync();
    },
    options,
  );
  document.addEventListener("visibilitychange", sync, options);
  reduced.addEventListener("change", sync, options);
  sync();

  return {
    setBusy(active) {
      if (busy === active) return;
      busy = active;
      button.toggleAttribute("data-refreshing", busy);
      button.setAttribute("aria-busy", String(busy));
      if (busy) {
        if (focused && !document.hidden && !reduced.matches) start();
      } else if (spin && focused && !document.hidden && !reduced.matches) finish();
      else clear();
    },
    dispose() {
      events.abort();
      clear();
    },
  };
}
