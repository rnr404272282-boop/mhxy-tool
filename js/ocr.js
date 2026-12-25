// 梦幻西游 800x600 任务追踪本地 PP-OCRv4 (ONNX Runtime Web) 识别引擎
import { SMALL_GHOST_MAPS, BIG_GHOST_MAPS, BAOTU_MAPS } from "./maps.js";
import { LocalPPOcr } from "./ppocr.js";

export const DEFAULT_ROI_800X600 = { x: 0.74, y: 0.22, w: 0.255, h: 0.42 };

const CHAR_ALIASES = {
  "回": "国",
  "口": "国",
  "材": "村",
  "邮": "邺",
  "邦": "邺",
  "做": "傲",
  "佗": "陀",
  "蜗": "娲",
  "官": "观",
};

function normalizeText(str) {
  return String(str || "")
    .replace(/[()（）【】[\]]/g, " ")
    .replace(/[，、。．]/g, ",")
    .split("")
    .map((ch) => CHAR_ALIASES[ch] || ch)
    .join("");
}

function stripCjkSpaces(str) {
  return String(str || "").replace(/([\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, "$1");
}

function findBestMapFuzzy(text, mapList) {
  const clean = stripCjkSpaces(normalizeText(text)).replace(/\s+/g, "");
  for (const m of mapList) {
    if (clean.includes(m.name)) return m;
  }
  let best = null;
  let bestScore = 0;
  for (const m of mapList) {
    const chars = [...m.name];
    let hit = 0;
    for (const c of chars) {
      if (clean.includes(c)) hit++;
    }
    const score = hit / chars.length;
    if (hit >= 2 && score >= 0.65 && score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

export function parseBaotuTaskFromText(rawText) {
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // 合并换行（解决 "化生\n寺"、"东\n海湾" 等自动换行）
  const joined = stripCjkSpaces(normalizeText(lines.join("")));

  // 1. 精确匹配地图名 + 紧随其后的坐标
  for (const m of BAOTU_MAPS) {
    const idx = joined.indexOf(m.name);
    if (idx === -1) continue;
    const afterMap = joined.slice(idx + m.name.length);
    const coordMatch =
      afterMap.match(/(\d{1,3})\s*[,:.\s]\s*(\d{1,3})/) ||
      joined.match(/(\d{1,3})\s*[,:.\s]\s*(\d{1,3})/);
    if (!coordMatch) continue;
    const x = parseInt(coordMatch[1], 10);
    const y = parseInt(coordMatch[2], 10);
    if (x >= 0 && y >= 0 && x <= m.w + 15 && y <= m.h + 15) {
      return { map: m, pos: `${x},${y}` };
    }
  }

  // 2. 模糊兜底
  const fuzzyMap = findBestMapFuzzy(joined, BAOTU_MAPS);
  if (fuzzyMap) {
    const coordMatch = joined.match(/(\d{1,3})\s*[,:.\s]\s*(\d{1,3})/);
    if (coordMatch) {
      const x = parseInt(coordMatch[1], 10);
      const y = parseInt(coordMatch[2], 10);
      if (x >= 0 && y >= 0 && x <= fuzzyMap.w + 15 && y <= fuzzyMap.h + 15) {
        return { map: fuzzyMap, pos: `${x},${y}` };
      }
    }
  }
  return null;
}

export function parseGhostTasksFromText(rawText) {
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const joined = stripCjkSpaces(normalizeText(lines.join("")))
    .replace(/海底迷宫1层/g, "海底迷宫一层")
    .replace(/地狱迷宫3层/g, "地狱迷宫三层");

  const findForList = (mapList) => {
    // 1. 遍历所有精确命中位置（避免前置无关任务提到地名但无坐标时截胡）
    for (const m of mapList) {
      let from = 0;
      while (true) {
        const idx = joined.indexOf(m.name, from);
        if (idx === -1) break;
        from = idx + m.name.length;
        const windowText = joined.slice(from, from + 40);
        const coordMatch = windowText.match(/(\d{1,3})\s*[,:.\s]\s*(\d{1,3})/);
        if (!coordMatch) continue;
        const x = parseInt(coordMatch[1], 10);
        const y = parseInt(coordMatch[2], 10);
        // 捉鬼坐标带有 ±50 随机偏移（如五庄观 99x74 会出现 139,75），放宽上限至 +60
        if (x >= 0 && y >= 0 && x <= m.w + 60 && y <= m.h + 60) {
          return { map: m, pos: `${x},${y}` };
        }
      }
    }

    // 2. 模糊兜底（防止个别生僻字错识，如 "建邺城"、"女娲神迹"）
    const fuzzyMap = findBestMapFuzzy(joined, mapList);
    if (fuzzyMap) {
      const coordMatch = joined.match(/(\d{1,3})\s*[,:.\s]\s*(\d{1,3})/);
      if (coordMatch) {
        const x = parseInt(coordMatch[1], 10);
        const y = parseInt(coordMatch[2], 10);
        if (x >= 0 && y >= 0 && x <= fuzzyMap.w + 60 && y <= fuzzyMap.h + 60) {
          return { map: fuzzyMap, pos: `${x},${y}` };
        }
      }
    }
    return null;
  };

  return {
    small: findForList(SMALL_GHOST_MAPS),
    big: findForList(BIG_GHOST_MAPS),
  };
}

export class ScreenGhostRecognizer {
  constructor({ onResult, onStatus, onDebug, onStop }) {
    this.onResult = onResult;
    this.onStatus = onStatus;
    this.onDebug = onDebug;
    this.onStop = onStop;

    this.ocr = new LocalPPOcr();
    this.stream = null;
    this.video = document.createElement("video");
    this.video.muted = true;
    this.video.playsInline = true;

    this.workCanvas = document.createElement("canvas");
    this.debugCanvas = document.createElement("canvas");
    this.timer = null;
    this.running = false;
    this.busy = false;
    this.lastSignature = "";

    this.roi = { ...DEFAULT_ROI_800X600 };
    this.intervalMs = 1200;
    this.mode = "zhuogui";
  }

  setMode(mode) {
    this.mode = mode === "baotu" ? "baotu" : "zhuogui";
    this.lastSignature = "";
  }

  setRoi(roi) {
    this.roi = { ...roi };
    this.lastSignature = "";
  }

  setThreshold() {
    // PP-OCRv4 直接识别原彩画面，无需手工阈值，保留接口兼容
    this.lastSignature = "";
  }

  async start() {
    if (this.running) return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error("当前浏览器不支持屏幕捕获，请使用最新版 Chrome 或 Edge 浏览器。");
    }

    this.onStatus?.("正在请求选择 800×600 游戏窗口...");
    this.stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 5 },
      audio: false,
    });

    const track = this.stream.getVideoTracks()[0];
    if (track) {
      track.addEventListener("ended", () => this.stop());
    }

    this.video.srcObject = this.stream;
    await this.video.play();

    try {
      await this.ocr.init((msg) => this.onStatus?.(msg));
    } catch (err) {
      this.stop();
      throw err;
    }

    // 若下载模型期间用户点了停止，直接退出
    if (!this.stream) return;

    this.running = true;
    this.onStatus?.("自动识别运行中（本地 PP-OCRv4 ONNX · 800×600）");
    this.scheduleNextTick(0);
  }

  scheduleNextTick(delay = this.intervalMs) {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      await this.tick();
      if (this.running) this.scheduleNextTick(this.intervalMs);
    }, delay);
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
    this.onStatus?.("已停止");
    this.onStop?.();
  }

  hasVideo() {
    return Boolean(this.stream && this.video.videoWidth && this.video.videoHeight);
  }

  drawVideoFrameToPreview(previewCanvas) {
    if (!this.hasVideo()) return false;
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    previewCanvas.width = vw;
    previewCanvas.height = vh;
    const ctx = previewCanvas.getContext("2d");
    ctx.drawImage(this.video, 0, 0, vw, vh);

    const rx = Math.round(this.roi.x * vw);
    const ry = Math.round(this.roi.y * vh);
    const rw = Math.round(this.roi.w * vw);
    const rh = Math.round(this.roi.h * vh);
    ctx.strokeStyle = "#22c55e";
    ctx.lineWidth = Math.max(2, Math.round(vw / 400));
    ctx.strokeRect(rx, ry, rw, rh);
    return true;
  }

  captureRoiCanvas() {
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (!vw || !vh) return null;

    const sx = Math.max(0, Math.floor(this.roi.x * vw));
    const sy = Math.max(0, Math.floor(this.roi.y * vh));
    const sw = Math.max(32, Math.min(vw - sx, Math.floor(this.roi.w * vw)));
    const sh = Math.max(32, Math.min(vh - sy, Math.floor(this.roi.h * vh)));

    this.workCanvas.width = sw;
    this.workCanvas.height = sh;
    const ctx = this.workCanvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(this.video, sx, sy, sw, sh, 0, 0, sw, sh);

    // 计算轻量采样签名，画面文字没变化时跳过推理
    const data = ctx.getImageData(0, 0, sw, sh).data;
    let hash = 2166136261;
    const step = Math.max(4, Math.floor((sw * sh) / 256)) * 4;
    for (let i = 0; i < data.length; i += step) {
      const q = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
      hash ^= q;
      hash = Math.imul(hash, 16777619);
    }

    return { canvas: this.workCanvas, sw, sh, vw, vh, signature: `${sw}x${sh}:${hash >>> 0}` };
  }

  async tick() {
    if (!this.running || this.busy) return;
    const cap = this.captureRoiCanvas();
    if (!cap) return;
    if (cap.signature === this.lastSignature) return;

    this.busy = true;
    const t0 = performance.now();
    try {
      this.lastSignature = cap.signature;
      const lines = await this.ocr.recognize(cap.canvas);
      const elapsed = Math.round(performance.now() - t0);
      const fullText = lines.map((l) => l.text).join("\n");

      // 在调试画布上绘制原彩 ROI 与 PP-OCRv4 检测框
      this.debugCanvas.width = cap.sw;
      this.debugCanvas.height = cap.sh;
      const dctx = this.debugCanvas.getContext("2d");
      dctx.drawImage(cap.canvas, 0, 0);
      dctx.strokeStyle = "#22c55e";
      dctx.lineWidth = 1.5;
      for (const l of lines) {
        dctx.strokeRect(l.box.x, l.box.y, l.box.w, l.box.h);
      }

      const header = `耗时 ${elapsed}ms | 识别原文:\n${fullText || "(未检测到文字)"}`;
      if (this.mode === "baotu") {
        const baotu = parseBaotuTaskFromText(fullText);
        this.onDebug?.({ text: header, parsed: { baotu }, canvas: this.debugCanvas });
        if (baotu) this.onResult?.({ baotu });
      } else {
        const parsed = parseGhostTasksFromText(fullText);
        this.onDebug?.({ text: header, parsed, canvas: this.debugCanvas });
        if (parsed.small || parsed.big) this.onResult?.(parsed);
      }
    } catch (err) {
      this.onStatus?.(`识别异常: ${err.message || err}`);
    } finally {
      this.busy = false;
    }
  }
}
