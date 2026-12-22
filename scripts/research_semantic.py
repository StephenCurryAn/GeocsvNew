"""Local BGE retrieval over a fixed set of workflow intents."""
import json
import os
from pathlib import Path
import sys

ROOT = Path(os.environ.get("RESEARCH_BGE_DIR", Path(__file__).resolve().parents[1] / ".tmp" / "bge"))
sys.path.insert(0, str(ROOT / "packages"))

EXAMPLES = {
    "quartile": ["把街镇分成四个尽量一样大的组", "按照样本数量分成四组，每组数量接近", "每组数量尽量一致，分四档"],
    "tertile": ["将样本平均分成三组", "每组数量尽量一样，分成三档"],
    "median": ["极端值影响太大，换个稳健的统计量", "希望减少离群值影响，用更稳健的统计方式", "用排序后居中的数代表每组"],
    "mean": ["用所有数值相加后除以数量", "改用算术平均来概括每组"],
    "top": ["哪些组表现最突出", "找出数值最高的那一组", "哪个组的指标最大"],
    "explain": ["为什么两次结果不一样", "解释两个版本的差别", "说说前后结果有什么区别"],
    "clear": ["取消所有筛选保留所有街镇", "恢复没有筛选的全部样本"],
    "roadzero": ["只保留有路网的街镇", "排除路网密度为零的街镇"],
}


def main():
    import numpy as np
    import onnxruntime as ort
    from tokenizers import Tokenizer

    question = json.load(sys.stdin)["question"]
    tok = Tokenizer.from_file(str(ROOT / "tokenizer.json"))
    tok.enable_truncation(max_length=128)
    tok.enable_padding()
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session = ort.InferenceSession(str(ROOT / "model_quantized.onnx"), sess_options=options, providers=["CPUExecutionProvider"])
    labels = [key for key, texts in EXAMPLES.items() for _ in texts]
    sentences = [text for texts in EXAMPLES.values() for text in texts] + [question]
    enc = tok.encode_batch(sentences)
    arrays = {
        "input_ids": np.array([e.ids for e in enc], dtype=np.int64),
        "attention_mask": np.array([e.attention_mask for e in enc], dtype=np.int64),
        "token_type_ids": np.array([e.type_ids for e in enc], dtype=np.int64),
    }
    vectors = session.run(None, arrays)[0][:, 0, :]
    vectors /= np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-12)
    scores = vectors[:-1] @ vectors[-1]
    ranked = sorted(((key, max(float(s) for s, label in zip(scores, labels) if label == key))
                     for key in EXAMPLES), key=lambda item: item[1], reverse=True)
    print(json.dumps({"label": ranked[0][0], "score": ranked[0][1],
                      "margin": ranked[0][1] - ranked[1][1]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
