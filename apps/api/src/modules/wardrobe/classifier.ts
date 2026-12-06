import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

/**
 * Classifieur local de vêtements (ONNX, exécuté par onnxruntime-web en WebAssembly).
 * Aucun appel réseau, aucune clé API : la détection fonctionne hors ligne et gratuitement.
 */

export interface ClassScore {
  type: string;
  category: string;
  confidence: number;
}

export interface Classification {
  type: string | null;
  category: string | null;
  confidence: number;
  top: ClassScore[];
  model: string;
}

export interface ClassifierMeta {
  name: string;
  version: string;
  input: { size: number; mean: number[]; std: number[] };
  classes: string[];
  typeToCategory: Record<string, string>;
  metrics?: Record<string, unknown>;
}

interface OrtLike {
  env: { wasm: { numThreads: number; wasmPaths?: string } };
  InferenceSession: { create(path: string, opts?: unknown): Promise<{ run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array }>> }> };
  Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown;
}

export const MIN_CONFIDENCE = 0.4;

export class GarmentClassifier {
  private constructor(
    private readonly ort: OrtLike,
    private readonly session: Awaited<ReturnType<OrtLike['InferenceSession']['create']>>,
    readonly meta: ClassifierMeta
  ) {}

  static async load(modelPath: string, metaPath: string): Promise<GarmentClassifier> {
    if (!existsSync(modelPath) || !existsSync(metaPath)) {
      throw new Error('Modèle de classification introuvable.');
    }
    const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as ClassifierMeta;
    // onnxruntime-web est chargé dynamiquement : l'API démarre même si le moteur WASM est indisponible.
    const ort = (await import('onnxruntime-web')) as unknown as OrtLike;
    const reqFn = typeof require === 'function' && typeof require.resolve === 'function' ? require : createRequire(import.meta.url);
    const dist = dirname(reqFn.resolve('onnxruntime-web'));
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = pathToFileURL(dist + '/').href;
    const session = await ort.InferenceSession.create(modelPath, { executionProviders: ['wasm'] });
    return new GarmentClassifier(ort, session, meta);
  }

  static async tryLoad(modelsDir: string): Promise<GarmentClassifier | null> {
    try {
      return await GarmentClassifier.load(join(modelsDir, 'garment_classifier.onnx'), join(modelsDir, 'garment_classifier.json'));
    } catch (err) {
      console.warn('[classifier] indisponible :', err instanceof Error ? err.message : err);
      return null;
    }
  }

  async classify(image: Buffer): Promise<Classification> {
    const { size, mean, std } = this.meta.input;
    const raw = await sharp(image)
      .rotate()
      .flatten({ background: '#ffffff' })
      .resize(size, size, { fit: 'fill' })
      .removeAlpha()
      .raw()
      .toBuffer();

    const makeTensor = (flip: boolean) => {
      const data = new Float32Array(3 * size * size);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const sx = flip ? size - 1 - x : x;
          const src = (y * size + sx) * 3;
          const dst = y * size + x;
          data[dst] = (raw[src]! / 255 - mean[0]!) / std[0]!;
          data[size * size + dst] = (raw[src + 1]! / 255 - mean[1]!) / std[1]!;
          data[2 * size * size + dst] = (raw[src + 2]! / 255 - mean[2]!) / std[2]!;
        }
      }
      return new this.ort.Tensor('float32', data, [1, 3, size, size]);
    };

    // Moyenne des logits sur l'image et son miroir (test-time augmentation).
    const [a, b] = await Promise.all([
      this.session.run({ image: makeTensor(false) }),
      this.session.run({ image: makeTensor(true) }),
    ]);
    const la = a.logits!.data;
    const lb = b.logits!.data;
    const logits = Array.from(la, (v, i) => (v + lb[i]!) / 2);
    const max = Math.max(...logits);
    const exps = logits.map((v) => Math.exp(v - max));
    const sum = exps.reduce((acc, v) => acc + v, 0);
    const probs = exps.map((v) => v / sum);

    const top = probs
      .map((p, i) => ({
        type: this.meta.classes[i]!,
        category: this.meta.typeToCategory[this.meta.classes[i]!] ?? 'accessoires',
        confidence: p,
      }))
      .sort((x, y) => y.confidence - x.confidence)
      .slice(0, 3);

    const best = top[0]!;
    const confident = best.confidence >= MIN_CONFIDENCE;
    return {
      type: confident ? best.type : null,
      category: confident ? best.category : null,
      confidence: best.confidence,
      top,
      model: `${this.meta.name}@${this.meta.version}`,
    };
  }
}
