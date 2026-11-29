#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
PY="$REPO_ROOT/.venv/Scripts/python.exe"
if [ ! -x "$PY" ]; then
  PY="python3"
fi

echo "[1/4] Rendering 2x PNG diagrams & ION-diagrams.pdf..."
"$PY" "$SCRIPT_DIR/render.py"

echo "[2/4] Staging tensors/ bundle..."
STAGE="$SCRIPT_DIR/.stage/tensors"
rm -rf "$SCRIPT_DIR/.stage"
mkdir -p "$STAGE/diagrams" "$STAGE/sources/fonts" "$STAGE/screens"

COMMIT_HASH="$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || echo 'unknown')"
sed "s/__COMMIT_HASH__/${COMMIT_HASH}/g" "$SCRIPT_DIR/README.md" > "$STAGE/README.md"

cp "$SCRIPT_DIR/diagrams/"*.png "$STAGE/diagrams/"
cp "$SCRIPT_DIR/sources/"*.html "$STAGE/sources/"
cp "$SCRIPT_DIR/sources/_theme.css" "$STAGE/sources/"
cp "$SCRIPT_DIR/sources/fonts/"*.woff2 "$STAGE/sources/fonts/"
if compgen -G "$SCRIPT_DIR/screens/*.png" > /dev/null; then
  cp "$SCRIPT_DIR/screens/"*.png "$STAGE/screens/"
fi
if [ -f "$SCRIPT_DIR/ION-diagrams.pdf" ]; then
  cp "$SCRIPT_DIR/ION-diagrams.pdf" "$STAGE/ION-diagrams.pdf"
fi

echo "[3/4] Building tensors.zip..."
(
  cd "$SCRIPT_DIR"
  "$PY" -c "
import zipfile
from pathlib import Path
stage_root = Path('.stage').resolve()
zip_path = Path('..').resolve() / 'tensors.zip'
if zip_path.exists():
    zip_path.unlink()
with zipfile.ZipFile(zip_path, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
    for p in sorted(stage_root.rglob('*')):
        if p.is_file():
            zf.write(p, p.relative_to(stage_root).as_posix())
print(f'[zip] Wrote {zip_path} ({zip_path.stat().st_size / 1024:.1f} KB)')
"
)

rm -rf "$SCRIPT_DIR/.stage"

echo "[4/4] Running QA checks..."
"$PY" "$SCRIPT_DIR/qa_check.py"
echo "Done."
