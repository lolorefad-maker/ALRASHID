# Fine-tune fast-plate-ocr cct_s_v2_global on Jordanian plates (Keras 3, torch backend, low RAM)
import os, sys, time, keras
from fast_plate_ocr.train.model.config import load_plate_config_from_yaml
from fast_plate_ocr.train.model.model_schema import load_model_config_from_yaml
from fast_plate_ocr.train.model.model_builders import build_model
from fast_plate_ocr.train.model.loss import cce_loss
from fast_plate_ocr.train.model.metric import plate_acc_metric, cat_acc_metric
from fast_plate_ocr.train.data.dataset import PlateRecognitionPyDataset
from fast_plate_ocr.train.data.augmentation import default_train_augmentation
EPOCHS, STEPS, BS, FREEZE = int(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3]), sys.argv[4] == '1'
B = 'base/'; pc = load_plate_config_from_yaml(B + 'cct_s_v2_global_plate_config.yaml'); mc = load_model_config_from_yaml(B + 'cct_s_v2_global_model_config.yaml')
keras.utils.set_random_seed(7)
m = build_model(mc, pc, enable_region_head=False); m.load_weights(os.environ.get('INIT', B + 'cct_s_v2_global.keras'), skip_mismatch=True)
frozen = []
if FREEZE:
    for l in m.layers:
        if any(k in l.name.lower() for k in ('conv', 'blur', 'rescal', 'tokenizer')): l.trainable = False; frozen.append(l.name)
print('layers', [l.name for l in m.layers]); print('frozen', frozen, 'trainable params', sum(int(keras.ops.size(w)) for w in m.trainable_weights))
tr = PlateRecognitionPyDataset('data/train.csv', pc, BS, transform=default_train_augmentation(img_color_mode='rgb'), shuffle=True, workers=2)
va = PlateRecognitionPyDataset('data/val.csv', pc, 32, shuffle=False, workers=2)
total = EPOCHS * STEPS
lr = keras.optimizers.schedules.CosineDecay(0.0, max(10, total - 50), alpha=0.05, warmup_steps=min(50, total // 5), warmup_target=float(os.environ.get('LR', '2e-4')))
m.compile(optimizer=keras.optimizers.AdamW(lr, weight_decay=0.01, clipnorm=1.0), loss={'plate': cce_loss(vocabulary_size=pc.vocabulary_size, label_smoothing=0.01)},
          metrics={'plate': [plate_acc_metric(pc.max_plate_slots, pc.vocabulary_size), cat_acc_metric(pc.max_plate_slots, pc.vocabulary_size)]}, jit_compile=False)
os.makedirs(os.environ.get('OUT', 'ft'), exist_ok=True)
m.fit(tr, epochs=EPOCHS, steps_per_epoch=STEPS, validation_data=va, verbose=2,
      callbacks=[keras.callbacks.ModelCheckpoint(os.environ.get('OUT', 'ft') + '/best.keras', monitor='val_acc' if True else None, mode='max', save_best_only=True, verbose=1),
                 keras.callbacks.CSVLogger(os.environ.get('OUT', 'ft') + '/log.csv'), keras.callbacks.TerminateOnNaN()])
