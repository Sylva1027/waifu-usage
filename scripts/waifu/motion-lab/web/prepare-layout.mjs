// Numeric rectangles and a coordinate transform captured on a wide desk.
// This restores no content or actor choices. Shared within this testing tab.
export async function test() {
  const d = await (await fetch("./desk.json")).json();
  if (!d.chain?.lower || d.theme !== "dark") throw Error("Invalid layout");
  sessionStorage.setItem("waifu-lab-layout-desk", JSON.stringify(d));
  return { width: d.width, height: d.height, theme: d.theme };
}
