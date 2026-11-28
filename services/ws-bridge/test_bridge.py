"""Minimal smoke check for ws-bridge state aggregation & snapshot."""
import os
os.environ["BRIDGE_DRY_RUN"] = "1"

from main import BridgeState, PREFIX  # noqa: E402


def main() -> None:
    st = BridgeState()
    f1 = st.apply(f"{PREFIX}ion.vehicle.twins", {"vehicle_id": "VAN-14", "city": "bengaluru", "event_ts_ms": 1000})
    f2 = st.apply(f"{PREFIX}ion.actions.dispatch", {"action_id": "act_1", "city": "bengaluru", "created_ts_ms": 1000})
    f3 = st.apply(f"{PREFIX}ion.dlq.malformed", {"dlq_id": "d1", "city": "bengaluru", "rejected_ts_ms": 1000})
    assert f1["type"] == "TWIN_UPDATE"
    assert f2["type"] == "DISPATCH_ACTION"
    assert f3["type"] == "DLQ_EVENT"
    snap = st.snapshot("bengaluru")
    assert len(snap["twins"]) == 1 and len(snap["actions"]) == 1 and len(snap["dlq"]) == 1
    assert st.metrics()["dlq_count"] == 1
    print("WS Bridge state & snapshot OK.")


if __name__ == "__main__":
    main()
