"""Render all ION HTML/SVG diagram sources to 2x PNGs and ION-diagrams.pdf."""
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
SOURCES_DIR = ROOT / "sources"
DIAGRAMS_DIR = ROOT / "diagrams"
PDF_PATH = ROOT / "ION-diagrams.pdf"

READING_ORDER = [
    "01-architecture-diagram",
    "02-condense-pipeline",
    "04-hazard-to-dispatch-sequence",
    "06-agent-architecture",
    "03-kafka-topic-map",
    "05-state-machines",
    "07-charger-truth-and-waves",
    "08-energy-closure",
    "09-dispatcher-flow",
]


def main() -> None:
    DIAGRAMS_DIR.mkdir(parents=True, exist_ok=True)
    html_files = sorted(SOURCES_DIR.glob("[0-9][0-9]-*.html"))
    if not html_files:
        raise SystemExit("No numbered HTML sources found in submission/sources/")

    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge", headless=True)
        context = browser.new_context(viewport={"width": 1600, "height": 900}, device_scale_factor=2)
        page = context.new_page()

        for html_path in html_files:
            out_png = DIAGRAMS_DIR / f"{html_path.stem}.png"
            page.goto(html_path.resolve().as_uri(), wait_until="networkidle")
            page.evaluate("() => document.fonts.ready")
            canvas = page.locator(".canvas")
            box = canvas.bounding_box()
            if not box:
                raise RuntimeError(f"Missing .canvas in {html_path.name}")
            # Ensure viewport is wide enough so full .canvas renders without clipping
            w = max(1280, int(box["width"] + 16))
            h = max(720, int(box["height"] + 16))
            page.set_viewport_size({"width": w, "height": h})
            canvas.screenshot(path=str(out_png), type="png")
            with Image.open(out_png) as im:
                pw, ph = im.size
            size_kb = out_png.stat().st_size / 1024.0
            print(f"[render] {out_png.name}: {pw}x{ph} px, {size_kb:.1f} KB")
            if pw < 2400:
                raise RuntimeError(f"{out_png.name} width {pw} < 2400px")
            if out_png.stat().st_size > 3 * 1024 * 1024:
                raise RuntimeError(f"{out_png.name} exceeds 3 MB")

        browser.close()

    # Build multi-page PDF in reading order
    pages: list[Image.Image] = []
    for stem in READING_ORDER:
        png = DIAGRAMS_DIR / f"{stem}.png"
        if png.exists():
            im = Image.open(png).convert("RGB")
            pages.append(im)
    if pages:
        pages[0].save(PDF_PATH, "PDF", resolution=150.0, save_all=True, append_images=pages[1:])
        for im in pages:
            im.close()
        print(f"[pdf] {PDF_PATH.name}: {len(pages)} pages, {PDF_PATH.stat().st_size / 1024.0:.1f} KB")


if __name__ == "__main__":
    main()
