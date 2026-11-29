"""Phase 2 exit gate: verifies all 5 chaos scenarios flow 100% through Condense -> ws-bridge WS."""
import asyncio
import json
import subprocess
import sys
import time
from pathlib import Path

import httpx
import websockets


async def run_verify() -> None:
    sim_proc = subprocess.Popen(
        [sys.executable, str(Path("services/simulator/main.py"))],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    ws_proc = subprocess.Popen(
        [sys.executable, str(Path("services/ws-bridge/main.py"))],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            for url in ("http://127.0.0.1:8001/health", "http://127.0.0.1:8000/health"):
                for _ in range(40):
                    try:
                        r = await client.get(url)
                        if r.status_code == 200:
                            break
                    except Exception:
                        await asyncio.sleep(0.25)
                else:
                    raise RuntimeError(f"Service failed to start: {url}")

            frames: list[dict] = []
            stop = False

            async def reader():
                async with websockets.connect("ws://127.0.0.1:8000/ws/stream?city=bengaluru") as ws:
                    while not stop:
                        try:
                            raw = await asyncio.wait_for(ws.recv(), timeout=1.0)
                            frames.append(json.loads(raw))
                        except asyncio.TimeoutError:
                            continue

            rtask = asyncio.create_task(reader())
            try:
                # Wait for Condense to emit twins (confirms live Condense deployment)
                deadline = time.time() + 20
                while time.time() < deadline and not any(f["type"] == "TWIN_UPDATE" for f in frames):
                    await asyncio.sleep(0.5)
                assert any(f["type"] == "TWIN_UPDATE" for f in frames), "No TWIN_UPDATE from Condense within 20s"
                print("Live Condense TWIN_UPDATE stream confirmed.")

                # 1. Single-car bump -> emits PENDING (1/3), must NOT spawn ACTIVE hazard
                base_active = sum(1 for f in frames if f["type"] == "HAZARD_UPDATE" and f["payload"].get("status") == "ACTIVE")
                await client.post("http://127.0.0.1:8001/chaos/single-car-bump?city=bengaluru")
                await asyncio.sleep(3.0)
                assert sum(1 for f in frames if f["type"] == "HAZARD_UPDATE" and f["payload"].get("status") == "ACTIVE") == base_active, "Single bump falsely spawned ACTIVE hazard!"
                assert any(f["type"] == "HAZARD_UPDATE" and f["payload"].get("status") == "PENDING" for f in frames), "Single bump did not emit PENDING 1/3!"
                print("1/5 single-car-bump PENDING 1/3 (non-ACTIVE) OK.")

                # 2. Swarm hazard -> ACTIVE hazard + STOP_HANDOFF_AND_CHARGE
                await client.post("http://127.0.0.1:8001/chaos/swarm-hazard?city=bengaluru")
                deadline = time.time() + 12
                while time.time() < deadline:
                    has_haz = any(f["type"] == "HAZARD_UPDATE" and f["payload"].get("status") == "ACTIVE" for f in frames)
                    has_handoff = any(f["type"] == "DISPATCH_ACTION" and f["payload"].get("action_type") == "STOP_HANDOFF_AND_CHARGE" for f in frames)
                    if has_haz and has_handoff:
                        break
                    await asyncio.sleep(0.4)
                assert has_haz and has_handoff, "Swarm hazard or STOP_HANDOFF_AND_CHARGE missing"
                print("2/5 swarm-hazard + STOP_HANDOFF_AND_CHARGE OK.")

                # 3. Ghost charger -> GHOST status
                await client.post("http://127.0.0.1:8001/chaos/ghost-charger?city=bengaluru")
                deadline = time.time() + 14
                has_ghost = False
                while time.time() < deadline:
                    has_ghost = any(f["type"] == "CHARGER_UPDATE" and f["payload"].get("verified_status") == "GHOST" for f in frames)
                    if has_ghost:
                        break
                    await asyncio.sleep(0.5)
                assert has_ghost, "Ghost charger did not flip to GHOST"
                print("3/5 ghost-charger audit OK.")

                # 4. Afternoon charge cliff -> wave_slots + UNPLUG_NOW
                await client.post("http://127.0.0.1:8001/chaos/afternoon-charge-cliff?city=bengaluru")
                deadline = time.time() + 10
                has_unplug = False
                while time.time() < deadline:
                    has_unplug = any(f["type"] == "DISPATCH_ACTION" and f["payload"].get("action_type") == "UNPLUG_NOW" for f in frames)
                    if has_unplug:
                        break
                    await asyncio.sleep(0.4)
                assert has_unplug, "Afternoon cliff did not emit UNPLUG_NOW"
                print("4/5 afternoon-charge-cliff + UNPLUG_NOW OK.")

                # 5. Corrupt CAN & tunnel -> DLQ reasons
                await client.post("http://127.0.0.1:8001/chaos/corrupt-can-and-tunnel?city=bengaluru")
                deadline = time.time() + 10
                reasons: set[str] = set()
                while time.time() < deadline:
                    reasons = {f["payload"].get("reject_reason") for f in frames if f["type"] == "DLQ_EVENT"}
                    if {"PHYSICS_OOB", "GPS_TELEPORT", "BAD_SCHEMA", "LATE_TUNNEL_BACKFILL"} <= reasons:
                        break
                    await asyncio.sleep(0.4)
                assert {"PHYSICS_OOB", "GPS_TELEPORT", "BAD_SCHEMA", "LATE_TUNNEL_BACKFILL"} <= reasons, f"Missing DLQ reasons: {reasons}"
                print("5/5 corrupt-can-and-tunnel DLQ OK:", sorted(reasons))

                snap = (await client.get("http://127.0.0.1:8000/api/snapshot?city=bengaluru")).json()
                assert len(snap["twins"]) >= 10 and len(snap["chargers"]) >= 4, "Snapshot incomplete"
                print("Phase 2 End-to-End Condense Exit Gate PASSED.")
            finally:
                stop = True
                await rtask
    finally:
        for p in (sim_proc, ws_proc):
            p.terminate()
            p.wait(timeout=5)


if __name__ == "__main__":
    asyncio.run(run_verify())
