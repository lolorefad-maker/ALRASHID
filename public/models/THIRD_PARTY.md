# Third-party models and runtime

All run on the device (in the browser). No image leaves it for these engines.

| File | Source | License |
|---|---|---|
| `plate-ocr-jo.onnx`, `cct_s_v2_global_plate_config.yaml` | fast-plate-ocr by ankandrew — https://github.com/ankandrew/fast-plate-ocr (release `arg-plates`, model cct_s_v2_global, real plates from 66 regions), **fine-tuned by Al-Rashed** on 27,000 synthetic Jordanian plate crops (Dec 2026). Our changes are released under the same MIT terms. | MIT |
| `yolo-v9-t-640-license-plates-end2end.onnx` | open-image-models by ankandrew — https://github.com/ankandrew/open-image-models (release `assets`). License-plate detector. | MIT (repository license) |
| `/vendor/ort/*` (ort.wasm.min.mjs, ort-wasm-simd-threaded.mjs/.wasm) | onnxruntime-web 1.31.1 by Microsoft — https://github.com/microsoft/onnxruntime | MIT |
| `plate-ocr.json` | Al-Rashed's own OCR network, trained on synthetic digits by `public/js/ocr-train.js` | project |

Note: the detector's architecture comes from YOLOv9 (original code GPL-3.0). The weights are published by their author
under the open-image-models MIT license. Check with a lawyer before redistributing the system as a product.
