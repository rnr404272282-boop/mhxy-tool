// 梦幻西游 捉鬼地图数据与 Canvas 渲染逻辑（完全本地化）

export const SMALL_GHOST_MAPS = [
  { name: "长寿村", h: 209, w: 160, src: "./assets/map/cs.png" },
  { name: "女儿村", h: 143, w: 127, src: "./assets/map/ne.png" },
  { name: "傲来国", h: 150, w: 223, src: "./assets/map/al.png" },
  { name: "朱紫国", h: 119, w: 192, src: "./assets/map/zz.png" },
  { name: "建邺城", h: 143, w: 287, src: "./assets/map/jy.png" },
  { name: "宝象国", h: 119, w: 159, src: "./assets/map/bx.png" },
  { name: "普陀山", h: 71, w: 95, src: "./assets/map/pt.png" },
  { name: "五庄观", h: 74, w: 99, src: "./assets/map/wz.png" },
  { name: "西梁女国", h: 123, w: 163, src: "./assets/map/xl.png" },
  { name: "江南野外", h: 119, w: 159, src: "./assets/map/jnyw.png" },
  { name: "大唐境外", h: 118, w: 639, src: "./assets/map/dtjw.png" },
];

export const BIG_GHOST_MAPS = [
  { name: "北俱芦洲", h: 169, w: 227, src: "./assets/map/bj.png" },
  { name: "碗子山", h: 190, w: 95, src: "./assets/map/wzs.png" },
  { name: "天宫", h: 167, w: 251, src: "./assets/map/tg.png" },
  { name: "花果山", h: 119, w: 159, src: "./assets/map/hgs.png" },
  { name: "波月洞", h: 143, w: 95, src: "./assets/map/byd.png" },
  { name: "麒麟山", h: 142, w: 190, src: "./assets/map/qls.png" },
  { name: "女娲神迹", h: 142, w: 191, src: "./assets/map/nw.png" },
  { name: "海底迷宫一层", h: 47, w: 63, src: "./assets/map/h1.png" },
  { name: "地狱迷宫三层", h: 89, w: 119, src: "./assets/map/d3.png" },
];

export const ALL_GHOST_MAPS = [...SMALL_GHOST_MAPS, ...BIG_GHOST_MAPS];

export const BAOTU_MAPS = [
  { name: "长寿村", h: 209, w: 160, src: "./assets/map/cs.png" },
  { name: "傲来国", h: 150, w: 223, src: "./assets/map/al.png" },
  { name: "朱紫国", h: 119, w: 192, src: "./assets/map/zz.png" },
  { name: "西梁女国", h: 123, w: 163, src: "./assets/map/xl.png" },
  { name: "建邺城", h: 143, w: 287, src: "./assets/map/jy.png" },
  { name: "化生寺", h: 95, w: 127, src: "./assets/map/hs.png" },
  { name: "大唐国境", h: 335, w: 350, src: "./assets/map/gj.png" },
  { name: "东海湾", h: 119, w: 119, src: "./assets/map/dhw.png" },
  { name: "女儿村", h: 143, w: 127, src: "./assets/map/ne.png" },
  { name: "长寿郊外", h: 166, w: 191, src: "./assets/map/csjw.png" },
  { name: "花果山", h: 119, w: 159, src: "./assets/map/hgs.png" },
  { name: "狮驼岭", h: 98, w: 131, src: "./assets/map/stl.png" },
  { name: "普陀山", h: 71, w: 95, src: "./assets/map/pt.png" },
  { name: "江南野外", h: 119, w: 159, src: "./assets/map/jnyw.png" },
  { name: "地府", h: 119, w: 159, src: "./assets/map/df.png" },
];

const FLAGS_CS = [
  "16,195","16,165","16,135","16,105","16,75","16,45","16,15",
  "48,195","48,165","48,135","48,105","48,75","48,45","48,15",
  "80,195","80,165","80,135","80,105","80,75","80,45","80,15",
  "112,195","112,165","112,135","112,105","112,75","112,45","112,15",
  "144,195","144,165","144,135","144,105","144,75","144,45","144,15",
];

const FLAGS_AL = [
  "16,135","48,135","80,135","112,135","144,135","176,135","208,135",
  "16,105","48,105","80,105","112,105","144,105","176,105","208,105",
  "16,75","48,75","80,75","112,75","144,75","176,75","208,75",
  "16,45","48,45","80,45","112,45","144,45","176,45","208,45",
  "16,15","48,15","80,15","112,15","144,15","176,15","208,15",
];

const FLAGS_ZZ = [
  "13,12","40,12","68,12","95,12","122,12","150,12","177,12",
  "13,36","40,36","68,36","95,36","122,36","150,36","177,36",
  "16,60","48,60","80,60","112,60","144,60","176,60","61,46",
  "13,84","40,84","68,84","95,84","122,84","150,84","177,84",
  "13,108","40,108","68,108","95,108","122,108","150,108","177,108",
];

const imageCache = new Map();

export async function loadMapImage(src) {
  if (imageCache.has(src)) return imageCache.get(src);
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(`无法加载地图: ${src}`));
    el.src = src;
  });
  imageCache.set(src, img);
  return img;
}

export function parsePos(posStr) {
  const m = String(posStr || "").trim().match(/^(\d{1,3})\D+(\d{1,3})$/);
  if (!m) return { x: -1, y: -1 };
  return { x: parseInt(m[1], 10), y: parseInt(m[2], 10) };
}

function drawDot(ctx, x, y, { size = 15, color = "#FF5722", border = "#FFF", borderWidth = 2 } = {}) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, size / 2, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.strokeStyle = border;
  ctx.lineWidth = borderWidth;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawFlagsAndGrid(ctx, mapInfo, xScale, yScale, width, height) {
  const render = (flags, lines, vertical) => {
    flags.forEach((coord) => {
      const [fx, fy] = coord.split(",").map(Number);
      drawDot(ctx, fx * xScale, (mapInfo.h - fy) * yScale, { color: "#ccc", size: 10 });
    });
    lines.forEach((pos) => {
      ctx.beginPath();
      if (vertical) {
        ctx.moveTo(Math.trunc(pos * xScale), 0);
        ctx.lineTo(Math.trunc(pos * xScale), height);
      } else {
        ctx.moveTo(0, Math.trunc((mapInfo.h - pos) * yScale));
        ctx.lineTo(width, Math.trunc((mapInfo.h - pos) * yScale));
      }
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  };

  if (mapInfo.name === "长寿村") render(FLAGS_CS, [32, 64, 96, 128], true);
  else if (mapInfo.name === "朱紫国") render(FLAGS_ZZ, [93, 69, 45, 21], false);
  else if (mapInfo.name === "傲来国") render(FLAGS_AL, [27, 57, 87, 117], false);
}

function drawRangeBox(ctx, x, y, xScale, yScale, canvasWidth, canvasHeight, color) {
  const cx = x * xScale;
  const cy = canvasHeight - y * yScale;
  const rx = 50 * xScale;
  const ry = 50 * yScale;
  const left = Math.trunc(Math.max(1, cx - rx));
  const right = Math.trunc(Math.min(canvasWidth - 1, cx + rx));
  const top = Math.trunc(Math.max(1, cy - ry));
  const bottom = Math.trunc(Math.min(canvasHeight - 1, cy + ry));
  const w = right - left;
  const h = bottom - top;
  if (w <= 0 || h <= 0) return;

  ctx.strokeStyle = color || "rgba(255, 0, 0, 0.3)";
  ctx.lineWidth = 2;
  ctx.strokeRect(left, top, w, h);
}

function drawHighProbAreas(ctx, x, y, xScale, yScale, mapInfo, color) {
  const rects = [];
  if (x < y) rects.push([x - 50, y + 50]);
  if (x > 150 && y > 150) rects.push([x, y + 50]);
  if ((x < 150 && y < 150) || ["普陀山", "五庄观"].includes(mapInfo.name)) rects.push([x - 50, y]);
  if (x > y || (x > 150 && y < 50)) rects.push([x, y]);

  rects.forEach(([rx, ry]) => {
    ctx.save();
    ctx.fillStyle = `${color}70`;
    ctx.fillRect(
      Math.floor(rx * xScale),
      Math.floor((mapInfo.h - ry) * yScale),
      Math.ceil(50 * xScale),
      Math.ceil(50 * yScale)
    );
    ctx.restore();
  });
}

export async function renderGhostMap(canvas, { mapInfo, pos, color, gray, showFlags, showHighProb, showBox = true }) {
  if (!canvas || !mapInfo) return;
  const img = await loadMapImage(mapInfo.src);
  const w = img.width;
  const h = img.height;
  if (!w || !h) return;

  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);

  if (gray) {
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      d[i] = g;
      d[i + 1] = g;
      d[i + 2] = g;
    }
    ctx.putImageData(imgData, 0, 0);
  }

  const xScale = w / mapInfo.w;
  const yScale = h / mapInfo.h;

  if (showFlags) {
    drawFlagsAndGrid(ctx, mapInfo, xScale, yScale, w, h);
  }

  const { x, y } = parsePos(pos);
  if (x !== -1 && y !== -1) {
    if (showBox) {
      if (showHighProb) {
        drawHighProbAreas(ctx, x, y, xScale, yScale, mapInfo, color);
      }
      drawRangeBox(ctx, x, y, xScale, yScale, w, h, color);
    }
    drawDot(ctx, x * xScale, (mapInfo.h - y) * yScale, { color });
  }
}
