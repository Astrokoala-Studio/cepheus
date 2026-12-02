import json
from pathlib import Path
import tiktoken

ROOT = Path(__file__).resolve().parent
enc = tiktoken.get_encoding("cl100k_base")
files = ["return-flow.md", "return-flow.cep", "return-flow.html", "return-flow.cepv"]
result = {}
for name in files:
    text = (ROOT / name).read_text(encoding="utf-8")
    tokens = enc.encode(text)
    result[name] = {"chars": len(text), "tokens": len(tokens)}
result["comparison"] = {
    "facts_saving_pct": round((1 - result["return-flow.cep"]["tokens"] / result["return-flow.md"]["tokens"]) * 100, 1),
    "view_saving_pct": round((1 - result["return-flow.cepv"]["tokens"] / result["return-flow.html"]["tokens"]) * 100, 1),
}
(ROOT / "token-counts.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(result, ensure_ascii=False, indent=2))
