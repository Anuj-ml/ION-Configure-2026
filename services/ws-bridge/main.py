"""Thin stateless Kafka-to-WebSocket fan-out bridge for ION."""
import asyncio
import json
import os
import threading
import time
import uuid
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from confluent_kafka import Consumer, Producer
from dotenv import load_dotenv
from fastapi import FastAPI, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

PREFIX = os.getenv("KAFKA_TOPIC_PREFIX", "tensors_")
TOPIC_MAP = {
    f"{PREFIX}ion.vehicle.twins": "TWIN_UPDATE",
    f"{PREFIX}ion.hazards.geofences": "HAZARD_UPDATE",
    f"{PREFIX}ion.chargers.truth": "CHARGER_UPDATE",
    f"{PREFIX}ion.actions.dispatch": "DISPATCH_ACTION",
    f"{PREFIX}ion.dlq.malformed": "DLQ_EVENT",
}
TOPIC_ACK = f"{PREFIX}ion.actions.ack"
INPUT_METER_TOPICS = [
    f"{PREFIX}ion.can.telemetry",
    f"{PREFIX}ion.fleet.jobs",
    f"{PREFIX}ion.grid.chargers",
    TOPIC_ACK,
]
ALL_METERED_TOPICS = list(TOPIC_MAP.keys()) + INPUT_METER_TOPICS


class AckRequest(BaseModel):
    decision: str
    reason: str | None = None
    decided_by: str | None = None


class BridgeState:
    def __init__(self) -> None:
        self.twins: dict[str, dict[str, Any]] = {}
        self.hazards: dict[str, dict[str, Any]] = {}
        self.chargers: dict[str, dict[str, Any]] = {}
        self.actions: deque[dict[str, Any]] = deque(maxlen=40)
        self.session_totals: dict[str, int] = {
            "actions": 0,
            "realized_inr": 0,
            "cost_of_inaction_inr": 0,
            "sla_min_saved": 0,
            "wasted_trips_avoided": 0,
        }
        self.dlq: deque[dict[str, Any]] = deque(maxlen=60)
        self.dlq_by_city: dict[str, deque[dict[str, Any]]] = {
            "bengaluru": deque(maxlen=60),
            "mumbai": deque(maxlen=60),
        }
        self.dlq_total = 0
        self.dlq_total_by_city: dict[str, int] = {"bengaluru": 0, "mumbai": 0}
        self.clients: dict[WebSocket, str] = {}
        self.msg_timestamps: deque[float] = deque(maxlen=2000)
        self.topic_timestamps: dict[str, deque[float]] = {t: deque(maxlen=600) for t in ALL_METERED_TOPICS}
        self.topic_last_event_ms: dict[str, int] = {}
        self.latencies: deque[int] = deque(maxlen=200)
        self.stage_latencies: dict[str, deque[float]] = {
            s: deque(maxlen=60) for s in ("gatekeeper", "swarm", "twin", "charger", "dispatch")
        }

    def record_input_topic(self, topic: str) -> None:
        now = time.time()
        if topic in self.topic_timestamps:
            self.topic_timestamps[topic].append(now)
        self.topic_last_event_ms[topic] = int(now * 1000)

    def apply(self, topic: str, payload: dict[str, Any]) -> dict[str, Any]:
        now = time.time()
        now_ms = int(now * 1000)
        self.msg_timestamps.append(now)
        self.topic_timestamps.setdefault(topic, deque(maxlen=600)).append(now)
        self.topic_last_event_ms[topic] = now_ms

        src_ts = payload.get("event_ts_ms") or payload.get("created_ts_ms") or payload.get("spawned_ts_ms") or payload.get("rejected_ts_ms") or now_ms
        e2e_ms = max(1, min(5000, now_ms - int(src_ts)))
        self.latencies.append(e2e_ms)

        timings = payload.get("stage_timings")
        if isinstance(timings, dict):
            for st_key, st_val in timings.items():
                if st_key in self.stage_latencies and isinstance(st_val, dict) and "transform_ms" in st_val:
                    self.stage_latencies[st_key].append(float(st_val["transform_ms"]))

        ftype = TOPIC_MAP[topic]
        if ftype == "TWIN_UPDATE":
            self.twins[payload["vehicle_id"]] = payload
        elif ftype == "HAZARD_UPDATE":
            self.hazards[payload["h3_index"]] = payload
        elif ftype == "CHARGER_UPDATE":
            self.chargers[payload["charger_id"]] = payload
        elif ftype == "DISPATCH_ACTION":
            aid = payload.get("action_id")
            idx = next((i for i, a in enumerate(self.actions) if a.get("action_id") == aid), None)
            if idx is not None:
                self.actions[idx] = payload
            else:
                self.actions.appendleft(payload)
            if isinstance(payload.get("session_totals"), dict):
                self.session_totals = dict(payload["session_totals"])
        elif ftype == "DLQ_EVENT":
            self.dlq.appendleft(payload)
            self.dlq_total += 1
            c = str(payload.get("city") or "bengaluru")
            self.dlq_by_city.setdefault(c, deque(maxlen=60)).appendleft(payload)
            self.dlq_total_by_city[c] = self.dlq_total_by_city.get(c, 0) + 1

        return {
            "type": ftype,
            "ingest_ts_ms": now_ms,
            "e2e_latency_ms": e2e_ms,
            "payload": payload,
        }

    def metrics(self) -> dict[str, Any]:
        now = time.time()
        cutoff = now - 2.0
        while self.msg_timestamps and self.msg_timestamps[0] < cutoff:
            self.msg_timestamps.popleft()
        ev_s = round(len(self.msg_timestamps) / 2.0, 1)

        topic_rates = {}
        for t, q in self.topic_timestamps.items():
            while q and q[0] < cutoff:
                q.popleft()
            short = t.replace(PREFIX, "")
            topic_rates[short] = round(len(q) / 2.0, 1)

        avg_lat = int(sum(self.latencies) / len(self.latencies)) if self.latencies else 0
        stage_transform_ms = {
            s: round(sum(q) / len(q), 2) if q else None
            for s, q in self.stage_latencies.items()
        }
        return {
            "events_per_sec": ev_s,
            "e2e_latency_ms": avg_lat,
            "dlq_count": self.dlq_total,
            "dlq_count_by_city": dict(self.dlq_total_by_city),
            "topic_rates": topic_rates,
            "topic_last_event_ms": {
                t.replace(PREFIX, ""): ts for t, ts in self.topic_last_event_ms.items()
            },
            "stage_transform_ms": stage_transform_ms,
            "session_totals": dict(self.session_totals),
            "active_clients": len(self.clients),
        }

    def snapshot(self, city: str) -> dict[str, Any]:
        def match(d: dict[str, Any]) -> bool:
            return city == "all" or d.get("city") == city

        dlq_list = list(self.dlq) if city == "all" else list(self.dlq_by_city.get(city, []))
        return {
            "city": city,
            "twins": [v for v in self.twins.values() if match(v)],
            "hazards": [v for v in self.hazards.values() if match(v) and v.get("status") not in ("EXPIRED", "EXPIRED_UNCONFIRMED")],
            "chargers": [v for v in self.chargers.values() if match(v)],
            "actions": [a for a in self.actions if match(a)],
            "session_totals": dict(self.session_totals),
            "dlq": dlq_list,
            "dlq_total": self.dlq_total if city == "all" else self.dlq_total_by_city.get(city, 0),
            "metrics": self.metrics(),
        }


state = BridgeState()
ack_producer: Producer | None = None


def get_ack_producer() -> Producer | None:
    global ack_producer
    if os.getenv("BRIDGE_DRY_RUN", "0") == "1":
        return None
    if ack_producer is None:
        ack_producer = Producer({
            "bootstrap.servers": os.environ["KAFKA_BOOTSTRAP_SERVERS"],
            "security.protocol": os.getenv("KAFKA_SECURITY_PROTOCOL", "SASL_PLAINTEXT"),
            "sasl.mechanisms": os.getenv("KAFKA_SASL_MECHANISM", "SCRAM-SHA-512"),
            "sasl.username": os.environ["KAFKA_USERNAME"],
            "sasl.password": os.environ["KAFKA_PASSWORD"],
            "linger.ms": 5,
        })
    return ack_producer


async def broadcast(frame: dict[str, Any]) -> None:
    if not state.clients:
        return
    city = frame.get("payload", {}).get("city")
    raw = json.dumps(frame)
    dead = []
    for ws, sub_city in list(state.clients.items()):
        if frame["type"] != "PIPELINE_METRICS" and sub_city != "all" and city and city != sub_city:
            continue
        try:
            await ws.send_text(raw)
        except Exception:
            dead.append(ws)
    for ws in dead:
        state.clients.pop(ws, None)


@asynccontextmanager
async def lifespan(_: FastAPI):
    loop = asyncio.get_running_loop()
    stop = threading.Event()

    def consume_loop():
        if os.getenv("BRIDGE_DRY_RUN", "0") == "1":
            return
        consumer = Consumer({
            "bootstrap.servers": os.environ["KAFKA_BOOTSTRAP_SERVERS"],
            "security.protocol": os.getenv("KAFKA_SECURITY_PROTOCOL", "SASL_PLAINTEXT"),
            "sasl.mechanisms": os.getenv("KAFKA_SASL_MECHANISM", "SCRAM-SHA-512"),
            "sasl.username": os.environ["KAFKA_USERNAME"],
            "sasl.password": os.environ["KAFKA_PASSWORD"],
            "group.id": os.getenv("BRIDGE_GROUP_ID", f"{PREFIX}ion-ws-bridge-{uuid.uuid4().hex[:6]}"),
            "auto.offset.reset": "latest",
        })
        consumer.subscribe(ALL_METERED_TOPICS)
        try:
            while not stop.is_set():
                msg = consumer.poll(0.1)
                if msg is None or msg.error():
                    continue
                t = msg.topic()
                if t not in TOPIC_MAP:
                    state.record_input_topic(t)
                    continue
                try:
                    payload = json.loads(msg.value().decode("utf-8"))
                    frame = state.apply(t, payload)
                    asyncio.run_coroutine_threadsafe(broadcast(frame), loop)
                except Exception:
                    continue
        finally:
            consumer.close()

    thread = threading.Thread(target=consume_loop, daemon=True)
    thread.start()

    async def metrics_loop():
        while not stop.is_set():
            m = state.metrics()
            await broadcast({
                "type": "PIPELINE_METRICS",
                "ingest_ts_ms": int(time.time() * 1000),
                "e2e_latency_ms": m["e2e_latency_ms"],
                "payload": m,
            })
            await asyncio.sleep(1.0)

    mtask = asyncio.create_task(metrics_loop())
    try:
        yield
    finally:
        stop.set()
        mtask.cancel()
        thread.join(timeout=3)


app = FastAPI(title="ION Thin WebSocket Bridge", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.get("/health")
def health():
    return {"ok": True, **state.metrics()}


@app.get("/api/snapshot")
def get_snapshot(city: str = Query("bengaluru")):
    return state.snapshot(city)


@app.post("/api/actions/{action_id}/ack")
def ack_action(action_id: str, body: AckRequest):
    decided_ts_ms = int(time.time() * 1000)
    payload = {
        "action_id": action_id,
        "decision": body.decision.upper(),
        "reason": body.reason,
        "decided_by": body.decided_by or "dispatcher",
        "decided_ts_ms": decided_ts_ms,
    }
    prod = get_ack_producer()
    if prod is not None:
        prod.produce(TOPIC_ACK, key=action_id.encode(), value=json.dumps(payload).encode())
        prod.flush(3)
    state.record_input_topic(TOPIC_ACK)
    return {"ok": True, **payload, "topic": TOPIC_ACK}


@app.websocket("/ws/stream")
async def ws_stream(websocket: WebSocket, city: str = Query("bengaluru")):
    await websocket.accept()
    state.clients[websocket] = city
    try:
        while True:
            msg = await websocket.receive_text()
            if msg.startswith("city:"):
                state.clients[websocket] = msg.split(":", 1)[1].strip()
    except WebSocketDisconnect:
        state.clients.pop(websocket, None)


if __name__ == "__main__":
    import uvicorn
    import logging
    # Silence access log spam (/health, /v1/models probes) so stdout buffer never overflows
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=int(os.getenv("WS_BRIDGE_PORT", "8000")),
        reload=False,
        access_log=False,
    )
