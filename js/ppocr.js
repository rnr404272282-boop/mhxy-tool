// 浏览器本地 PP-OCRv4（ONNX Runtime Web）中文文字检测 + 识别引擎
// 针对 WASM 内存严格优化：固定输入分桶尺寸、禁用 Arena 无限扩张、复用画布与缓冲、及时 dispose Tensor

const ORT_JS = "./assets/ocr/ort.wasm.min.js";
const DET_MODEL = "./assets/ocr/ch_PP-OCRv4_det_infer.onnx";
const REC_MODEL = "./assets/ocr/ch_PP-OCRv4_rec_infer.onnx";
const KEYS_TXT = "./assets/ocr/ppocr_keys_v1.txt";

let ortLoadPromise = null;
function loadOrtScript() {
  if (window.ort) return Promise.resolve(window.ort);
  if (!ortLoadPromise) {
    ortLoadPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = ORT_JS;
      s.async = true;
      s.onload = () => (window.ort ? resolve(window.ort) : reject(new Error("onnxruntime-web 加载失败")));
      s.onerror = () => reject(new Error("无法加载 ./assets/ocr/ort.wasm.min.js"));
      document.head.appendChild(s);
    });
  }
  return ortLoadPromise;
}

function disposeResults(results) {
  if (!results) return;
  for (const key of Object.keys(results)) {
    try {
      results[key]?.dispose?.();
    } catch {}
  }
}

export class LocalPPOcr {
  constructor() {
    this.ort = null;
    this.detSession = null;
    this.recSession = null;
    this.dict = [];
    this.initPromise = null;

    // 复用临时 Canvas，避免每帧反复创建大量位图对象
    this.detCanvas = document.createElement("canvas");
    this.recCanvas = document.createElement("canvas");
  }

  async init(onProgress) {
    if (this.detSession && this.recSession) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      onProgress?.("正在加载 ONNX Runtime Web 引擎...");
      this.ort = await loadOrtScript();
      this.ort.env.wasm.wasmPaths = new URL("./assets/ocr/", window.location.href).href;
      this.ort.env.wasm.numThreads = 1;

      onProgress?.("正在加载中文字符字典...");
      const keysResp = await fetch(KEYS_TXT);
      if (!keysResp.ok) throw new Error("无法加载 ppocr_keys_v1.txt");
      const keysText = await keysResp.text();
      const lines = keysText.replace(/\r/g, "").split("\n");
      this.dict = ["", ...lines.filter((l) => l.length > 0), " "];

      // 关键：关闭 CPU MemArena 和 MemPattern，防止动态形状导致 WASM 内存持续增长引发 Out of Memory
      const sessionOpt = {
        executionProviders: ["wasm"],
        enableCpuMemArena: false,
        enableMemPattern: false,
        graphOptimizationLevel: "basic",
      };

      onProgress?.("正在加载 PP-OCRv4 检测模型 (4.7MB)...");
      this.detSession = await this.ort.InferenceSession.create(DET_MODEL, sessionOpt);

      onProgress?.("正在加载 PP-OCRv4 中文识别模型 (10.8MB)...");
      this.recSession = await this.ort.InferenceSession.create(REC_MODEL, sessionOpt);
    })();

    try {
      await this.initPromise;
    } catch (e) {
      this.initPromise = null;
      throw e;
    }
  }

  // DBNet 检测：将输入严格限制在 384px 以内并对齐 32 倍数，大幅降低峰值内存
  async detectLines(srcCanvas) {
    const sw = srcCanvas.width;
    const sh = srcCanvas.height;
    const maxSide = 384;
    const scale = Math.min(2.0, maxSide / Math.max(sw, sh));
    const rw = Math.max(16, Math.round(sw * scale));
    const rh = Math.max(16, Math.round(sh * scale));
    const pw = Math.max(32, Math.min(maxSide, Math.ceil(rw / 32) * 32));
    const ph = Math.max(32, Math.min(maxSide, Math.ceil(rh / 32) * 32));

    this.detCanvas.width = pw;
    this.detCanvas.height = ph;
    const ctx = this.detCanvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, pw, ph);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(srcCanvas, 0, 0, sw, sh, 0, 0, rw, rh);

    const imgData = ctx.getImageData(0, 0, pw, ph).data;
    const hw = pw * ph;
    const input = new Float32Array(3 * hw);
    const mean = [0.485, 0.456, 0.406];
    const std = [0.229, 0.224, 0.225];

    for (let i = 0; i < hw; i++) {
      const idx = i * 4;
      const b = imgData[idx + 2] / 255;
      const g = imgData[idx + 1] / 255;
      const r = imgData[idx] / 255;
      input[i] = (b - mean[0]) / std[0];
      input[hw + i] = (g - mean[1]) / std[1];
      input[2 * hw + i] = (r - mean[2]) / std[2];
    }

    const inputName = this.detSession.inputNames[0];
    const tensor = new this.ort.Tensor("float32", input, [1, 3, ph, pw]);
    let results = null;
    const boxes = [];

    try {
      results = await this.detSession.run({ [inputName]: tensor });
      const outTensor = results[this.detSession.outputNames[0]];
      const probMap = outTensor.data;

      const visited = new Uint8Array(hw);
      const queue = new Int32Array(hw);
      const thresh = 0.3;

      for (let y = 0; y < rh; y++) {
        for (let x = 0; x < rw; x++) {
          const p = y * pw + x;
          if (visited[p] || probMap[p] < thresh) continue;

          let head = 0, tail = 0;
          queue[tail++] = p;
          visited[p] = 1;

          let minX = x, maxX = x, minY = y, maxY = y;
          let area = 0;
          let sumProb = 0;

          while (head < tail) {
            const cur = queue[head++];
            const cy = Math.floor(cur / pw);
            const cx = cur - cy * pw;
            area++;
            sumProb += probMap[cur];
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;

            if (cx > 0 && !visited[cur - 1] && probMap[cur - 1] >= thresh) {
              visited[cur - 1] = 1; queue[tail++] = cur - 1;
            }
            if (cx + 1 < rw && !visited[cur + 1] && probMap[cur + 1] >= thresh) {
              visited[cur + 1] = 1; queue[tail++] = cur + 1;
            }
            if (cy > 0 && !visited[cur - pw] && probMap[cur - pw] >= thresh) {
              visited[cur - pw] = 1; queue[tail++] = cur - pw;
            }
            if (cy + 1 < rh && !visited[cur + pw] && probMap[cur + pw] >= thresh) {
              visited[cur + pw] = 1; queue[tail++] = cur + pw;
            }
          }

          const avgProb = sumProb / area;
          const bw = maxX - minX + 1;
          const bh = maxY - minY + 1;
          if (area < 16 || avgProb < 0.48 || bw < 8 || bh < 6) continue;

          const padY = Math.max(3, Math.round(bh * 0.42));
          const padX = Math.max(5, Math.round(bh * 0.45));
          const x0 = Math.max(0, Math.floor((minX - padX) / scale));
          const y0 = Math.max(0, Math.floor((minY - padY) / scale));
          const x1 = Math.min(sw, Math.ceil((maxX + padX) / scale));
          const y1 = Math.min(sh, Math.ceil((maxY + padY) / scale));
          if (x1 - x0 >= 6 && y1 - y0 >= 6) {
            boxes.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
          }
        }
      }
    } finally {
      try { tensor.dispose?.(); } catch {}
      disposeResults(results);
    }

    boxes.sort((a, b) => {
      const cyA = a.y + a.h * 0.5;
      const cyB = b.y + b.h * 0.5;
      if (Math.abs(cyA - cyB) < Math.min(a.h, b.h) * 0.6) {
        return a.x - b.x;
      }
      return cyA - cyB;
    });

    // 单帧最多识别前 16 行，防止游戏切屏/杂乱画面瞬间触发几十次推理
    return boxes.slice(0, 16);
  }

  // SVTR/LCNet 识别单行文本：使用固定宽度分桶 (192/320/480) 防止 WASM 动态内存碎片
  async recognizeCrop(srcCanvas, box) {
    const recH = 48;
    const rawW = Math.max(32, Math.min(480, Math.round(box.w * (recH / box.h))));
    const bucketW = rawW <= 192 ? 192 : rawW <= 320 ? 320 : 480;

    this.recCanvas.width = bucketW;
    this.recCanvas.height = recH;
    const ctx = this.recCanvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, bucketW, recH);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(srcCanvas, box.x, box.y, box.w, box.h, 0, 0, rawW, recH);

    const imgData = ctx.getImageData(0, 0, bucketW, recH).data;
    const hw = bucketW * recH;
    const input = new Float32Array(3 * hw);

    for (let i = 0; i < hw; i++) {
      const idx = i * 4;
      input[i] = (imgData[idx + 2] / 255 - 0.5) / 0.5;
      input[hw + i] = (imgData[idx + 1] / 255 - 0.5) / 0.5;
      input[2 * hw + i] = (imgData[idx] / 255 - 0.5) / 0.5;
    }

    const inputName = this.recSession.inputNames[0];
    const tensor = new this.ort.Tensor("float32", input, [1, 3, recH, bucketW]);
    let results = null;

    let text = "";
    let scoreSum = 0;
    let charCount = 0;

    try {
      results = await this.recSession.run({ [inputName]: tensor });
      const out = results[this.recSession.outputNames[0]];
      const [_, steps, numClasses] = out.dims;
      const data = out.data;

      let prevIdx = 0;
      for (let t = 0; t < steps; t++) {
        const off = t * numClasses;
        let maxIdx = 0;
        let maxVal = data[off];
        for (let c = 1; c < numClasses; c++) {
          if (data[off + c] > maxVal) {
            maxVal = data[off + c];
            maxIdx = c;
          }
        }
        if (maxIdx > 0 && maxIdx !== prevIdx) {
          text += this.dict[maxIdx] || "";
          scoreSum += maxVal;
          charCount++;
        }
        prevIdx = maxIdx;
      }
    } finally {
      try { tensor.dispose?.(); } catch {}
      disposeResults(results);
    }

    return {
      text: text.trim(),
      score: charCount > 0 ? scoreSum / charCount : 0,
    };
  }

  async recognize(srcCanvas) {
    const boxes = await this.detectLines(srcCanvas);
    const lines = [];
    for (const box of boxes) {
      // 每行推理后让出一次主线程，避免浏览器界面卡死并方便 GC 回收内存
      await new Promise((r) => setTimeout(r, 0));
      const res = await this.recognizeCrop(srcCanvas, box);
      if (res.text) {
        lines.push({ ...res, box });
      }
    }
    return lines;
  }
}
