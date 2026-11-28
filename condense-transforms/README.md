# ION Condense Custom Transform (`tensors-ion`)

Runs all 5 ION real-time stages inside Condense (`Workspace: Tensors`, ID `203`):
1. Gatekeeper, DLQ & 15s event-time watermark
2. H3 res-9 Swarm Hazard Consensus (3+ distinct vans in 60s)
3. Vehicle Digital Twin & Manifest Energy Closure
4. Passive Charger Truth (`SUSPECT` / `GHOST` / `DERATED`) & 60-min Charge-Wave Deconflicter
5. Multi-Stream Decision Join (`ion.actions.dispatch` with `causal_chain`)

Deploy inside Condense:
- Copy `main.py`, `pipeline.py`, `requirements.txt`, `Dockerfile` to `/home/condense/workspace` in `tensors-ion`.
- Configure Kafka ENVs (`KAFKA_*`), Build image, Publish as Custom Transform, and Deploy to Pipeline.
