#!/usr/bin/env python3
"""
Entraînement du classifieur local de vêtements (DRESSIA).

Données : « Clothing dataset » (alexeygrigorev/clothing-dataset), licence CC0-1.0,
téléchargeable via https://codeload.github.com/alexeygrigorev/clothing-dataset/tar.gz/refs/heads/master

Le modèle entraîné est exporté en ONNX puis exécuté côté serveur par
onnxruntime-web (aucune clé API, aucun coût par requête). Le fichier ONNX n'est pas
versionné ; ses métriques et sa taille d'entrée sont consignées dans garment_classifier.json.

Exemple (taille d'entrée de 96 pixels, comme le modèle livré) :
    python train_garment_classifier.py \
        --data /tmp/datasets/clothing-dataset-master \
        --out ../../apps/api/models \
        --size 96 --epochs 45 --threads 2
"""
import argparse
import csv
import json
import os
import random
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image
from torch.utils.data import DataLoader, Dataset, WeightedRandomSampler
from torchvision import transforms

# ---------------------------------------------------------------- taxonomie
# Classes fines (type de vêtement) -> catégorie produit (12 catégories DRESSIA)
TYPE_TO_CATEGORY = {
    "T-Shirt": "t-shirts",
    "Top": "t-shirts",
    "Polo": "t-shirts",
    "Shirt": "chemises",
    "Longsleeve": "pulls",
    "Hoodie": "pulls",
    "Blazer": "vestes",
    "Outwear": "vestes",
    "Pants": "pantalons",
    "Shorts": "shorts",
    "Skirt": "jupes",
    "Dress": "robes",
    "Shoes": "chaussures",
    "Hat": "accessoires",
}
# Fusion des classes trop rares pour être apprises seules
MERGE = {"Blouse": "Shirt", "Undershirt": "Top", "Body": "Top"}
# Images écartées (libellés ambigus ou non-vêtements)
EXCLUDE = {"Not sure", "Other", "Skip"}
CLASSES = sorted(set(TYPE_TO_CATEGORY.keys()))
CLASS_INDEX = {c: i for i, c in enumerate(CLASSES)}

MEAN = [0.485, 0.456, 0.406]
STD = [0.229, 0.224, 0.225]


# ---------------------------------------------------------------- modèle
class BasicBlock(nn.Module):
    def __init__(self, cin, cout, stride=1):
        super().__init__()
        self.conv1 = nn.Conv2d(cin, cout, 3, stride, 1, bias=False)
        self.bn1 = nn.BatchNorm2d(cout)
        self.conv2 = nn.Conv2d(cout, cout, 3, 1, 1, bias=False)
        self.bn2 = nn.BatchNorm2d(cout)
        self.short = None
        if stride != 1 or cin != cout:
            self.short = nn.Sequential(
                nn.Conv2d(cin, cout, 1, stride, bias=False), nn.BatchNorm2d(cout)
            )

    def forward(self, x):
        out = F.relu(self.bn1(self.conv1(x)), inplace=True)
        out = self.bn2(self.conv2(out))
        res = x if self.short is None else self.short(x)
        return F.relu(out + res, inplace=True)


class GarmentNet(nn.Module):
    """Petit ResNet compact, entraîné de zéro (pas de poids pré-entraînés requis)."""

    def __init__(self, num_classes, widths=(24, 48, 96, 160, 256), blocks=(1, 2, 2, 2, 2)):
        super().__init__()
        self.stem = nn.Sequential(
            nn.Conv2d(3, widths[0], 3, 2, 1, bias=False),
            nn.BatchNorm2d(widths[0]),
            nn.ReLU(inplace=True),
        )
        layers = []
        cin = widths[0]
        for i, (w, n) in enumerate(zip(widths, blocks)):
            stride = 1 if i == 0 else 2
            for b in range(n):
                layers.append(BasicBlock(cin, w, stride if b == 0 else 1))
                cin = w
        self.body = nn.Sequential(*layers)
        self.pool = nn.AdaptiveAvgPool2d(1)
        self.drop = nn.Dropout(0.3)
        self.fc = nn.Linear(cin, num_classes)

    def forward(self, x):
        x = self.stem(x)
        x = self.body(x)
        x = self.pool(x).flatten(1)
        return self.fc(self.drop(x))


# ---------------------------------------------------------------- données
class GarmentDataset(Dataset):
    def __init__(self, samples, root, transform):
        self.samples = samples
        self.root = root
        self.transform = transform

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, i):
        img_id, label = self.samples[i]
        path = os.path.join(self.root, "images", img_id + ".jpg")
        try:
            img = Image.open(path).convert("RGB")
        except Exception:
            img = Image.new("RGB", (64, 64), (128, 128, 128))
        return self.transform(img), label


def load_samples(root):
    rows = list(csv.DictReader(open(os.path.join(root, "images.csv"))))
    by_class = {c: [] for c in CLASSES}
    for r in rows:
        lab = r["label"]
        if lab in EXCLUDE:
            continue
        lab = MERGE.get(lab, lab)
        if lab not in by_class:
            continue
        by_class[lab].append(r["image"])
    return by_class


def stratified_split(by_class, seed=42, val=0.1, test=0.1):
    rng = random.Random(seed)
    train, val_s, test_s = [], [], []
    for c, ids in by_class.items():
        ids = list(ids)
        rng.shuffle(ids)
        n = len(ids)
        n_test = max(1, int(round(n * test)))
        n_val = max(1, int(round(n * val)))
        test_s += [(i, CLASS_INDEX[c]) for i in ids[:n_test]]
        val_s += [(i, CLASS_INDEX[c]) for i in ids[n_test : n_test + n_val]]
        train += [(i, CLASS_INDEX[c]) for i in ids[n_test + n_val :]]
    return train, val_s, test_s


def build_transforms(size):
    train_tf = transforms.Compose(
        [
            transforms.RandomResizedCrop(size, scale=(0.68, 1.0), ratio=(0.75, 1.33)),
            transforms.RandomHorizontalFlip(),
            transforms.RandomRotation(15),
            transforms.ColorJitter(0.3, 0.3, 0.3, 0.06),
            transforms.ToTensor(),
            transforms.Normalize(MEAN, STD),
            transforms.RandomErasing(p=0.25, scale=(0.02, 0.2)),
        ]
    )
    eval_tf = transforms.Compose(
        [
            transforms.Resize((size, size)),
            transforms.ToTensor(),
            transforms.Normalize(MEAN, STD),
        ]
    )
    return train_tf, eval_tf


# ---------------------------------------------------------------- entraînement
@torch.no_grad()
def evaluate(model, loader, tta=False):
    model.eval()
    correct = total = 0
    preds_all, labels_all = [], []
    for x, y in loader:
        logits = model(x)
        if tta:
            logits = (logits + model(torch.flip(x, dims=[3]))) / 2
        pred = logits.argmax(1)
        correct += (pred == y).sum().item()
        total += y.numel()
        preds_all.append(pred.numpy())
        labels_all.append(y.numpy())
    return correct / max(total, 1), np.concatenate(preds_all), np.concatenate(labels_all)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--size", type=int, default=112)
    ap.add_argument("--epochs", type=int, default=45)
    ap.add_argument("--batch", type=int, default=64)
    ap.add_argument("--lr", type=float, default=3e-3)
    ap.add_argument("--threads", type=int, default=2)
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--widths", default="24,48,96,160,256")
    args = ap.parse_args()

    torch.manual_seed(args.seed)
    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.set_num_threads(args.threads)

    by_class = load_samples(args.data)
    train_s, val_s, test_s = stratified_split(by_class, seed=args.seed)
    print(f"classes={len(CLASSES)} train={len(train_s)} val={len(val_s)} test={len(test_s)}", flush=True)
    for c in CLASSES:
        print(f"  {c:12s} {len(by_class[c])}", flush=True)

    train_tf, eval_tf = build_transforms(args.size)
    train_ds = GarmentDataset(train_s, args.data, train_tf)
    val_ds = GarmentDataset(val_s, args.data, eval_tf)
    test_ds = GarmentDataset(test_s, args.data, eval_tf)

    counts = np.bincount([y for _, y in train_s], minlength=len(CLASSES))
    weights = (counts.sum() / (len(CLASSES) * np.maximum(counts, 1))) ** 0.5
    sample_w = [weights[y] for _, y in train_s]
    sampler = WeightedRandomSampler(sample_w, num_samples=len(train_s), replacement=True)

    train_loader = DataLoader(
        train_ds, batch_size=args.batch, sampler=sampler, num_workers=args.workers, drop_last=True
    )
    val_loader = DataLoader(val_ds, batch_size=128, num_workers=args.workers)
    test_loader = DataLoader(test_ds, batch_size=128, num_workers=args.workers)

    widths = tuple(int(w) for w in args.widths.split(","))
    model = GarmentNet(len(CLASSES), widths=widths)
    n_params = sum(p.numel() for p in model.parameters())
    print(f"params={n_params/1e6:.2f}M size={args.size}", flush=True)

    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-2)
    steps = args.epochs * len(train_loader)
    sched = torch.optim.lr_scheduler.OneCycleLR(
        opt, max_lr=args.lr, total_steps=steps, pct_start=0.25
    )
    crit = nn.CrossEntropyLoss(label_smoothing=0.1)

    best_acc, best_state = 0.0, None
    t0 = time.time()
    for epoch in range(args.epochs):
        model.train()
        run_loss, seen = 0.0, 0
        for x, y in train_loader:
            opt.zero_grad(set_to_none=True)
            loss = crit(model(x), y)
            loss.backward()
            opt.step()
            sched.step()
            run_loss += loss.item() * y.numel()
            seen += y.numel()
        val_acc, _, _ = evaluate(model, val_loader)
        if val_acc > best_acc:
            best_acc = val_acc
            best_state = {k: v.clone() for k, v in model.state_dict().items()}
        print(
            f"epoch {epoch+1:03d}/{args.epochs} loss={run_loss/seen:.4f} val={val_acc:.4f} "
            f"best={best_acc:.4f} elapsed={time.time()-t0:.0f}s",
            flush=True,
        )

    if best_state is not None:
        model.load_state_dict(best_state)
    test_acc, preds, labels = evaluate(model, test_loader, tta=True)
    per_class = {}
    for i, c in enumerate(CLASSES):
        m = labels == i
        per_class[c] = float((preds[m] == i).mean()) if m.sum() else None
    print(f"TEST top1 (TTA) = {test_acc:.4f}", flush=True)
    for c, a in per_class.items():
        print(f"  {c:12s} {a:.3f}" if a is not None else f"  {c:12s} n/a", flush=True)

    os.makedirs(args.out, exist_ok=True)
    model.eval()
    dummy = torch.zeros(1, 3, args.size, args.size)
    onnx_path = os.path.join(args.out, "garment_classifier.onnx")
    torch.onnx.export(
        model,
        dummy,
        onnx_path,
        input_names=["image"],
        output_names=["logits"],
        dynamic_axes={"image": {0: "batch"}, "logits": {0: "batch"}},
        opset_version=17,
        dynamo=False,
    )
    meta = {
        "name": "garment-classifier",
        "version": "1.0.0",
        "dataset": "alexeygrigorev/clothing-dataset (CC0-1.0)",
        "input": {"size": args.size, "mean": MEAN, "std": STD, "layout": "NCHW", "range": "0..1"},
        "classes": CLASSES,
        "typeToCategory": TYPE_TO_CATEGORY,
        "metrics": {
            "valTop1": round(best_acc, 4),
            "testTop1Tta": round(test_acc, 4),
            "perClassTest": per_class,
            "trainSamples": len(train_s),
            "valSamples": len(val_s),
            "testSamples": len(test_s),
        },
        "params": n_params,
        "trainedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    with open(os.path.join(args.out, "garment_classifier.json"), "w") as f:
        json.dump(meta, f, indent=2, ensure_ascii=False)
    print("exported", onnx_path, os.path.getsize(onnx_path), "bytes", flush=True)


if __name__ == "__main__":
    main()
