// Both polarities of the side drawing share this 941 × 1672 alpha mask.
// These paths select existing pencil marks. They never paint a new stroke.
const flyaways = `
  <g fill="white">
    <path d="M351 152 Q364 113 392 100 Q377 119 371 156 Q365 190 341 222 Q349 193 351 152Z"/>
    <path d="M386 132 Q398 96 412 95 Q402 119 400 152 Q396 181 375 197 Q384 170 386 132Z"/>
    <path d="M421 105 Q448 129 457 166 L465 195 Q445 171 436 152 Q426 132 421 105Z"/>
    <path d="M341 157 Q332 195 339 229 Q329 217 330 192 Q332 173 341 157Z"/>
    <path d="M330 213 Q337 243 354 261 L365 278 Q344 268 336 253 Q330 240 330 213Z"/>
    <path d="M484 224 Q482 250 460 274 Q477 268 489 248 L496 220Z"/>
    <path d="M471 279 Q467 311 434 337 Q455 327 471 313 L485 273Z"/>
    <path d="M518 278 Q509 313 491 338 Q511 331 523 305 L530 278Z"/>
    <path d="M548 280 Q543 326 565 376 Q542 353 535 319 Q535 300 539 281Z"/>
  </g>`;
const contours = `
  <g fill="none" stroke="white" stroke-width="12" stroke-linecap="round">
    <path d="M407 79 C373 46 426 -1 464 16 Q486 23 479 39"/>
    <path d="M355 127 Q346 85 347 52 L399 78 M472 73 L525 20 Q546 56 552 96"/>
    <path d="M355 133 C334 160 294 210 305 237 Q310 248 319 247"/>
    <path d="M577 127 Q604 102 616 126 Q623 138 616 153 M624 167 Q637 190 613 212"/>
    <path d="M593 217 C595 260 656 291 670 338 Q684 376 647 375"/>
    <path d="M641 375 C689 400 729 408 724 455 Q724 479 700 496"/>
    <path d="M763 515 Q806 537 813 588 M817 595 Q874 621 886 675 Q902 714 872 722"/>
    <path d="M203 666 C162 689 81 691 64 744 Q56 769 77 780"/>
  </g>`;

function selection(paths) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="941" height="1672" viewBox="0 0 941 1672"><defs><filter id="soft"><feGaussianBlur stdDeviation="2"/></filter></defs><g filter="url(#soft)">${paths}</g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

// The editable alpha is a(1-a): transparent paper and solid ink are fixed points.
// x/y/width/height make both selections follow the full image at every display size.
export const geminiSideInkDefs = `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute;pointer-events:none" aria-hidden="true">
  <defs><filter id="gemini-side-detail" x="0%" y="0%" width="100%" height="100%" primitiveUnits="objectBoundingBox" color-interpolation-filters="sRGB">
    <feComposite in="SourceGraphic" in2="SourceGraphic" operator="out" result="softInk"/>
    <feImage href="${selection(flyaways)}" x="0%" y="0%" width="100%" height="100%" preserveAspectRatio="none" result="hair"/>
    <feComposite in="softInk" in2="hair" operator="in" result="strays"/>
    <feComposite in="SourceGraphic" in2="strays" operator="arithmetic" k2="1" k3="-0.92" result="clean"/>
    <feImage href="${selection(contours)}" x="0%" y="0%" width="100%" height="100%" preserveAspectRatio="none" result="rim"/>
    <feComposite in="softInk" in2="rim" operator="in" result="outline"/>
    <feComposite in="clean" in2="outline" operator="arithmetic" k2="1" k3="0.78"/>
  </filter></defs>
</svg>`;
