"""Phase 0 Kafka connectivity & 8-topic budget smoke check."""
import json
import os
import sys
import time
import uuid
from dotenv import load_dotenv
from confluent_kafka import Consumer, Producer
from confluent_kafka.admin import AdminClient

load_dotenv()

PREFIX = os.getenv("KAFKA_TOPIC_PREFIX", "tensors_")
BUDGET_TOPICS = [
    f"{PREFIX}ion.can.telemetry",
    f"{PREFIX}ion.fleet.jobs",
    f"{PREFIX}ion.grid.chargers",
    f"{PREFIX}ion.hazards.geofences",
    f"{PREFIX}ion.vehicle.twins",
    f"{PREFIX}ion.chargers.truth",
    f"{PREFIX}ion.actions.dispatch",
    f"{PREFIX}ion.dlq.malformed",
]

CONF = {
    "bootstrap.servers": os.environ["KAFKA_BOOTSTRAP_SERVERS"],
    "security.protocol": os.environ["KAFKA_SECURITY_PROTOCOL"],
    "sasl.mechanisms": os.environ["KAFKA_SASL_MECHANISM"],
    "sasl.username": os.environ["KAFKA_USERNAME"],
    "sasl.password": os.environ["KAFKA_PASSWORD"],
}


def main() -> None:
    admin = AdminClient(CONF)
    md = admin.list_topics(timeout=10)
    existing = sorted(t for t in md.topics if t.startswith(PREFIX))
    print(f"Existing '{PREFIX}*' topics ({len(existing)}): {existing}")

    missing = [t for t in BUDGET_TOPICS if t not in md.topics]
    if missing:
        print(f"Missing {len(missing)} topics (create via Kafka portal): {missing}")
        sys.exit(1)

    test_topic = BUDGET_TOPICS[0]
    probe_id = f"phase0-{uuid.uuid4().hex[:8]}"
    payload = json.dumps({"probe_id": probe_id, "ts_ms": int(time.time() * 1000)}).encode()

    delivered = {"err": None}

    def on_delivery(err, msg):
        delivered["err"] = err
        if err is None:
            print(f"Broker ack: {msg.topic()}[{msg.partition()}]@{msg.offset()}")

    producer = Producer(CONF)
    producer.produce(test_topic, key=b"PHASE0-TEST", value=payload, on_delivery=on_delivery)
    producer.flush(10)
    if delivered["err"] is not None:
        raise RuntimeError(f"Produce failed: {delivered['err']}")

    consumer = Consumer({
        **CONF,
        "group.id": f"{PREFIX}phase0-smoke-{uuid.uuid4().hex[:6]}",
        "auto.offset.reset": "earliest",
    })
    consumer.subscribe([test_topic])
    deadline = time.time() + 15
    found = False
    while time.time() < deadline:
        msg = consumer.poll(1.0)
        if msg is None or msg.error():
            continue
        if probe_id in msg.value().decode(errors="ignore"):
            print(f"Consumed probe {probe_id} <- {test_topic} (p={msg.partition()}, off={msg.offset()})")
            found = True
            break
    consumer.close()
    assert found, f"Did not consume {probe_id} within 15s"
    print("Phase 0 Kafka connectivity OK.")


if __name__ == "__main__":
    main()
