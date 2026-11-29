"""ION Condense Custom Transform — Long-running Kafka stream processor."""
import json
import os
import signal
import sys
from pathlib import Path

from confluent_kafka import Consumer, Producer
from dotenv import load_dotenv

from pipeline import IonPipeline

load_dotenv(Path(__file__).resolve().parents[1] / ".env")
load_dotenv()

PREFIX = os.getenv("KAFKA_TOPIC_PREFIX", "tensors_")
TOPIC_IN_CAN = f"{PREFIX}ion.can.telemetry"
TOPIC_IN_JOBS = f"{PREFIX}ion.fleet.jobs"
TOPIC_IN_CHARGERS = f"{PREFIX}ion.grid.chargers"
TOPIC_IN_ACK = f"{PREFIX}ion.actions.ack"

OUT_TOPICS = {
    "hazards": f"{PREFIX}ion.hazards.geofences",
    "twins": f"{PREFIX}ion.vehicle.twins",
    "chargers_truth": f"{PREFIX}ion.chargers.truth",
    "dispatch": f"{PREFIX}ion.actions.dispatch",
    "dlq": f"{PREFIX}ion.dlq.malformed",
}


def kafka_base_conf() -> dict[str, str]:
    return {
        "bootstrap.servers": os.environ["KAFKA_BOOTSTRAP_SERVERS"],
        "security.protocol": os.getenv("KAFKA_SECURITY_PROTOCOL", "SASL_PLAINTEXT"),
        "sasl.mechanisms": os.getenv("KAFKA_SASL_MECHANISM", "SCRAM-SHA-512"),
        "sasl.username": os.environ["KAFKA_USERNAME"],
        "sasl.password": os.environ["KAFKA_PASSWORD"],
    }


def main() -> None:
    base = kafka_base_conf()
    consumer = Consumer({
        **base,
        "group.id": os.getenv("KAFKA_GROUP_ID", f"{PREFIX}ion-condense-pipeline-v1"),
        "auto.offset.reset": os.getenv("KAFKA_AUTO_OFFSET_RESET", "latest"),
    })
    producer = Producer({
        **base,
        "linger.ms": 10,
        "error_cb": lambda err: print(f"[condense-producer-err] {err}", flush=True),
    })

    consumer.subscribe([TOPIC_IN_CAN, TOPIC_IN_JOBS, TOPIC_IN_CHARGERS, TOPIC_IN_ACK])
    pipe = IonPipeline()
    running = True

    def stop_handler(*_):
        nonlocal running
        running = False

    signal.signal(signal.SIGINT, stop_handler)
    signal.signal(signal.SIGTERM, stop_handler)

    print(f"ION Condense Transform running on prefix={PREFIX}", flush=True)
    processed = 0
    try:
        while running:
            msg = consumer.poll(0.1)
            if msg is None:
                producer.poll(0)
                continue
            if msg.error():
                print(f"[condense-consumer-err] {msg.error()}", file=sys.stderr, flush=True)
                continue
            try:
                payload = json.loads(msg.value().decode("utf-8"))
            except Exception:
                vid = msg.key().decode(errors="ignore") if msg.key() else "UNKNOWN"
                producer.produce(
                    OUT_TOPICS["dlq"],
                    key=vid.encode(),
                    value=json.dumps({"vehicle_id": vid, "reject_reason": "BAD_JSON"}).encode(),
                )
                continue

            topic = msg.topic()
            emits = []
            if topic == TOPIC_IN_JOBS:
                pipe.process_job(payload)
            elif topic == TOPIC_IN_CHARGERS:
                emits = pipe.process_charger(payload)
            elif topic == TOPIC_IN_ACK:
                emits = pipe.process_ack(payload)
            elif topic == TOPIC_IN_CAN:
                emits = pipe.process_can(payload)

            for kind, key, doc in emits:
                producer.produce(OUT_TOPICS[kind], key=str(key).encode(), value=json.dumps(doc).encode())

            processed += 1
            if processed % 100 == 0:
                producer.poll(0)
    finally:
        consumer.close()
        producer.flush(5)
        print(f"ION Condense Transform stopped (processed={processed}).", flush=True)


if __name__ == "__main__":
    main()
