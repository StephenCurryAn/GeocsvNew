import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Intent } from './copilotIntent';

const root = path.resolve(__dirname, '../../../..');
const dir = process.env.RESEARCH_BGE_DIR || path.join(root, '.tmp/bge');
const python = () => process.env.MORPH_PYTHON || 'D:/Land/LandCodex/landscope/.analysis/Scripts/python.exe';
export function semanticAvailable(): boolean {
  return (
    existsSync(python()) &&
    ['model_quantized.onnx', 'tokenizer.json', 'packages/onnxruntime', 'packages/tokenizers'].every((file) =>
      existsSync(path.join(dir, file)),
    )
  );
}
const intents: Record<string, Intent> = {
  quartile: { action: 'branch', patch: { k: 4 } },
  tertile: { action: 'branch', patch: { k: 3 } },
  median: { action: 'branch', patch: { stat: 'median' } },
  mean: { action: 'branch', patch: { stat: 'mean' } },
  top: { action: 'top' },
  explain: { action: 'explain' },
  clear: { action: 'branch', clearFilters: true },
  roadzero: { action: 'branch', filter: { field: 'road', op: 'gt', value: 0 } },
};
// Restrict retrieval to a single supported operation without constraints or negation.
export async function semanticIntent(question: string): Promise<Intent | null> {
  const normalized = question.replace(/能不能/g, '可以').replace(/不一样/g, '不同');
  if (
    !semanticAvailable() ||
    /不|别|禁止|除非|除了|但|同时|以及|然后|并|且|或者|还是|对比|比较|[0-9０-９]|[一二三四五六七八九十]+年|人口|人数|收入|经济|预测|因果|年份|年度|代码|SQL/i.test(
      normalized,
    )
  )
    return null;
  return new Promise((resolve) => {
    const child = execFile(
      python(),
      [path.join(root, 'scripts/research_semantic.py')],
      {
        timeout: 12000,
        maxBuffer: 8192,
        windowsHide: true,
        env: { ...process.env, RESEARCH_BGE_DIR: dir, PYTHONUTF8: '1' },
      },
      (error, stdout) => {
        if (error) return resolve(null);
        try {
          const r = JSON.parse(stdout);
          if (
            typeof r.score !== 'number' ||
            typeof r.margin !== 'number' ||
            r.score < 0.8 ||
            r.margin < 0.055 ||
            !Object.prototype.hasOwnProperty.call(intents, r.label)
          )
            return resolve(null);
          resolve(structuredClone(intents[r.label]));
        } catch {
          resolve(null);
        }
      },
    );
    child.stdin?.end(JSON.stringify({ question }));
  });
}
