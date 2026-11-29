"""Minimal smoke check for ws-bridge state aggregation & snapshot."""
import os
os.environ["BRIDGE_DRY_RUN"] = "1"

from main import BridgeState, PREFIX  # noqa: E402


def main() -> None:
    st = BridgeState()
    f1 = st.apply(
        f"{PREFIX}ion.vehicle.twins",
        {
            "vehicle_id": "VAN-14",
            "city": "bengaluru",
            "event_ts_ms": 1000,
            "stage_timings": {"twin": {"ts_in_ms": 1000.0, "ts_out_ms": 1000.12, "transform_ms": 0.12}},
        },
    )
    f2 = st.apply(
        f"{PREFIX}ion.actions.dispatch",
        {
            "action_id": "act_1",
            "city": "bengaluru",
            "status": "PROPOSED",
            "created_ts_ms": 1000,
            "session_totals": {"actions": 0, "realized_inr": 0, "cost_of_inaction_inr": 0, "sla_min_saved": 0, "wasted_trips_avoided": 1},
        },
    )
    st.apply(
        f"{PREFIX}ion.actions.dispatch",
        {
            "action_id": "act_1",
            "city": "bengaluru",
            "status": "RESOLVED",
            "created_ts_ms": 1000,
            "session_totals": {"actions": 1, "realized_inr": 1450, "cost_of_inaction_inr": 0, "sla_min_saved": 22, "wasted_trips_avoided": 1},
        },
    )
    f3 = st.apply(f"{PREFIX}ion.dlq.malformed", {"dlq_id": "d1", "city": "bengaluru", "event_ts_ms": 950, "rejected_ts_ms": 1000})
    st.record_input_topic(f"{PREFIX}ion.can.telemetry")
    assert f1["type"] == "TWIN_UPDATE"
    assert f2["type"] == "DISPATCH_ACTION"
    assert f3["type"] == "DLQ_EVENT"
    snap = st.snapshot("bengaluru")
    assert len(snap["twins"]) == 1 and len(snap["actions"]) == 1 and len(snap["dlq"]) == 1
    assert snap["actions"][0]["status"] == "RESOLVED"
    assert snap["session_totals"]["realized_inr"] == 1450
    assert snap["dlq_total"] == 1
    m = st.metrics()
    assert m["dlq_count"] == 1 and m["dlq_count_by_city"]["bengaluru"] == 1
    assert m["stage_transform_ms"]["twin"] == 0.12
    assert m["topic_rates"]["ion.can.telemetry"] > 0
    print("WS Bridge state & snapshot OK.")


if __name__ == "__main__":
    main()
