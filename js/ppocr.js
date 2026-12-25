// 浏览器本地 PP-OCRv4（ONNX Runtime Web）中文文字检测 + 识别引擎
// 支持 Cache Storage 持久化离线缓存、实时下载进度提示、GitHub Pages 卡顿时自动切换 jsDelivr 镜像

const CACHE_NAME = "mhxy-ppocr-cache-v1";
const ORT_JS = "./assets/ocr/ort.wasm.min.js";
const ORT_JS_CDN = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.17.3/dist/ort.wasm.min.js";

const ASSETS = {
  keys: {
    local: "./assets/ocr/ppocr_keys_v1.txt",
    cdn: "https://cdn.jsdelivr.net/npm/@gutenye/ocr-models@1.4.2/assets/ppocr_keys_v1.txt",
    label: "中文字典",
    type: "text/plain; charset=utf-8",
  },
  wasmSimd: {
    local: "./assets/ocr/ort-wasm-simd.wasm",
    cdn: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.17.3/dist/ort-wasm-simd.wasm",
    label: "WASM 推理引擎",
    type: "application/wasm",
  },
  wasmBasic: {
    local: "./assets/ocr/ort-wasm.wasm",
    cdn: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.17.3/dist/ort-wasm.wasm",
    label: "WASM 基础引擎",
    type: "application/wasm",
  },
  det: {
    local: "./assets/ocr/ch_PP-OCRv4_det_infer.onnx",
    cdn: "https://cdn.jsdelivr.net/npm/@gutenye/ocr-models@1.4.2/assets/ch_PP-OCRv4_det_infer.onnx",
    label: "PP-OCRv4 检测模型",
    type: "application/octet-stream",
  },
  rec: {
    local: "./assets/ocr/ch_PP-OCRv4_rec_infer.onnx",
    cdn: "https://cdn.jsdelivr.net/npm/@gutenye/ocr-models@1.4.2/assets/ch_PP-OCRv4_rec_infer.onnx",
    label: "PP-OCRv4 识别模型",
    type: "application/octet-stream",
  },
};

function supportsWasmSimd() {
  try {
    return WebAssembly.validate(
      new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])
    );
  } catch {
    return false;
  }
}

function isLocalhost() {
  return location.hostname === "localhost" || location.hostname === "127.0.0.1";
}

let ortLoadPromise = null;
function loadOrtScript() {
  if (window.ort) return Promise.resolve(window.ort);
  if (!ortLoadPromise) {
    ortLoadPromise = new Promise((resolve, reject) => {
      const tryLoad = (src, fallback) => {
        const s = document.createElement("script");
        s.src = src;
        s.async = true;
        s.onload = () => (window.ort ? resolve(window.ort) : reject(new Error("onnxruntime-web 加载失败")));
        s.onerror = () => {
          if (fallback) tryLoad(fallback, null);
          else reject(new Error("无法加载 onnxruntime-web 脚本"));
        };
        document.head.appendChild(s);
      };
      tryLoad(ORT_JS, ORT_JS_CDN);
    });
  }
  return ortLoadPromise;
}

// 带卡顿超时检测的流式下载（显示实时百分比与 MB）
async function fetchBufferWithProgress(url, label, onProgress, stallTimeoutMs = 15000) {
  const controller = new AbortController();
  let stallTimer = setTimeout(() => controller.abort(), stallTimeoutMs);
  const resetStall = () => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => controller.abort(), stallTimeoutMs);
  };

  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

    const total = Number(resp.headers.get("content-length")) || 0;
    if (!resp.body) {
      const ab = await resp.arrayBuffer();
      return new Uint8Array(ab);
    }

    const reader = resp.body.getReader();
    const chunks = [];
    let loaded = 0;
    let lastEmit = 0;

    while (true) {
      const { done, value } = await reader.read();
      resetStall();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      const now = performance.now();
      if (now - lastEmit > 120) {
        lastEmit = now;
        const mbLoaded = (loaded / 1048576).toFixed(1);
        if (total > 0) {
          const pct = Math.min(99, Math.round((loaded / total) * 100));
          const mbTotal = (total / 1048576).toFixed(1);
          onProgress?.(`正在下载${label} ${pct}% (${mbLoaded}/${mbTotal} MB)...`);
        } else {
          onProgress?.(`正在下载${label} (${mbLoaded} MB)...`);
        }
      }
    }

    const out = new Uint8Array(loaded);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  } finally {
    clearTimeout(stallTimer);
  }
}

// 优先读 Cache Storage 本地持久化缓存；未缓存时拉取（GitHub Pages 慢时自动切 jsDelivr CDN）并永久缓存
async function loadCachedAsset(asset, onProgress) {
  const cacheKey = new URL(asset.local, window.location.href).href;

  if ("caches" in window) {
    try {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(cacheKey);
      if (cached && cached.ok) {
        onProgress?.(`从本地缓存秒载${asset.label}...`);
        return new Uint8Array(await cached.arrayBuffer());
      }
    } catch {}
  }

  // 本地 localhost 优先直连本地；公网 GitHub Pages 优先走加速 CDN 失败则回退本站（避免国内直连 github.io 卡死）
  const urls = isLocalhost() ? [asset.local, asset.cdn] : [asset.cdn, asset.local];
  let buf = null;
  let lastErr = null;

  for (let i = 0; i < urls.length; i++) {
    try {
      const srcTag = i === 0 ? "" : "（切换备用源）";
      onProgress?.(`正在下载${asset.label}${srcTag}...`);
      buf = await fetchBufferWithProgress(urls[i], asset.label, onProgress, 15000);
      if (buf && buf.byteLength > 0) break;
    } catch (err) {
      lastErr = err;
    }
  }

  if (!buf) {
    throw new Error(`下载${asset.label}失败：${lastErr?.message || "网络超时"}`);
  }

  if ("caches" in window) {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(
        cacheKey,
        new Response(buf, {
          status: 200,
          headers: { "Content-Type": asset.type },
        })
      );
    } catch {}
  }

  return buf;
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
    this.wasmBlobUrl = null;

    this.detCanvas = document.createElement("canvas");
    this.recCanvas = document.createElement("canvas");
  }

  async init(onProgress) {
    if (this.detSession && this.recSession) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      onProgress?.("正在加载 ONNX Runtime Web 脚本...");
      this.ort = await loadOrtScript();
      this.ort.env.wasm.numThreads = 1;

      const simd = supportsWasmSimd();
      this.ort.env.wasm.simd = simd;
      const wasmAsset = simd ? ASSETS.wasmSimd : ASSETS.wasmBasic;
      const wasmBuf = await loadCachedAsset(wasmAsset, onProgress);
      if (this.wasmBlobUrl) URL.revokeObjectURL(this.wasmBlobUrl);
      this.wasmBlobUrl = URL.createObjectURL(new Blob([wasmBuf], { type: "application/wasm" }));
      this.ort.env.wasm.wasmPaths = {
        "ort-wasm-simd.wasm": this.wasmBlobUrl,
        "ort-wasm.wasm": this.wasmBlobUrl,
      };

      const keysBuf = await loadCachedAsset(ASSETS.keys, onProgress);
      const keysText = new TextDecoder("utf-8").decode(keysBuf);
      const lines = keysText.replace(/\r/g, "").split("\n");
      this.dict = ["", ...lines.filter((l) => l.length > 0), " "];

      const sessionOpt = {
        executionProviders: ["wasm"],
        enableCpuMemArena: false,
        enableMemPattern: false,
        graphOptimizationLevel: "basic",
      };

      const detBuf = await loadCachedAsset(ASSETS.det, onProgress);
      onProgress?.("正在初始化检测模型...");
      this.detSession = await this.ort.InferenceSession.create(detBuf, sessionOpt);

      const recBuf = await loadCachedAsset(ASSETS.rec, onProgress);
      onProgress?.("正在初始化中文识别模型...");
      this.recSession = await this.ort.InferenceSession.create(recBuf, sessionOpt);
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

    return boxes.slice(0, 16);
  }

  // SVTR/LCNet 识别单行文本：固定宽度分桶 (192/320/480) 防止 WASM 动态内存碎片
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
      await new Promise((r) => setTimeout(r, 0));
      const res = await this.recognizeCrop(srcCanvas, box);
      if (res.text) {
        lines.push({ ...res, box });
      }
    }
    return lines;
  }
}
