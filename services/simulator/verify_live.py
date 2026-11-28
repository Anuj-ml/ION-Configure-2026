"""Phase 1 live exit gate: starts simulator, fires 5 /chaos endpoints, verifies Kafka topics."""
import os
import subprocess
import sys
import time
import uuid
from pathlib import Path

import httpx
from confluent_kafka import Consumer
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[2] / ".env")
PREFIX = os.getenv("KAFKA_TOPIC_PREFIX", "tensors_")
TOPICS = [f"{PREFIX}ion.can.telemetry", f"{PREFIX}ion.fleet.jobs", f"{PREFIX}ion.grid.chargers"]


def main() -> None:
    proc = subprocess.Popen(
        [sys.executable, str(Path(__file__).parent / "main.py")],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    try:
        base = "http://127.0.0.1:8001"
        for _ in range(30):
            try:
                r = httpx.get(f"{base}/health", timeout=1.0)
                if r.status_code == 200:
                    break
            except Exception:
                time.sleep(0.25)
        else:
            raise RuntimeError("Simulator failed to start")

        time.sleep(1.5)
        print("Health:", httpx.get(f"{base}/health", timeout=2.0).json())
        for ep in (
            "/chaos/single-car-bump",
            "/chaos/swarm-hazard",
            "/chaos/ghost-charger",
            "/chaos/afternoon-charge-cliff",
            "/chaos/corrupt-can-and-tunnel",
        ):
            res = httpx.post(f"{base}{ep}", timeout=5.0)
            res.raise_for_status()
            print(ep, "->", res.json())

        consumer = Consumer({
            "bootstrap.servers": os.environ["KAFKA_BOOTSTRAP_SERVERS"],
            "security.protocol": os.environ["KAFKA_SECURITY_PROTOCOL"],
            "sasl.mechanisms": os.environ["KAFKA_SASL_MECHANISM"],
            "sasl.username": os.environ["KAFKA_USERNAME"],
            "sasl.password": os.environ["KAFKA_PASSWORD"],
            "group.id": f"{PREFIX}phase1-verify-{uuid.uuid4().hex[:6]}",
            "auto.offset.reset": "earliest",
        })
        consumer.subscribe(TOPICS)
        seen = {t: 0 for t in TOPICS}
        deadline = time.time() + 25
        while time.time() < deadline and any(v == 0 for v in seen.values()):
            msg = consumer.poll(0.5)
            if msg is None:
                continue
            if msg.error():
                print("Consumer err:", msg.error())
                continue
            seen[msg.topic()] = seen.get(msg.topic(), 0) + 1
        consumer.close()
        print("Kafka topic counts:", seen)
        assert all(v > 0 for v in seen.values()), f"Missing topic traffic: {seen}"
        print("Phase 1 Live Exit Gate OK.")
    finally:
        proc.terminate()
        out, _ = proc.communicate(timeout=5)
        if out:
            print("Simulator output tail:\n" + out.decode(errors="ignore")[-800:])


if __name__ == "__main__":
    main()
