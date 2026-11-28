"""One-time setup script to pre-fetch & cache real OSRM road polylines for Bengaluru and Mumbai."""
import json
from pathlib import Path
import httpx

DATA_DIR = Path(__file__).parent / "data"
OSRM_URL = "https://router.project-osrm.org/route/v1/driving"

CITIES = {
    "bengaluru": {
        "center": [12.9580, 77.6580],
        "routes": [
            {
                "id": "blr-main-loop",
                "name": "Indiranagar - Koramangala - Whitefield",
                "waypoints": [
                    [12.9784, 77.6408],  # Indiranagar
                    [12.9352, 77.6245],  # Koramangala
                    [12.9121, 77.6446],  # HSR Layout
                    [12.9279, 77.6762],  # Bellandur
                    [12.9698, 77.7500],  # Whitefield
                    [12.9591, 77.6974],  # Marathahalli
                    [12.9784, 77.6408],  # Loop back Indiranagar
                ],
            },
            {
                "id": "blr-cbd-loop",
                "name": "MG Road - Domlur - Silk Board",
                "waypoints": [
                    [12.9756, 77.6066],  # MG Road
                    [12.9718, 77.6412],  # Indiranagar 100ft
                    [12.9610, 77.6387],  # Domlur
                    [12.9345, 77.6265],  # Koramangala 80ft
                    [12.9177, 77.6238],  # Silk Board
                    [12.9756, 77.6066],  # MG Road
                ],
            },
            {
                "id": "blr-east-loop",
                "name": "Whitefield ITPL - HAL - KR Puram",
                "waypoints": [
                    [12.9855, 77.7366],  # Whitefield ITPL
                    [12.9660, 77.7176],  # Brookefield
                    [12.9591, 77.6974],  # Marathahalli
                    [12.9596, 77.6648],  # HAL Old Airport
                    [12.9784, 77.6408],  # Indiranagar
                    [13.0012, 77.6960],  # KR Puram
                    [12.9855, 77.7366],  # ITPL
                ],
            },
        ],
        "chargers": [
            {"charger_id": "CHG-BLR-01", "name": "Whitefield ITPL Hub", "lat": 12.9855, "lon": 77.7366, "rated_kw": 60.0, "bays_total": 4},
            {"charger_id": "CHG-BLR-02", "name": "Koramangala Hub", "lat": 12.9352, "lon": 77.6245, "rated_kw": 60.0, "bays_total": 4},
            {"charger_id": "CHG-BLR-03", "name": "Indiranagar Depot Hub", "lat": 12.9784, "lon": 77.6408, "rated_kw": 60.0, "bays_total": 4},
            {"charger_id": "CHG-BLR-04", "name": "HSR Sector 2 Hub", "lat": 12.9121, "lon": 77.6446, "rated_kw": 50.0, "bays_total": 3},
        ],
    },
    "mumbai": {
        "center": [19.0550, 72.8520],
        "routes": [
            {
                "id": "mum-south-bkc",
                "name": "BKC - Worli - Lower Parel",
                "waypoints": [
                    [19.0653, 72.8680],  # BKC
                    [19.0596, 72.8295],  # Bandra West
                    [19.0176, 72.8162],  # Worli
                    [18.9977, 72.8376],  # Lower Parel
                    [19.0178, 72.8478],  # Dadar TT
                    [19.0653, 72.8680],  # BKC
                ],
            },
            {
                "id": "mum-north-andheri",
                "name": "BKC - Andheri - Powai",
                "waypoints": [
                    [19.0653, 72.8680],  # BKC
                    [19.0843, 72.8515],  # Santacruz E
                    [19.1197, 72.8464],  # Andheri W
                    [19.1136, 72.8697],  # Andheri E MIDC
                    [19.1176, 72.9060],  # Powai
                    [19.0653, 72.8680],  # BKC
                ],
            },
            {
                "id": "mum-west-corridor",
                "name": "Lower Parel - Mahim - BKC",
                "waypoints": [
                    [18.9977, 72.8376],  # Lower Parel
                    [19.0144, 72.8277],  # Prabhadevi
                    [19.0410, 72.8421],  # Mahim
                    [19.0510, 72.8246],  # Bandra Reclamation
                    [19.0653, 72.8680],  # BKC
                    [19.0434, 72.8634],  # Sion
                    [18.9977, 72.8376],  # Lower Parel
                ],
            },
        ],
        "chargers": [
            {"charger_id": "CHG-MUM-01", "name": "BKC G-Block Hub", "lat": 19.0653, "lon": 72.8680, "rated_kw": 60.0, "bays_total": 4},
            {"charger_id": "CHG-MUM-02", "name": "Lower Parel Kamala Hub", "lat": 18.9977, "lon": 72.8376, "rated_kw": 60.0, "bays_total": 4},
            {"charger_id": "CHG-MUM-03", "name": "Andheri East MIDC Hub", "lat": 19.1136, "lon": 72.8697, "rated_kw": 60.0, "bays_total": 4},
            {"charger_id": "CHG-MUM-04", "name": "Bandra Reclamation Hub", "lat": 19.0510, "lon": 72.8246, "rated_kw": 50.0, "bays_total": 3},
        ],
    },
}


def fetch_osrm_polyline(client: httpx.Client, waypoints: list[list[float]]) -> list[list[float]]:
    coords = ";".join(f"{lon},{lat}" for lat, lon in waypoints)
    resp = client.get(f"{OSRM_URL}/{coords}", params={"overview": "full", "geometries": "geojson"}, timeout=20)
    resp.raise_for_status()
    data = resp.json()
    geom = data["routes"][0]["geometry"]["coordinates"]
    return [[round(lat, 6), round(lon, 6)] for lon, lat in geom]


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with httpx.Client() as client:
        for city, spec in CITIES.items():
            routes_out = []
            for r in spec["routes"]:
                pts = fetch_osrm_polyline(client, r["waypoints"])
                routes_out.append({"id": r["id"], "name": r["name"], "points": pts})
                print(f"{city}/{r['id']}: {len(pts)} OSRM points")
            out = {"city": city, "center": spec["center"], "routes": routes_out, "chargers": spec["chargers"]}
            path = DATA_DIR / f"corridors_{city}.json"
            path.write_text(json.dumps(out, indent=2))
            print(f"Saved {path}")


if __name__ == "__main__":
    main()
