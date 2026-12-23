// Visible only while recording browser gestures for an offline review.
export function cursor() {
  const pointer = document.createElement("div");
  pointer.style.cssText =
    "pointer-events:none;position:fixed;left:0;top:0;z-index:1000;filter:drop-shadow(0 1px 1.3px #13081c88)";
  pointer.innerHTML =
    '<div style="position:absolute;left:-10px;top:-10px;border:1px solid #fff;border-radius:100%;width:20px;height:20px;background:#d19aeb42;opacity:0"></div>' +
    '<div style="position:absolute;width:13px;height:18px;background:white;clip-path:polygon(0 0,100% 60%,59% 64%,78% 92%,50% 100%,32% 71%,0 92%)"></div>' +
    '<div style="position:absolute;left:1.3px;top:2.5px;width:9px;height:14px;background:#211822;clip-path:polygon(0 0,100% 60%,54% 62%,77% 94%,54% 100%,31% 67%,0 87%)"></div>';
  document.body.append(pointer);
  window.addEventListener("pointermove", (e) => {
    pointer.style.transform = `translate(${e.clientX}px,${e.clientY}px)`;
  });
  window.addEventListener("pointerdown", () => {
    pointer.firstElementChild.style.opacity = "1";
  });
  window.addEventListener("pointerup", () => {
    pointer.firstElementChild.style.opacity = "0";
  });
}
