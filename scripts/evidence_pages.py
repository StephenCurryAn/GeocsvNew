"""Read only local PDF pages, or rank a bounded list of excerpts on CPU."""
import json
import os
from pathlib import Path
import sys

if sys.argv[1] == "pdf":
    import pymupdf
    with pymupdf.open(stream=sys.stdin.buffer.read(), filetype="pdf") as source:
        if source.needs_pass or not 1 <= len(source) <= 300:
            raise ValueError("encrypted or too many pages")
        pages = [page.get_text()[:32000].replace("\0", "") for page in source]
        print(json.dumps(pages, ensure_ascii=False))
else:
    root = Path(os.environ.get("RESEARCH_BGE_DIR") or Path(__file__).resolve().parents[1] / ".tmp/bge")
    sys.path.insert(0, str(root / "packages"))
    import numpy as np
    import onnxruntime as ort
    from tokenizers import Tokenizer
    tok = Tokenizer.from_file(str(root / "tokenizer.json"))
    tok.enable_truncation(max_length=192)
    tok.enable_padding()
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    s = ort.InferenceSession(str(root / "model_quantized.onnx"), sess_options=options, providers=["CPUExecutionProvider"])
    items = json.load(sys.stdin)
    vectors = []
    for i in range(0, len(items), 6):
        batch = tok.encode_batch(items[i:i + 6])
        arrays = {key: np.array([getattr(e, name) for e in batch], dtype=np.int64)
                  for key, name in (("input_ids", "ids"), ("attention_mask", "attention_mask"), ("token_type_ids", "type_ids"))}
        vectors.extend(s.run(None, arrays)[0][:, 0, :])
    v = np.array(vectors)
    v /= np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-12)
    print(json.dumps((v[1:] @ v[0]).tolist()))
