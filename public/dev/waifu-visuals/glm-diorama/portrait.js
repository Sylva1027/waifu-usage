import { clamp, mix, move, ramp } from "./ink.js";

// The 1086 × 1448 concept is the model sheet. Jaw, lashes, nose, mouth,
// fringe and temples share ONE registration, including when the torso turns.
// Coordinates here are measured on that sheet, before the stage transform.
const UNIT = 128 / 1448;
const X = 536,
  Y = 375,
  ROLL = 0.266,
  POSE_ROLL = 0.206;
const reflection = (turn) => 1082 - 69 * turn;

// The back of the neck meets the skull in the same levelled coordinate
// system used to reflect the portrait. Its pivot shifts with the cheek.
export function skullCenter(s) {
  if (!s.reverse) return s.head;
  return move(s.head, (reflection(s.turn) - 2 * X) * UNIT, 0, s.tilt + POSE_ROLL - ROLL);
}

const skull =
  "M342 216L360 184L357 44L614 42L648 133L642 153Q669 153 688 195Q704 198 717 222L753 210L788 294L817 294L904 301L904 493L895 591L856 568L849 600L784 632L781 561Q770 581 761 586L763 529Q751 597 678 617L665 605Q637 608 619 614Q538 634 454 597L478 633Q424 635 403 589Q406 629 427 668Q351 624 341 593L308 618L238 616L236 459L271 429L300 335L308 295Q290 255 342 216Z";
const left = "M8 299L369 166L369 235L343 338L301 337L262 458L11 454Z";
const right = "M632 163L653 103L810 0H887V337L823 305L772 291L738 252L683 218Z";
// Upper lace band stays under the sliding mask.
const mask =
  "M310 298Q311 283 325 280Q319 246 344 237Q352 214 376 210Q380 184 409 191Q419 170 447 175Q461 158 489 166Q500 151 530 164Q553 151 577 167Q598 156 616 176Q644 171 653 193Q678 196 687 233L674 239L690 278Q680 317 647 313Q621 327 597 308Q567 316 550 292Q539 279 524 296Q499 289 481 305Q463 340 435 337Q418 366 389 366Q375 368 359 361Q345 372 325 351Q310 336 320 322Q310 314 310 298Z";

export async function loadArt(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

function plate(p, outline, box) {
  const { c, art } = p;
  p.clip(p.path(outline), () => c.drawImage(art, ...box, ...box));
}

function hinge(p, [x, y], r, draw) {
  p.drawAt([x, y], r, () => {
    p.c.translate(-x, -y);
    draw();
  });
}

function ears(p, s) {
  // Rotation around each root only. Do not shear either ear or move the face.
  const fold = clamp(0.55 * (s.leftEar - 0.42) + s.flex * 0.012, -0.46, 0.47);
  const lift = clamp(-0.52 * (s.rightEar - 0.72) - s.flex * 0.009, -0.23, 0.5);
  hinge(p, [308, 274], fold, () => plate(p, left, [0, 135, 384, 327]));
  hinge(p, [718, 223], lift, () => plate(p, right, [605, 0, 308, 346]));
}

function lowerMask(p, s) {
  const { c, path, grad, drawAt } = p;
  const low = s.mask;
  if (low <= 0) return;
  // Reconstruct only the hair revealed underneath the prop.
  c.save();
  c.globalAlpha *= ramp(low, 0, 0.071);
  path(
    "M304 303Q308 251 340 231Q375 184 429 177Q510 147 590 164Q675 183 692 252L670 291L656 333L630 356L594 325L579 362L565 342Q579 367 567 392L547 369L539 400L508 386L492 362L506 416L475 382L462 359L455 418L444 398L432 428L414 443L413 394L375 413L368 398L339 421L328 395L316 410Z",
    grad(360, 215, 620, 285, "#1b1623", "#392e43", "#2f2737", "#352d40", "#21182a"),
  );
  path(
    "M320 286C374 163 615 100 686 228Q541 157 445 271L450 250L416 285L422 267L388 315L391 303L354 350Q358 308 401 235Z",
    "#1815239e",
  );
  path(
    "M333 310Q361 236 420 206L383 248L407 234L375 272L393 260L348 321L358 295ZM471 246L497 213L496 224L515 210Q507 244 543 278L514 269L519 280Z",
    "#ad95b92e",
  );
  for (const [x, y, dx, dy] of [
    [336, 376, 5, 254],
    [376, 371, -1, 233],
    [402, 373, 18, 237],
    [450, 361, 11, 199],
    [493, 356, -8, 182],
    [549, 343, -36, 198],
    [580, 330, -37, 215],
    [631, 331, -48, 189],
  ]) {
    p.line(
      [
        [x, y],
        [x + dx - 4, (y + dy) * 0.5],
        [x + dx + 15, dy],
      ],
      "#100e19aa",
      3.6,
    );
  }
  path(
    "M353 321Q391 271 426 229L411 282L426 265L394 337L404 322L368 383L375 347L352 379ZM450 256L451 307L443 287L424 360L444 339L439 368L462 348L481 386L468 313L463 329ZM508 202L552 269L557 247L575 283L556 272L572 307Q548 292 532 278Z",
    "#ab8bb32e",
  );
  path("M314 319Q360 219 443 194L409 218L414 202L381 241L367 244L369 254L346 274L350 263Z", "#ffffff26");
  path("M313 287Q394 161 523 157Q633 148 686 225", null, "#100c18", 9);
  c.restore();
  const press = low * (1 - low) * 4;
  drawAt([510 + 58 * low, 258 + 229 * low], press * s.maskTilt * 0.57 - 0.04 * low, () => {
    c.translate(-510, -258);
    path(mask, "#0b0a1688", "#130f1a", 6.5);
    plate(p, mask, [288, 142, 422, 243]);
  });
}

// The following coordinates use the original eye line as their x axis.
// Only ink *inside* the two original openings is replaced when looking away.
const apertures = [
  "M400 490Q451 479 501 496Q505 511 496 527Q438 536 418 526Q404 515 400 490Z",
  "M598 495Q640 479 681 489Q673 517 661 528Q644 531 610 525Q600 516 598 495Z",
];
function look(p, s, i) {
  const { path, grad, clip, oval, dot, c } = p;
  const delta = clamp(s.gaze - 0.64, -1.6, 0.185);
  const strength = Math.max(ramp(Math.abs(delta), 0.15, 0.41), ramp(Math.abs(s.lookY), 0.21, 0.68));
  if (strength <= 0) return;
  c.save();
  c.globalAlpha *= strength;
  const slot = path(apertures[i]);
  clip(slot, () => {
    path(slot, grad(0, 487, 0, 533, "#aa96b1", "#f5ebf0", "#fffafa"));
    const ix = (i ? 654 : 474) + delta * (i ? 19.35 : 23),
      iy = 501 + s.lookY * 9.2;
    p.drawAt(
      [ix, iy],
      i ? 0.18 : -0.16,
      () => {
        const shell = oval(
          0,
          -2,
          30,
          41,
          grad(2, -15, -3, 30, "#211c2e", "#484055", "#887c92", "#c4b8c5", "#f8e4e2"),
          "#201825",
          2.6,
        );
        clip(shell, () => {
          oval(0, 16, 24, 14, p.radial(1, 24, 27, "#fff0ecbc", "#eddfec0e"));
          oval(6, 3, 4.7, 8.97, grad(4, -6, 4, 12, "#140e1e", "#52485a", "#706677"), "#362c4373", 1.3);
          oval(5.71, 3.6, 1.31, 3, "#a599a893");
          path("M-26 -7Q-17 -13 -12 -21L-13 -10Q1 -21 18 -18Q-10 -3 -25 6Z", "#20182466");
        });
        oval(8, -8, 5.36, 3.93, "#fff");
        dot(8, -2, 1.7, "#fffcea");
        oval(-23, 14, 5.2, 3, "#fffbff", null, 0, -0.55);
      },
      i ? 0.88 : 1,
      1,
    );
    path("M375 475H694L680 496Q650 492 597 503L521 510Q467 493 391 505Z", "#34213e2b");
  });
  c.restore();
}

// In the open/closed in-betweens the old lash must be hidden without
// painting the skin over the dark side locks, especially at the outer tips.
const temple = [
  "M356 478Q380 479 385 471L392 477Q392 502 403 521L387 501Z",
  "M688 472L715 478L684 499L679 508Q684 489 688 472Z",
];
const eyelid = [
  "M389 477L408 472L411 468L418 471L423 468L426 471L429 465Q451 463 468 467L474 477L472 471L479 475L487 481L485 476L498 483L506 485L510 488L511 524Q498 541 455 538Q413 536 396 507Z",
  "M587 491Q610 467 635 467L642 467L643 470L644 466L663 467L666 471L672 466L676 473L686 473Q685 499 673 522Q659 540 612 529L588 518Z",
];
function blink(p, s, i) {
  const { path, grad, c } = p;
  const close = clamp(1 - (s.eyes + (i === 0 ? s.wink : 0)));
  if (close < 0.01) return;
  c.save();
  c.globalAlpha *= ramp(close, 0.01, 0.12);
  path(temple[i], grad(0, 474, 0, 504, "#2a212e", "#3b303f", "#493944"));
  path(eyelid[i], grad(i ? 600 : 505, 494, i ? 685 : 394, 518, "#fce6e2", "#fce5e0", "#fadad4", "#f6c6be"));
  path(i ? "M678 509Q685 488 685 476" : "M402 520Q392 502 389 476", null, "#23121b", 2);
  const w = i ? 85 : 106;
  c.translate(i ? 596 : 506, 0);
  c.scale(i ? 1 : -1, 1);
  const end = mix(488, 512, close);
  const middle = mix(472, 549, close);
  const y0 = mix(497, 510, close);
  const gap = new Path2D();
  gap.moveTo(0, y0);
  gap.quadraticCurveTo(w * 0.48, middle, w, end);
  gap.lineTo(w + 5, 538);
  gap.lineTo(-3, 539);
  gap.closePath();
  if (close < 0.895) {
    p.clip(gap, () => {
      c.save();
      c.scale(i ? 1 : -1, 1);
      c.translate(i ? -596 : -506, 0);
      p.clip(p.path(apertures[i]), () =>
        hinge(p, [X, Y], ROLL, () => {
          c.drawImage(p.art, 375, 400, 365, 177, 375, 400, 365, 177);
        }),
      );
      look(p, s, i);
      path(i ? "M610 525Q655 535 668 523" : "M419 525Q436 536 496 527", null, "#924d46", 1.25);
      c.restore();
    });
  }
  const edge = new Path2D();
  edge.moveTo(-1, y0);
  edge.quadraticCurveTo(w * 0.47, middle - 17 + close * 10, w - 2, end - 11 + close * 7);
  edge.lineTo(w + 19 - 5 * close, end - 9 - 5 * close);
  edge.quadraticCurveTo(w + 4, end - 1, w + 1, end);
  edge.lineTo(w + 9, end + 2 - 5 * close);
  edge.quadraticCurveTo(w * 0.53, middle + 2, -1, y0);
  path(edge, grad(0, 500, w, 505, "#872e26", "#2a1420", "#190e17", "#150d18"));
  const fold = new Path2D();
  fold.moveTo(-2, y0 - 6);
  fold.quadraticCurveTo(w * 0.29, middle - 24 + close * 7, w * 0.67, end - 15 + close * 4);
  fold.quadraticCurveTo(w * 0.29, middle - 21 + close * 7, -2, y0 - 6);
  if (close < 0.72) path(fold, "#c0706661");
  c.restore();
}

function expression(p, s) {
  const { c, path, grad, clip, oval } = p;
  hinge(p, [X, Y], -ROLL, () => {
    for (let i = 0; i < 2; i++) {
      look(p, s, i);
      blink(p, s, i);
    }
    const surprise = ramp(s.mouth, 0, 0.16);
    const pout = clamp((0.1 - s.smile) * 1.9);
    if (!pout && !surprise) return;
    c.save();
    c.globalAlpha *= Math.max(surprise, pout);
    oval(554, 579, 27, 12, grad(532, 578, 575, 581, "#fbe4e0", "#fae5e1", "#fce6e1"));
    if (surprise > 0) {
      p.drawAt(
        [553, 576],
        0,
        () => {
          const shape = path("M-15 -1Q0 -4 15 -2C11 25 -13 25 -15 -1Z", "#832f3a", "#852b24", 2);
          clip(shape, () => {
            oval(0, 17, 15, 10, "#f98c88");
            oval(-2, -4, 15, 5, "#fffdf7");
          });
        },
        0.38 + 0.61 * s.mouth,
        s.mouth * 1.32,
      );
    } else {
      path("M537 583Q548 577 553 580M557 579Q564 578 569 583", null, "#903f38", 1.93);
    }
    c.restore();
  });
}

// Leftward three-quarter cel. Work in the level eye line. The central
// drawing turns over as one piece on a blink; the Z, cords and ear roots
// stay on the character's own side. The near and far locks change shape.
function faceLeft(p, s) {
  const { c, path, grad } = p;
  const source = () => hinge(p, [X, Y], ROLL, () => c.drawImage(p.art, 0, 0));
  hinge(p, [X, Y], -ROLL, () => {
    const angle = s.turn;
    const offset = reflection(angle);
    path(
      "M264 392Q267 209 429 159Q602 85 744 242Q838 360 776 564L713 611L667 569L547 598L318 559Q268 501 264 392Z",
      grad(267, 388, 738, 382, "#463c58", "#181427", "#32273d", "#151222"),
      "#150f1e",
      5,
    );
    path(
      "M333 266Q172 436 277 556C242 490 265 460 294 410C273 485 314 583 367 585Q309 484 354 350Z",
      grad(228, 416, 339, 421, "#4e446a", "#1e1828", "#3f3144", "#171223"),
      "#170f22",
      4,
    );
    c.save();
    c.translate(offset, 0);
    c.scale(-1, 1);
    // Carry the lashes, cheeks, bangs and jaw through the same reflection.
    p.clip(
      path(
        "M343 327L492 335L516 300L567 300L603 342L670 352L656 358Q701 432 709 477L698 490L687 529L666 580Q630 621 550 628Q458 620 403 578L364 558Q320 492 343 291Z",
      ),
      source,
    );
    hinge(p, [X, Y], ROLL, () => expression(p, { ...s, gaze: -s.gaze }));
    c.restore();
    // New foreshortened lock on the far cheek and a longer sweep on the near one.
    c.save();
    c.translate(offset - 1013, 0);
    path(
      "M310 260Q237 439 299 531L290 491Q326 566 374 575Q317 552 314 451L354 347L390 292Z",
      grad(247, 398, 338, 428, "#191526", "#4e3e5b", "#1f1729", "#31283a"),
      "#17111d",
      4,
    );
    path("M290 357Q253 456 311 514Q278 426 320 324Z", "#8467914d");
    path(
      "M606 235Q682 378 617 539L609 555L637 539Q628 574 602 589Q664 602 711 508L700 539Q774 444 720 306Z",
      grad(605, 372, 757, 408, "#191426", "#44364e", "#181326", "#2a223a", "#13111c"),
      "#180e1d",
      4,
    );
    path("M637 331Q671 456 637 523Q684 456 649 337ZM679 351Q723 473 650 536L681 492L666 504Z", "#a185ac35");
    path("M666 441Q678 529 607 587M658 365Q742 546 637 613", null, "#181224", 3.8);
    c.restore();
    c.translate(-22 * angle, 0);
    path(
      "M371 269L620 263L669 354L612 338L577 314L537 299L489 295L461 330L375 337Z",
      grad(389, 300, 635, 343, "#261b37", "#41314b", "#21172b", "#312539", "#181425"),
    );
    path("M382 309Q414 346 447 323M462 340Q492 279 548 297M520 290Q539 309 561 343", null, "#1a1022", 3);
    p.clip(
      path(
        "M288 240Q375 96 566 100Q673 95 740 207L741 269L703 277L697 340Q637 359 610 331Q559 290 495 296Q412 358 322 310Z",
      ),
      source,
    );
    c.translate(22 * angle, 0);
    p.clip(
      path("M669 372L696 285L790 271L807 350L890 401L897 614L862 612L875 706L697 688L695 575L696 450L661 405Z"),
      source,
    );
    hinge(p, [X, Y], ROLL, () => chimes(p, s));
  });
}

export function portrait(p, s) {
  const { c, drawAt } = p;
  const angle = s.tilt + POSE_ROLL;
  drawAt(
    s.head,
    angle,
    () => {
      c.translate(-X, -Y);
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = "high";
      p.path("M277 371Q292 279 333 221L365 179L437 265L410 400L300 422Z", "#241e2a");
      if (!s.reverse) p.path("M567 128Q653 104 752 201L778 284L629 253Z", "#211a2d");
      ears(p, s);
      if (s.reverse) return faceLeft(p, s);
      plate(p, skull, [214, 41, 694, 641]);
      expression(p, s);
      chimes(p, s);
      lowerMask(p, s);
    },
    UNIT,
  );
}

// The two chimes are anchored beyond the right cheek. A shared swing and
// a smaller independent lag keep the pair clear of the lash on impact.
function chimes(p, s) {
  const { c, path, line, grad } = p;
  const arc = clamp((s.bells[0] - 0.032) * 0.39 - (s.tilt + POSE_ROLL) * 0.57, -0.28, 0.018);
  const after = clamp((s.bells[1] + 0.125 - s.bells[0]) * 0.18, -0.053, 0.015);
  c.save();
  // Exposed ribbon under the original cords.
  path(
    "M741 316L762 315L808 379L842 461L852 515L819 520L803 516L775 535L741 531L723 506L725 475L751 438Z",
    grad(749, 426, 836, 418, "#221c2c", "#0d0d1a", "#1d2542", "#131423", "#3a3146"),
  );
  path("M755 327Q785 425 797 577L805 573Q785 412 755 327Z", "#e9e6f8");
  path("M768 331L807 376L845 556L838 556L811 415L783 363Z", "#2a3150");
  path("M755 347L762 387L746 540L763 517L772 425Z", "#100f1d");
  line(
    [
      [783, 351],
      [805, 394],
      [834, 530],
    ],
    "#d5d8f5",
    3.7,
  );
  line(
    [
      [763, 338],
      [785, 408],
      [792, 501],
    ],
    "#244c96",
    4,
  );
  const bell = (from, center, tilt, outline, box) => {
    hinge(p, from, tilt, () => {
      const ring = [center[0], center[1] - 41];
      line([from, ring], "#090914", 9);
      line([from, ring], "#faf6ff", 4.3);
      plate(p, outline, box);
    });
  };
  bell(
    [758, 309],
    [814, 482],
    arc + after,
    "M787 443Q792 435 802 437L812 450Q841 449 845 479L841 481Q841 514 805 518L790 511L781 475Q784 464 794 452Z",
    [777, 427, 75, 97],
  );
  bell(
    [747, 309],
    [761, 498],
    arc,
    "M751 457Q754 440 768 451L769 463Q789 466 794 489L798 502L793 504Q789 532 760 532Q732 531 728 505L725 504L728 494Q729 471 753 464Z",
    [720, 440, 84, 102],
  );
  c.restore();
}
