# Plate OCR fine-tuning (fast-plate-ocr → `public/models/plate-ocr-jo.onnx`)

Retrains the global plate reader on Jordanian plates. Run on a PC with ≥8 GB RAM. Nothing here is served by the app.

1. **Generate synthetic plates**: `node tools/plate-train/serve.cjs`, open http://localhost:5298, then run `await run(30000)` in the console.
   Images go to `tools/plate-train/work/data` (gitignored). Use `?holdout=1` for a test set with fonts that never enter training.
   **Real camera crops** (128×64, label = digits only, e.g. `6640172`) can be appended to `labels.csv`. These are the best data.
2. **Split**: build `train.csv` / `val.csv` with the header `image_path,plate_text` from `labels.csv` (column 3 = split).
3. **Set up the environment** (once): `python -m venv venv`, then `venv\Scripts\pip install "fast-plate-ocr[train,onnx]==1.1.0" torch --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple`.
   Put `cct_s_v2_global.keras` and the model and plate yaml files from the fast-plate-ocr `arg-plates` release into `base/`.
4. **Train**: run `KERAS_BACKEND=torch python train_ft.py <epochs> <steps> 16 1` from the work folder.
   - Use the **torch backend**: TensorFlow is extremely slow on this hardware.
   - Use batch 16 on 8 GB of RAM.
   - Resume with `INIT=…keras OUT=ft2 LR=1.2e-4`.
5. **Export** with the TensorFlow backend: `python export_onnx.py ft/best.keras plate-ocr-jo.onnx`. The torch exporter fails on the blur-pool layer.
6. **Check** before swapping: run `eval_val.py` on the holdout set, then `eval_video.py` on a real video. Only replace the model if it is better **and** has no more confident-wrong reads.

Dec 2026 run (3 + 8 epochs × 150 steps, ~2 h on an i7-1165G7):

| Test | Before | After |
|---|---|---|
| Unseen fonts, exact | 74.7% | 95.7% |
| Unseen fonts, confident-wrong | 87 | 4 |
| Validation set | 70.9% | 93.9% |
| Real video | reads 0 as "O" | reads 0 correctly |
