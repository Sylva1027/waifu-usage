// Exposure test only. Source times reference the continuous rehearsal.
// Keep the film frame number independent of the time we choose to draw.
const timing = [
  [0, 6.43, "回望"],
  [3, 6.55, "找书"],
  [5, 6.61, "合眼转头"],
  [7, 6.72, "收脚"],
  [9, 6.805, "伸手"],
  [11, 6.865, "撑住"],
  [13, 6.96, "压低"],
  [15, 7.045, "抬髋"],
  [16, 7.09, "蹬地"],
  [17, 7.14, "松手"],
  [18, 7.19, "展膝"],
  [19, 7.235, "抬肩"],
  [20, 7.295, "头跟上"],
  [22, 7.345, "起到顶"],
  [24, 7.42, "发梢跟上"],
  [26, 7.52, "再下沉"],
  [29, 7.64, "送髋"],
  [31, 7.74, "过脚"],
  [33, 7.81, "摆臂"],
  [35, 7.9, "伸脚"],
  [37, 7.98, "第一步"],
  [39, 8.04, "接住重心"],
  [41, 8.15, "换臂"],
  [44, 8.245, "第二次过脚"],
  [46, 8.35, "第二步"],
  [48, 8.415, "压膝"],
  [51, 8.55, "提脚"],
  [54, 8.655, "抬头"],
  [56, 8.78, "第三步"],
  [58, 8.84, "减速"],
  [60, 8.91, "合眼回头"],
  [61, 8.96, "肩转回"],
  [64, 9.085, "手甩出"],
  [67, 9.19, "尾巴藏身后"],
  [69, 9.29, "收脚"],
  [72, 9.41, "第四步"],
  [74, 9.49, "沉下"],
  [76, 9.58, "回弹"],
  [78, 9.67, "停稳"],
  [81, 9.79, "探向书"],
];
export const frames = 84;
const roughs = new Set([0, 5, 13, 18, 22, 31, 37, 46, 56, 64, 74, 81]);
export const exposures = timing.map(([start, time, action], i) => ({
  start,
  time,
  action,
  key: roughs.has(start),
  hold: (timing[i + 1]?.[0] ?? frames) - start,
}));

// Draw the model at constant scale so each row reads as a single shot.
// Gold numbers are the first pass of rough key drawings, not approvals.
export async function timingSheet(poses) {
  const { figure, shadows } = await import("./figure.js");
  const { story } = await import("./story.js");
  const { painter } = await import("./ink.js");
  const { loadArt } = await import("./portrait.js");
  const art = await loadArt("./glm-chibi-v1.png");
  const canvas = document.createElement("canvas");
  const w = 282,
    h = 250,
    margin = 38,
    top = 133;
  canvas.width = 8 * w + margin * 2;
  canvas.height = top + Math.ceil(poses.length / 8) * h + 32;
  const c = canvas.getContext("2d");
  const p = { ...painter(c), art };
  const label = (text, x, y, size, color, bold = false) => {
    c.fillStyle = color;
    c.font = `${(bold ? "600 " : "400 ") + size}px "Segoe UI", "Microsoft YaHei", sans-serif`;
    c.fillText(text, x, y);
  };
  c.fillStyle = "#111627";
  c.fillRect(0, 0, canvas.width, canvas.height);
  const cool = "#a2b7d8",
    warm = "#ffd098",
    white = "#f7f6ff";
  label("GLM    /    起身与折返", margin, 59, 36, white, true);
  label("24 fps     ·     3.50 秒     ·     84 帧     /     40 个姿势", margin, 101, 22, cool);
  label("金色编号先画 12 张关键姿势", canvas.width - 669, 60, 24, warm, true);
  label("蓝色编号再补过渡    ·    每格右下角为画面停留帧数", canvas.width - 669, 101, 22, cool);
  for (const [i, pose] of poses.entries()) {
    const col = i % 8,
      row = Math.floor(i / 8);
    const x = margin + w * col,
      y = top + row * h;
    const s = story(pose.time, { catchLight: true });
    c.save();
    c.beginPath();
    c.rect(x, y, w - 4, h - 5);
    c.clip();
    const g = c.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, "#232c47");
    g.addColorStop(1, "#455578");
    c.fillStyle = g;
    c.fillRect(x, y, w, h - 52);
    c.fillStyle = "#8296b944";
    c.fillRect(x, y + 176, w, 1);
    c.translate(x + w / 2 - 103 * 1.23, y + 176);
    c.scale(1.23, 1.23);
    shadows(p, s);
    figure(p, s);
    c.restore();
    c.fillStyle = "#1c2539";
    c.fillRect(x, y + h - 52, w - 4, 45);
    label(String(i + 1).padStart(2, "0"), x + 11, y + h - 22, 20, pose.key ? warm : cool, true);
    label(pose.action, x + 57, y + h - 22, 19, white);
    label(`${pose.hold} 帧`, x + w - 62, y + h - 22, 18, cool);
  }
  return canvas.toDataURL("image/png").split(",")[1];
}
