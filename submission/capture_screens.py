"""Capture 5 live 1920x1080 screenshots from the running ION app during a live scenario."""
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
SCREENS_DIR = ROOT / "screens"
APP_URL = "http://localhost:5173/"
SIM_URL = "http://localhost:8001"


def trigger_post(url: str) -> None:
    req = urllib.request.Request(url, method="POST")
    with urllib.request.urlopen(req, timeout=5) as resp:
        resp.read()


def main() -> None:
    SCREENS_DIR.mkdir(parents=True, exist_ok=True)
    # Trigger live scenarios into Kafka -> Condense before opening UI
    try:
        trigger_post(f"{SIM_URL}/chaos/swarm-hazard?city=mumbai&type=waterlogging")
        time.sleep(1.5)
        trigger_post(f"{SIM_URL}/chaos/ghost-charger?city=mumbai")
        time.sleep(4.5)
    except Exception as exc:
        print(f"[screens] chaos trigger note: {exc}")

    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge", headless=True)
        context = browser.new_context(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
        page = context.new_page()
        page.goto(APP_URL, wait_until="domcontentloaded")
        # Wait for live fleet board & map tiles to settle
        page.wait_for_selector("text=FLEET_BOARD", timeout=15000)
        page.wait_for_timeout(4500)

        # 1. Console with active hazard + action queue + shift briefing
        p1 = SCREENS_DIR / "01-console-active-hazard.png"
        page.screenshot(path=str(p1), full_page=False)
        print(f"[screen] {p1.name} ({p1.stat().st_size / 1024:.1f} KB)")

        # 2. Ask ION answering live charger trust question
        ask_input = page.locator("#ask-ion-input")
        ask_input.click()
        page.wait_for_timeout(400)
        preset = page.get_by_role("button", name="Which chargers can I trust right now?")
        if preset.count() > 0:
            preset.first.click()
        else:
            ask_input.fill("Which chargers can I trust right now?")
            ask_input.press("Enter")
        page.wait_for_timeout(4000)
        p5 = SCREENS_DIR / "05-ask-ion.png"
        page.screenshot(path=str(p5), full_page=False)
        print(f"[screen] {p5.name} ({p5.stat().st_size / 1024:.1f} KB)")

        # Close Ask ION dock before switching views
        close_btns = page.locator("button[aria-label='Close']")
        if close_btns.count() > 0:
            close_btns.first.click()
            page.wait_for_timeout(300)

        # 3. Chargers view
        page.get_by_role("button", name="Chargers").first.click()
        page.wait_for_timeout(1500)
        p2 = SCREENS_DIR / "02-chargers.png"
        page.screenshot(path=str(p2), full_page=False)
        print(f"[screen] {p2.name} ({p2.stat().st_size / 1024:.1f} KB)")

        # 4. Van Detail view
        page.get_by_role("button", name="Van Detail").first.click()
        page.wait_for_timeout(1500)
        p3 = SCREENS_DIR / "03-van-detail.png"
        page.screenshot(path=str(p3), full_page=False)
        print(f"[screen] {p3.name} ({p3.stat().st_size / 1024:.1f} KB)")

        # 5. Under the Hood view
        page.get_by_role("button", name="Under the Hood").first.click()
        page.wait_for_timeout(1500)
        p4 = SCREENS_DIR / "04-under-the-hood.png"
        page.screenshot(path=str(p4), full_page=False)
        print(f"[screen] {p4.name} ({p4.stat().st_size / 1024:.1f} KB)")

        browser.close()


if __name__ == "__main__":
    main()
