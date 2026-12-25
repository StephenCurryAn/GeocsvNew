"""Local BGE retrieval for research-guide operation suggestions."""
import json
import os
from pathlib import Path
import sys

ROOT = Path(os.environ.get("RESEARCH_BGE_DIR", Path(__file__).resolve().parents[1] / ".tmp" / "bge"))
sys.path.insert(0, str(ROOT / "packages"))
EXAMPLES = {
    "count": ["统计每个行政区域内的设施数量", "把点位事件按街道汇总"],
    "rate": ["按人口计算每万人服务设施数", "用人口规模对数量进行标准化"],
    "density": ["测量各区域内道路总长度并除以面积", "按区域计算河流长度密度"],
    "change": ["比较两个年份各类土地覆被的面积比例", "计算分类栅格覆盖率的时间变化"],
    "lisa": ["检验相邻区域是否存在显著的高值低值聚集", "识别空间自相关和局部热点"],
    "correlation": ["分析两个指标之间的统计相关程度", "检验设施水平与道路密度的关系"],
}


def main():
    import numpy as np
    import onnxruntime as ort
    from tokenizers import Tokenizer

    question = json.load(sys.stdin)["question"]
    tokenizer = Tokenizer.from_file(str(ROOT / "tokenizer.json"))
    tokenizer.enable_truncation(max_length=128)
    tokenizer.enable_padding()
    labels = [k for k, texts in EXAMPLES.items() for _ in texts]
    encoded = tokenizer.encode_batch([text for texts in EXAMPLES.values() for text in texts] + [question])
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    session = ort.InferenceSession(str(ROOT / "model_quantized.onnx"), sess_options=opts, providers=["CPUExecutionProvider"])
    vectors = session.run(None, {
        "input_ids": np.array([e.ids for e in encoded], dtype=np.int64),
        "attention_mask": np.array([e.attention_mask for e in encoded], dtype=np.int64),
        "token_type_ids": np.array([e.type_ids for e in encoded], dtype=np.int64),
    })[0][:, 0, :]
    vectors /= np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-12)
    scores = vectors[:-1] @ vectors[-1]
    ranking = sorted(((key, max(float(s) for s, label in zip(scores, labels) if label == key))
                      for key in EXAMPLES), key=lambda item: item[1], reverse=True)
    print(json.dumps({"step": ranking[0][0], "score": ranking[0][1],
                      "margin": ranking[0][1] - ranking[1][1]}))


if __name__ == "__main__":
    main()
