import { move, clamp } from "./ink.js";

// One authored prop pose. Both fists are committed to the hard cover in
// this interval, so the book, cuffs and upper arms share its local frame.
// The pick-up and release on either end are still jointed poses.
export const UNIT = 128 / 1448;
export const COVER_ANGLE = 0.207;
const front =
  "M566 618Q591 617 623 609L622 617Q652 610 657 625L646 639L662 636L652 658L667 665Q718 647 710 679Q748 686 711 718L727 753L715 764L725 791L705 809L711 821L682 840Q675 869 651 873Q622 897 591 902L565 895L548 928L412 899L415 878Q378 874 368 825Q365 806 382 790L374 774L384 766L379 749L403 730L398 711L435 690L452 695Q440 692 442 659L463 660Q467 632 490 642L509 638L531 635Q490 611 566 618Z";
export function embrace(p, s) {
  const [x, y, , roll] = s.book;
  p.drawAt(
    [x, y],
    roll - COVER_ANGLE,
    () => {
      p.c.translate(-512, -805);
      p.c.imageSmoothingQuality = "high";
      p.clip(p.path(front), () => p.c.drawImage(p.art, 350, 603, 394, 340, 350, 603, 394, 340));
    },
    UNIT,
  );
}
export function coverGrip(book, side) {
  const [x, y, , roll] = book;
  const point = move([x, y], (side ? -6 : -51) * UNIT, (side ? 49 : 22) * UNIT, roll - COVER_ANGLE);
  return [...point, side ? Math.PI + roll - 0.27 : roll + 0.02, 0];
}

const hem =
  "M355 900L407 881L429 895L455 878L477 896L548 897L576 898L645 885L665 872L684 883Q721 868 704 932Q760 975 790 1050Q821 1121 781 1158L763 1192L745 1225L756 1278Q746 1288 727 1285Q716 1295 680 1293L640 1306L596 1302L566 1306L481 1296L422 1306L385 1298Q350 1304 335 1295L306 1288L297 1276Q219 1260 216 1239L230 1219L212 1197L237 1164L218 1150L262 1079L255 1053L315 986L368 919Z";
export function apron(p, s) {
  const { c, drawAt } = p;
  const x = s.hip[0] - 0.3 + s.skirtSway * 0.29;
  const y = Math.min(s.hip[1] + 1.67, s.hem[1] - 28.94);
  const swing =
    s.skirtSway * 0.018 + s.wind * 0.05 + clamp((s.hip[0] - s.hem[0]) * 0.019, -0.2, 0.2) * (1 - s.panel * 0.59);
  c.save();
  c.beginPath();
  const extent = s.hip[1] - 3.5;
  c.rect(x - 38, extent, 76, s.hem[1] - extent + 8.2);
  c.clip();
  drawAt(
    [x, y],
    swing,
    () => {
      c.imageSmoothingQuality = "high";
      c.translate(-535, -903);
      p.clip(p.path(hem), () => {
        c.drawImage(p.art, 194, 850, 621, 472, 194, 850, 621, 472);
        // Cover the fold normally hidden by the book when the hands are free.
        if (s.hug < 0.94) {
          c.globalAlpha *= clamp((0.94 - s.hug) * 3.5);
          p.path(
            "M372 856L690 851L688 888Q543 939 363 912Z",
            p.grad(394, 862, 660, 910, "#151120", "#342840", "#0f0c16", "#261d35"),
          );
          p.path("M385 876Q503 924 612 902", null, "#776688", 3.5);
        }
      });
    },
    UNIT,
  );
  c.restore();
}
