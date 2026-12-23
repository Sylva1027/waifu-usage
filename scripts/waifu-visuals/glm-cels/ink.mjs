// Paths use the 216 x 152 exposure field. All transforms are flattened
// into individual drawings at export. The player only holds and swaps cels.
export const ink = "#201b32",
  paper = "#f6f4ef",
  frost = "#faf6ff",
  shadow = "#b7adcd";
export const p = (d, fill = "none", edge = ink, weight = 0.65) =>
  `<path d="${d}" fill="${fill}" stroke="${edge}" stroke-width="${weight}"/>`;
export const paint = (d, fill) => p(d, fill, "none", 0);
export const line = (d, col = ink, w = 0.38) => p(d, "none", col, w);
export const place = (x, y, content, angle = 0) =>
  `<g transform="translate(${x} ${y}) rotate(${angle})">${content}</g>`;
export const mirror = (content) => `<g transform="scale(-1 1)">${content}</g>`;
export const dot = (x, y, r, col) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${col}"/>`;
export const jewel = (x, y) =>
  place(x, y, p("M0 -1.9L1.4 0L0 2L-1.4 0Z", "#cbd7fb", ink, 0.38) + paint("M0 -1L.65 0L0 1L-.76 0Z", "#3763ac"));
export const monogram = place(
  0,
  0,
  p("M-2.94 -3H3V3H-3Z", "#292034", "#c9bdd5", 0.58) + line("M-1.22 -1.24H1.18L-1.29 1.21L1.24 1.22", "#fff8fa", 0.64),
);
export const defs = `<defs>
<linearGradient id="coat" x2=".25" y2="1"><stop stop-color="#171629"/><stop offset=".54" stop-color="#423650"/><stop offset="1" stop-color="#2b233e"/></linearGradient>
<linearGradient id="fringe" x2="0" y2="1"><stop stop-color="#231e31"/><stop offset=".48" stop-color="#332940"/><stop offset=".66" stop-color="#514057"/><stop offset=".74" stop-color="#3c3049"/><stop offset="1" stop-color="#261e34"/></linearGradient>
<linearGradient id="tuft" x2=".1" y2="1"><stop stop-color="#fffffe"/><stop offset=".45" stop-color="#f4efff"/><stop offset="1" stop-color="#b2a4d0"/></linearGradient>
<linearGradient id="skin" x2="0" y2="1"><stop stop-color="#d49386"/><stop offset=".6" stop-color="#ffdfd3"/><stop offset=".8" stop-color="#fff0e8"/><stop offset="1" stop-color="#ffede5"/></linearGradient>
<linearGradient id="satin" x2="1" y2=".2"><stop stop-color="#aa9cbe"/><stop offset=".31" stop-color="#fff9ff"/><stop offset=".65" stop-color="#e7e0f3"/><stop offset="1" stop-color="#b9a9c8"/></linearGradient>
<linearGradient id="pupil" x2="0" y2="1"><stop stop-color="#20172c"/><stop offset=".48" stop-color="#4e415f"/><stop offset="1" stop-color="#c9c1da"/></linearGradient>
<radialGradient id="rouge"><stop stop-color="#f59e9a" stop-opacity=".61"/><stop offset="1" stop-color="#ffb09c" stop-opacity="0"/></radialGradient>
<radialGradient id="bell" cx=".7" cy=".22" r=".8"><stop stop-color="#fff"/><stop offset=".36" stop-color="#e9dbea"/><stop offset=".6" stop-color="#93879f"/><stop offset="1" stop-color="#393347"/></radialGradient>
</defs>`;
export const svg = (content) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="760" viewBox="0 0 216 152" stroke-linecap="round" stroke-linejoin="round">${defs}${content}</svg>`;
