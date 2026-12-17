import sys, keras, onnx, onnxslim, numpy as np, onnxruntime as rt
import fast_plate_ocr.train.model.layers  # registers custom layers
from fast_plate_ocr.train.model.loss import cce_loss
src, dst = sys.argv[1], sys.argv[2]
m = keras.models.load_model(src, compile=False)
spec = [keras.InputSpec(name='input', shape=(None, 64, 128, 3), dtype='uint8')]
m.export(dst + '.tmp.onnx', format='onnx', input_signature=spec, verbose=False)
onnx.save(onnxslim.slim(onnx.load(dst + '.tmp.onnx')), dst)
s = rt.InferenceSession(dst); x = np.random.randint(0, 256, (2, 64, 128, 3)).astype(np.uint8)
o = s.run(None, {s.get_inputs()[0].name: x}); k = m.predict(x, verbose=0)
k = k['plate'] if isinstance(k, dict) else k
print('in', [(i.name, i.shape, i.type) for i in s.get_inputs()], 'out', [(i.name, i.shape) for i in s.get_outputs()], 'maxdiff', float(np.abs(np.asarray(k) - o[0]).max()))
