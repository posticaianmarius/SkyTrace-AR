# SkyTrace accuracy eval

Measures how far (in degrees on the sky) SkyTrace places a label from where an
independent reference says the object really is.

| Part | SkyTrace code under test | Reference |
|---|---|---|
| Satellites (ISS, Hubble) | SGP4 → ECEF → az/el + refraction | NASA/JPL Horizons |
| TLE age | ISS TLE 25 days old | today's CelesTrak TLE |
| Sun, Moon, planets | `sats/bodies.ts` | NASA/JPL Horizons (refracted) |
| 91 calibration stars | `stars/constellations.ts` | astropy |
| Aircraft | dead-reckoning (`deadReckon`) | the real later ADS-B fix (adsb.lol) |
| Calibration | `calib/calibrate.ts` (1 and 2 taps) | Monte Carlo phone simulation |

Six observer sites (Chișinău, Bucharest, London, New York, Tokyo, Sydney) over one full day,
2026-12-18 UTC; the aircraft part uses 5.6 min of live traffic around Frankfurt.

```
npm run eval:fetch                 # (optional) rebuild eval/data from the live sources
python eval/stars_reference.py     # (optional) needs `pip install astropy`
npm run eval                       # score -> eval/results/summary.md, results.json, samples.csv
```

The data in `eval/data/` is frozen, so `npm run eval` gives the same numbers offline.
Results: [results/summary.md](results/summary.md).
