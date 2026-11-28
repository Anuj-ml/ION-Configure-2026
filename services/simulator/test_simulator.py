"""Minimal smoke check for FleetSimulator physics and all 5 chaos triggers."""
import os
os.environ["SIM_DRY_RUN"] = "1"

from main import FleetSimulator  # noqa: E402


def main() -> None:
    sim = FleetSimulator(dry_run=True)
    assert len(sim.vans) == 36, f"Expected 36 vans, got {len(sim.vans)}"
    counts = sim.step_once()
    assert counts == {"can": 36, "jobs": 36, "chargers": 8}, counts

    for fn in (
        sim.trigger_single_car_bump,
        sim.trigger_swarm_hazard,
        sim.trigger_ghost_charger,
        sim.trigger_afternoon_cliff,
        sim.trigger_corrupt_and_tunnel,
    ):
        res = fn("bengaluru")
        assert res["ok"] is True, res
    print("Simulator dry-run + 5 chaos triggers OK.")


if __name__ == "__main__":
    main()
