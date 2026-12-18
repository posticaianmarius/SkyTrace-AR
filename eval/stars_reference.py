"""Reference alt/az for the app's calibration stars, computed with astropy
(full IAU precession/nutation, aberration, refraction), independent of the
astronomy-engine code the app uses.

    pip install astropy
    python eval/stars_reference.py

Writes eval/data/stars-reference.json. Keep SITES / STAR_HOURS / EVAL_DAY in
sync with eval/common.ts.
"""
import json
from pathlib import Path

import astropy.units as u
from astropy.coordinates import AltAz, EarthLocation, SkyCoord
from astropy.time import Time

ROOT = Path(__file__).resolve().parent
EVAL_DAY = "2026-12-18"
STAR_HOURS = [0, 3, 6, 9, 12, 15, 18, 21]
SITES = [
    ("chisinau", 47.0105, 28.8638, 85),
    ("bucharest", 44.4268, 26.1025, 80),
    ("london", 51.5074, -0.1278, 20),
    ("new-york", 40.7128, -74.006, 10),
    ("tokyo", 35.6762, 139.6503, 40),
    ("sydney", -33.8688, 151.2093, 20),
]

catalog = json.loads((ROOT.parent / "packages/app/src/stars/catalog.json").read_text())
refs = catalog["references"]
ra = [catalog["positions"][r["position"]][0] for r in refs]
dec = [catalog["positions"][r["position"]][1] for r in refs]
stars = SkyCoord(ra=ra * u.deg, dec=dec * u.deg, frame="icrs")

out = []
for site_id, lat, lon, alt in SITES:
    loc = EarthLocation(lat=lat * u.deg, lon=lon * u.deg, height=alt * u.m)
    for h in STAR_HOURS:
        t = Time(f"{EVAL_DAY}T{h:02d}:00:00", scale="utc")
        # Standard atmosphere, like astronomy-engine's 'normal' refraction
        frame = AltAz(obstime=t, location=loc, pressure=1013.25 * u.hPa, temperature=10 * u.deg_C,
                      relative_humidity=0.0, obswl=0.55 * u.micron)
        aa = stars.transform_to(frame)
        for r, az, el in zip(refs, aa.az.deg, aa.alt.deg):
            if el > 0:
                out.append({"site": site_id, "t": int(t.unix * 1000), "hip": r["hip"], "name": r["name"],
                            "az": float(az), "el": float(el)})

(ROOT / "data").mkdir(exist_ok=True)
(ROOT / "data/stars-reference.json").write_text(json.dumps(out, indent=1))
print(f"saved eval/data/stars-reference.json ({len(out)} star positions)")
