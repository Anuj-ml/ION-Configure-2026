"""Read-only in-memory mirror of Condense outputs via ws-bridge snapshot + WebSocket."""
import asyncio
import json
import os
import time
from collections import deque
from typing import Any, Awaitable, Callable

import httpx
import websockets

BRIDGE_HTTP = os.getenv("WS_BRIDGE_HTTP_URL", "http://localhost:8000")
BRIDGE_WS = os.getenv("WS_BRIDGE_WS_URL", "ws://localhost:8000/ws/stream")
CITY = os.getenv("ION_CITY", "mumbai")


class AgentStateCache:
    def __init__(self) -> None:
        self.city = CITY
        self.twins: dict[str, dict[str, Any]] = {}
        self.hazards: dict[str, dict[str, Any]] = {}
        self.chargers: dict[str, dict[str, Any]] = {}
        self.actions: dict[str, dict[str, Any]] = {}
        self.action_order: deque[str] = deque(maxlen=60)
        self.session_totals: dict[str, int] = {
            "actions": 0,
            "realized_inr": 0,
            "cost_of_inaction_inr": 0,
            "sla_min_saved": 0,
            "wasted_trips_avoided": 0,
        }
        self.connected = False
        self.last_update_ms = 0
        self._seen_proposed: set[str] = set()
        self._on_material_change: Callable[[str], Awaitable[None]] | None = None
        self._on_new_proposed: Callable[[dict[str, Any]], Awaitable[None]] | None = None

    def set_callbacks(
        self,
        on_material_change: Callable[[str], Awaitable[None]],
        on_new_proposed: Callable[[dict[str, Any]], Awaitable[None]],
    ) -> None:
        self._on_material_change = on_material_change
        self._on_new_proposed = on_new_proposed

    def snapshot_dict(self) -> dict[str, Any]:
        ordered_actions = [self.actions[aid] for aid in self.action_order if aid in self.actions]
        return {
            "city": self.city,
            "twins": list(self.twins.values()),
            "hazards": [h for h in self.hazards.values() if h.get("status") not in ("EXPIRED", "EXPIRED_UNCONFIRMED")],
            "chargers": list(self.chargers.values()),
            "actions": ordered_actions,
            "session_totals": dict(self.session_totals),
        }

    def ingest_snapshot(self, snap: dict[str, Any]) -> None:
        for t in snap.get("twins") or []:
            self.twins[t["vehicle_id"]] = t
        for h in snap.get("hazards") or []:
            self.hazards[h["h3_index"]] = h
        for c in snap.get("chargers") or []:
            self.chargers[c["charger_id"]] = c
        for a in reversed(snap.get("actions") or []):
            aid = a["action_id"]
            self.actions[aid] = a
            if aid not in self.action_order:
                self.action_order.appendleft(aid)
            if a.get("status", "PROPOSED") == "PROPOSED":
                self._seen_proposed.add(aid)
        if isinstance(snap.get("session_totals"), dict):
            self.session_totals = dict(snap["session_totals"])
        self.last_update_ms = int(time.time() * 1000)

    async def apply_frame(self, frame: dict[str, Any]) -> None:
        ftype = frame.get("type")
        payload = frame.get("payload") or {}
        if ftype != "PIPELINE_METRICS" and payload.get("city") and payload.get("city") != self.city:
            return

        material_reason: str | None = None
        new_proposed: dict[str, Any] | None = None

        if ftype == "TWIN_UPDATE":
            self.twins[payload["vehicle_id"]] = payload
        elif ftype == "HAZARD_UPDATE":
            h3_idx = payload["h3_index"]
            prev_status = (self.hazards.get(h3_idx) or {}).get("status")
            new_status = payload.get("status")
            if new_status in ("EXPIRED", "EXPIRED_UNCONFIRMED"):
                self.hazards.pop(h3_idx, None)
                if prev_status in ("ACTIVE", "CLEARING"):
                    material_reason = f"hazard_expired:{h3_idx}"
            else:
                self.hazards[h3_idx] = payload
                if new_status == "ACTIVE" and prev_status != "ACTIVE":
                    material_reason = f"hazard_locked:{h3_idx}"
        elif ftype == "CHARGER_UPDATE":
            cid = payload["charger_id"]
            prev_status = (self.chargers.get(cid) or {}).get("verified_status")
            new_status = payload.get("verified_status")
            self.chargers[cid] = payload
            if prev_status and new_status != prev_status:
                material_reason = f"charger_flip:{cid}:{new_status}"
        elif ftype == "DISPATCH_ACTION":
            aid = payload["action_id"]
            prev_status = (self.actions.get(aid) or {}).get("status")
            new_status = payload.get("status", "PROPOSED")
            self.actions[aid] = payload
            if aid not in self.action_order:
                self.action_order.appendleft(aid)
            if isinstance(payload.get("session_totals"), dict):
                self.session_totals = dict(payload["session_totals"])
            if new_status != prev_status:
                material_reason = f"action:{aid}:{new_status}"
            if new_status == "PROPOSED" and aid not in self._seen_proposed:
                self._seen_proposed.add(aid)
                new_proposed = payload
        elif ftype == "PIPELINE_METRICS":
            if isinstance(payload.get("session_totals"), dict):
                self.session_totals = dict(payload["session_totals"])

        self.last_update_ms = int(time.time() * 1000)

        if new_proposed is not None and self._on_new_proposed is not None:
            await self._on_new_proposed(new_proposed)
        if material_reason is not None and self._on_material_change is not None:
            await self._on_material_change(material_reason)

    async def hydrate(self) -> None:
        async with httpx.AsyncClient(timeout=4.0) as client:
            r = await client.get(f"{BRIDGE_HTTP}/api/snapshot", params={"city": self.city})
            r.raise_for_status()
            self.ingest_snapshot(r.json())

    async def run_forever(self, stop_event: asyncio.Event) -> None:
        while not stop_event.is_set():
            try:
                await self.hydrate()
                if self._on_material_change is not None:
                    await self._on_material_change("hydrated")
                ws_url = f"{BRIDGE_WS}?city={self.city}"
                async with websockets.connect(ws_url, ping_interval=20, ping_timeout=20) as ws:
                    self.connected = True
                    while not stop_event.is_set():
                        try:
                            raw = await asyncio.wait_for(ws.recv(), timeout=1.0)
                        except asyncio.TimeoutError:
                            continue
                        frame = json.loads(raw)
                        await self.apply_frame(frame)
            except Exception:
                self.connected = False
                await asyncio.sleep(1.5)
