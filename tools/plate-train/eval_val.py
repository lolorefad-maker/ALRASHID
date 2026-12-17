# accuracy on a labels CSV: raw (exact) and after the Jordanian digit look-alike mapping
import sys, os, cv2, numpy as np, onnxruntime as ort, csv
csvp, *models = sys.argv[1:]; root = os.path.dirname(csvp)
rows = list(csv.DictReader(open(csvp)))
X = np.stack([cv2.resize(cv2.cvtColor(cv2.imread(os.path.join(root, r['image_path'])), cv2.COLOR_BGR2RGB), (128, 64)) for r in rows])
ALPH = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_'; LOOK = {'O':'0','Q':'0','D':'0','U':'0','I':'1','L':'1','T':'7','Z':'2','S':'5','B':'8','G':'6'}
for m in models:
    s = ort.InferenceSession(m, providers=['CPUExecutionProvider']); name = s.get_inputs()[0].name
    out = np.concatenate([s.run(None, {name: X[i:i+256]})[0] for i in range(0, len(X), 256)])
    raw = mapped = wrong_conf = 0
    for r, o in zip(rows, out):
        txt = ''.join(ALPH[j] for j in o.argmax(-1)).replace('_', ''); ds = [j for j, c in enumerate(txt) if c.isdigit()]
        mid = txt[ds[0]:ds[-1]+1] if ds else ''; dig = ''.join(LOOK.get(c, c) for c in mid if c.isdigit() or c in LOOK)
        raw += txt == r['plate_text']; mapped += dig == r['plate_text']
        if dig != r['plate_text'] and o.max(-1).min() >= 0.8: wrong_conf += 1
    n = len(rows); print(os.path.basename(m), f'exact {raw/n:.1%}  digits {mapped/n:.1%}  confident-wrong {wrong_conf}  (n={n})')
