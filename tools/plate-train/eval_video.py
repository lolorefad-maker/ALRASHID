# Real-video check: detector crops (same padding as anpr-global.js) → OCR model(s); counts frames whose digits == truth.
import sys, cv2, numpy as np, onnxruntime as ort
video, det_path, truth, *ocrs = sys.argv[1:]
det = ort.InferenceSession(det_path, providers=['CPUExecutionProvider'])
sess = [(p, ort.InferenceSession(p, providers=['CPUExecutionProvider'])) for p in ocrs]
ALPH = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_'
LOOK = {'O':'0','Q':'0','D':'0','U':'0','I':'1','L':'1','T':'7','Z':'2','S':'5','B':'8','G':'6'}
cap = cv2.VideoCapture(video); fps = cap.get(cv2.CAP_PROP_FPS) or 30; i = 0
res = {p: {'ok': 0, 'wrong': 0, 'none': 0, 'reads': []} for p, _ in sess}; frames = 0
while True:
    ok, fr = cap.read()
    if not ok: break
    i += 1
    if i % max(1, round(fps / 3)): continue
    frames += 1
    h, w = fr.shape[:2]; k = 640 / max(h, w); nh, nw = round(h * k), round(w * k)
    canvas = np.full((640, 640, 3), 114, np.uint8); py, px = (640 - nh) // 2, (640 - nw) // 2
    canvas[py:py+nh, px:px+nw] = cv2.resize(fr, (nw, nh))
    x = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB).transpose(2, 0, 1)[None].astype(np.float32) / 255
    out = det.run(None, {det.get_inputs()[0].name: x})[0]
    out = [o for o in out if o[6] > 0.25]
    if not out:
        for p in res: res[p]['none'] += 1
        continue
    b = max(out, key=lambda o: o[6]); x0, y0, x1, y1 = [(b[1]-px)/k, (b[2]-py)/k, (b[3]-px)/k, (b[4]-py)/k]
    bw, bh = x1 - x0, y1 - y0; x0 -= bw*.08; x1 += bw*.08; y0 -= bh*.1; y1 += bh*.1
    crop = fr[max(0,int(y0)):int(y1), max(0,int(x0)):int(x1)]
    inp = cv2.resize(cv2.cvtColor(crop, cv2.COLOR_BGR2RGB), (128, 64), interpolation=cv2.INTER_LINEAR)[None]
    for p, s in sess:
        pl = s.run(None, {s.get_inputs()[0].name: inp})[0][0]
        txt = ''.join(ALPH[j] for j in pl.argmax(-1)).replace('_', '')
        ds = [j for j, c in enumerate(txt) if c.isdigit()]
        mid = txt[ds[0]:ds[-1]+1] if ds else ''
        dig = ''.join(LOOK.get(c, c) for c in mid if c.isdigit() or c in LOOK)
        r = res[p]; r['reads'].append(txt)
        if dig == truth: r['ok'] += 1
        elif dig: r['wrong'] += 1
        else: r['none'] += 1
print('frames', frames)
for p in res: print(p.split('/')[-1], {k: v for k, v in res[p].items() if k != 'reads'}, ' off:', [r for r in res[p]['reads'] if r != truth])
