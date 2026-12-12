// 浏览器本地 PP-OCRv4（ONNX Runtime Web）中文文字检测 + 识别引擎
// 与 175lg.com 同款底层推理路线（ONNX Runtime WebAssembly），完全本地离线免广告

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

export class LocalPPOcr {
  constructor() {
    this.ort = null;
    this.detSession = null;
    this.recSession = null;
    this.dict = [];
    this.initPromise = null;
  }

  async init(onProgress) {
    if (this.detSession && this.recSession) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      onProgress?.("正在加载 ONNX Runtime Web 引擎...");
      this.ort = await loadOrtScript();
      this.ort.env.wasm.wasmPaths = new URL("./assets/ocr/", window.location.href).href;
      this.ort.env.wasm.numThreads = 1; // 单线程 WASM 无需 COOP/COEP 响应头，兼容性最好

      onProgress?.("正在加载中文字符字典...");
      const keysResp = await fetch(KEYS_TXT);
      if (!keysResp.ok) throw new Error("无法加载 ppocr_keys_v1.txt");
      const keysText = await keysResp.text();
      const lines = keysText.replace(/\r/g, "").split("\n");
      // PaddleOCR CTC 字典：0 为 blank，1..N 为字典字符，末尾补空格
      this.dict = ["", ...lines.filter((l) => l.length > 0), " "];

      onProgress?.("正在加载 PP-OCRv4 检测模型 (4.7MB)...");
      this.detSession = await this.ort.InferenceSession.create(DET_MODEL, {
        executionProviders: ["wasm"],
      });

      onProgress?.("正在加载 PP-OCRv4 中文识别模型 (10.8MB)...");
      this.recSession = await this.ort.InferenceSession.create(REC_MODEL, {
        executionProviders: ["wasm"],
      });
    })();

    try {
      await this.initPromise;
    } catch (e) {
      this.initPromise = null;
      throw e;
    }
  }

  // DBNet 检测：从原始彩色 ROI 画布中找出每一行文字的边界框
  async detectLines(srcCanvas) {
    const sw = srcCanvas.width;
    const sh = srcCanvas.height;
    // 适当放大（2x，且对齐到 32 的倍数），让 14px 游戏小字检测极度精准
    const scale = Math.min(2.5, Math.max(1.5, 420 / Math.max(sw, sh)));
    const rw = Math.round(sw * scale);
    const rh = Math.round(sh * scale);
    const pw = Math.max(32, Math.ceil(rw / 32) * 32);
    const ph = Math.max(32, Math.ceil(rh / 32) * 32);

    const tmp = document.createElement("canvas");
    tmp.width = pw;
    tmp.height = ph;
    const ctx = tmp.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, pw, ph);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(srcCanvas, 0, 0, sw, sh, 0, 0, rw, rh);

    const imgData = ctx.getImageData(0, 0, pw, ph).data;
    const hw = pw * ph;
    const input = new Float32Array(3 * hw);
    const mean = [0.485, 0.456, 0.406];
    const std = [0.229, 0.224, 0.225];

    // BGR + ImageNet 标准化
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
    const results = await this.detSession.run({ [inputName]: tensor });
    const outTensor = results[this.detSession.outputNames[0]];
    const probMap = outTensor.data; // [1, 1, ph, pw]

    // 连通域提取文本框
    const visited = new Uint8Array(hw);
    const boxes = [];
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

        // DBNet unclip 扩张（还原被收缩的文字外框）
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

    // 按从上到下、同行从左到右排序
    boxes.sort((a, b) => {
      const cyA = a.y + a.h * 0.5;
      const cyB = b.y + b.h * 0.5;
      if (Math.abs(cyA - cyB) < Math.min(a.h, b.h) * 0.6) {
        return a.x - b.x;
      }
      return cyA - cyB;
    });

    return boxes;
  }

  // SVTR/LCNet 识别单行文本
  async recognizeCrop(srcCanvas, box) {
    const recH = 48;
    const recW = Math.max(48, Math.min(960, Math.round(box.w * (recH / box.h))));

    const tmp = document.createElement("canvas");
    tmp.width = recW;
    tmp.height = recH;
    const ctx = tmp.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(srcCanvas, box.x, box.y, box.w, box.h, 0, 0, recW, recH);

    const imgData = ctx.getImageData(0, 0, recW, recH).data;
    const hw = recW * recH;
    const input = new Float32Array(3 * hw);

    // BGR 归一化至 [-1, 1]
    for (let i = 0; i < hw; i++) {
      const idx = i * 4;
      input[i] = (imgData[idx + 2] / 255 - 0.5) / 0.5;
      input[hw + i] = (imgData[idx + 1] / 255 - 0.5) / 0.5;
      input[2 * hw + i] = (imgData[idx] / 255 - 0.5) / 0.5;
    }

    const inputName = this.recSession.inputNames[0];
    const tensor = new this.ort.Tensor("float32", input, [1, 3, recH, recW]);
    const results = await this.recSession.run({ [inputName]: tensor });
    const out = results[this.recSession.outputNames[0]];
    const [_, steps, numClasses] = out.dims;
    const data = out.data;

    let text = "";
    let prevIdx = 0;
    let scoreSum = 0;
    let charCount = 0;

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

    return {
      text: text.trim(),
      score: charCount > 0 ? scoreSum / charCount : 0,
    };
  }

  // 完整识别入口：返回识别出的文本行及对应检测框
  async recognize(srcCanvas) {
    const boxes = await this.detectLines(srcCanvas);
    const lines = [];
    for (const box of boxes) {
      const res = await this.recognizeCrop(srcCanvas, box);
      if (res.text) {
        lines.push({ ...res, box });
      }
    }
    return lines;
  }
}
