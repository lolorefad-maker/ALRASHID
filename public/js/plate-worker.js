// Plate detector in a worker: the Content Studio runs several side by side (one CPU core each), so scanning a video
// does not depend on one thread and the page stays responsive. Same model and pre-processing as anpr-global.js.
const SIZE = 640;
let ort = null, det = null;
let queue = Promise.resolve(); // one run at a time: a session does not accept overlapping runs (the GPU one hangs)
self.onmessage = ({ data }) => { queue = queue.then(() => handle(data)); };
async function handle(m) {
  try {
    if (m.init) {
      // graphics card when there is a real one (~8× faster, same boxes), otherwise the processor
      if (m.gpu) { const a = await self.navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }); if (!a || a.info?.isFallbackAdapter) throw new Error('no gpu'); }
      ort = await import(m.gpu ? '/vendor/ort/ort.webgpu.min.mjs' : '/vendor/ort/ort.wasm.min.mjs');
      ort.env.wasm.wasmPaths = '/vendor/ort/'; ort.env.wasm.numThreads = 1;
      det = await ort.InferenceSession.create('/models/yolo-v9-t-640-license-plates-end2end.onnx', { executionProviders: [m.gpu ? 'webgpu' : 'wasm'], graphOptimizationLevel: 'all' });
      await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', new Float32Array(3 * SIZE * SIZE), [1, 3, SIZE, SIZE]) }); // warm-up: shaders compile here
      return self.postMessage({ id: m.id, ok: true });
    }
    const d = new Uint8ClampedArray(m.rgba), { w, h } = m, N = SIZE * SIZE, t = new Float32Array(3 * N).fill(114 / 255);
    const px = (SIZE - w) >> 1, py = (SIZE - h) >> 1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, o = (y + py) * SIZE + x + px;
      t[o] = d[i] / 255; t[N + o] = d[i + 1] / 255; t[2 * N + o] = d[i + 2] / 255;
    }
    const out = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, SIZE, SIZE]) });
    const o = out[det.outputNames[0]], v = o.data, cols = o.dims[o.dims.length - 1], boxes = [];
    for (let k = 0; k + cols <= v.length; k += cols) if (v[k + 6] > 0.2) boxes.push({ x0: v[k + 1] - px, y0: v[k + 2] - py, x1: v[k + 3] - px, y1: v[k + 4] - py, score: v[k + 6] });
    self.postMessage({ id: m.id, ok: true, boxes: boxes.sort((a, b) => b.score - a.score) });
  } catch (e) { self.postMessage({ id: m.id, ok: false, error: String(e?.message || e) }); }
}
