"""QA checks for ION diagram pack and tensors.zip."""
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent
ZIP_PATH = ROOT.parent / "tensors.zip"

CODE_FILES = [
    REPO / "condense-transforms" / "main.py",
    REPO / "condense-transforms" / "pipeline.py",
    REPO / "services" / "simulator" / "main.py",
    REPO / "services" / "ws-bridge" / "main.py",
    REPO / "services" / "agent" / "main.py",
    REPO / "services" / "agent" / "router.py",
    REPO / "services" / "agent" / "rules.py",
    REPO / "services" / "agent" / "tools.py",
    REPO / "apps" / "web" / "src" / "components" / "StreamDagView.tsx",
]

SECRET_PATTERNS_CS = ["GROQ", "API_KEY", "password", "SASL", "bootstrap", "token"]
SECRET_PATTERNS_CI = [r"api_key", r"password", r"sasl", r"bootstrap", r"token", r"groq_", r"gsk_", r"20\.219\.168\.118"]


def main() -> None:
    code_corpus = "\n".join(p.read_text(encoding="utf-8", errors="ignore") for p in CODE_FILES if p.exists())

    # 1. Verify every topic name mentioned in sources/ exists in repo code
    topics_found: set[str] = set()
    for src in sorted((ROOT / "sources").glob("[0-9][0-9]-*.html")):
        txt = src.read_text(encoding="utf-8")
        for m in re.findall(r"ion\.[a-z0-9_.]+", txt):
            topics_found.add(m.rstrip("."))

    expected_topics = {
        "ion.can.telemetry",
        "ion.fleet.jobs",
        "ion.grid.chargers",
        "ion.actions.ack",
        "ion.dlq.malformed",
        "ion.hazards.geofences",
        "ion.vehicle.twins",
        "ion.chargers.truth",
        "ion.actions.dispatch",
    }
    missing_in_code = [t for t in sorted(topics_found) if t not in code_corpus]
    if missing_in_code:
        raise SystemExit(f"[QA FAIL] Topics in diagrams missing from code: {missing_in_code}")
    if topics_found != expected_topics:
        raise SystemExit(f"[QA FAIL] Topic set mismatch: found={sorted(topics_found)}")
    print(f"[QA OK] All {len(topics_found)} Kafka topic names verified against code.")

    # 2. Verify stage labels/keys exist in StreamDagView / pipeline.py
    stage_tokens = ["GATEKEEPER", "H3 SWARM", "VEHICLE TWIN", "CHARGER TRUTH", "DISPATCH JOIN"]
    for st in stage_tokens:
        if st not in code_corpus:
            raise SystemExit(f"[QA FAIL] Stage name '{st}' not found in code")
    print(f"[QA OK] All 5 stage names verified against code.")

    # 3. Check PNG sizes (< 3 MB) and ZIP size (< 20 MB)
    for png in sorted((ROOT / "diagrams").glob("*.png")):
        sz = png.stat().st_size
        if sz > 3 * 1024 * 1024:
            raise SystemExit(f"[QA FAIL] {png.name} too large: {sz} bytes")
    if not ZIP_PATH.exists():
        raise SystemExit(f"[QA FAIL] Missing {ZIP_PATH}")
    z_sz = ZIP_PATH.stat().st_size
    if z_sz > 20 * 1024 * 1024:
        raise SystemExit(f"[QA FAIL] tensors.zip too large: {z_sz} bytes")
    print(f"[QA OK] Zip size {z_sz / 1024:.1f} KB (< 20 MB), all PNGs < 3 MB.")

    # 4. Grep whole zip for secrets (text files inside tensors.zip)
    hits: list[str] = []
    with zipfile.ZipFile(ZIP_PATH, "r") as zf:
        for info in zf.infolist():
            if info.is_dir() or info.filename.endswith((".png", ".woff2", ".pdf")):
                continue
            raw = zf.read(info.filename).decode("utf-8", errors="ignore")
            for pat in SECRET_PATTERNS_CS:
                if pat in raw:
                    hits.append(f"{info.filename}: case-sensitive hit '{pat}'")
            for pat in SECRET_PATTERNS_CI:
                if re.search(pat, raw, re.IGNORECASE):
                    hits.append(f"{info.filename}: regex hit '{pat}'")
    if hits:
        raise SystemExit("[QA FAIL] Secret grep hits:\n" + "\n".join(hits))
    print("[QA OK] Zero secret hits across tensors.zip (GROQ, API_KEY, password, SASL, bootstrap, token).")


if __name__ == "__main__":
    main()
