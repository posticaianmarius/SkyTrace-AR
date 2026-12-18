# SkyTrace AR: accuracy eval results

Generated 2026-12-18T16:27:56.302Z · reference data fetched 2026-12-18T16:20:18.430Z · eval day 2026-12-18 UTC
Sites: chisinau, bucharest, london, new-york, tokyo, sydney. All errors are **angles on the sky, in degrees** (1° ≈ 11.6 px on a typical phone screen; the Moon is 0.5° wide).

## 1. Satellites: SkyTrace SGP4 pipeline vs NASA/JPL Horizons
Only samples where the satellite is above the horizon. Horizons builds its ISS/Hubble orbits from the same public TLEs,
so this checks our **implementation** (SGP4, Earth rotation, ECEF→az/el, refraction) against JPL's independent code.

| Object | Samples | Median ° | Mean ° | P90 ° | Max ° |
|---|---:|---:|---:|---:|---:|
| ISS (ZARYA) (TLE epoch 2026-12-18T05:21Z) | 198 | 0.001 | 0.001 | 0.001 | 0.004 |
| HST (TLE epoch 2026-12-18T01:51Z) | 92 | 0.000 | 0.000 | 0.001 | 0.002 |

### 1b. How fast TLEs go stale (ISS)
A real ISS TLE that is 24.6 days old vs today's fresh TLE (epoch 2026-12-18T05:21Z), same sky positions:
median **7.53°** (P90 18.51°, max 35.78°), i.e. 298.41 km along the orbit.
That's why the server refreshes TLEs every 3 h and drops any older than 10 days.

## 2. Sun, Moon and planets: SkyTrace (astronomy-engine) vs JPL Horizons (refracted)

| Object | Samples | Median ° | Mean ° | P90 ° | Max ° |
|---|---:|---:|---:|---:|---:|
| Sun | 231 | 0.000 | 0.000 | 0.001 | 0.001 |
| Moon | 308 | 0.001 | 0.001 | 0.001 | 0.001 |
| Venus | 263 | 0.001 | 0.001 | 0.001 | 0.001 |
| Mars | 316 | 0.000 | 0.000 | 0.000 | 0.000 |
| Jupiter | 322 | 0.001 | 0.001 | 0.001 | 0.001 |
| Saturn | 293 | 0.003 | 0.003 | 0.003 | 0.003 |

## 3. Calibration stars: SkyTrace vs astropy (IAU 2006 + refraction)

| Object | Samples | Median ° | Mean ° | P90 ° | Max ° |
|---|---:|---:|---:|---:|---:|
| 91 named stars, all | 2127 | 0.005 | 0.013 | 0.008 | 0.33 |
| same, elevation ≥ 5° | 1948 | 0.005 | 0.005 | 0.007 | 0.012 |

The few larger errors (up to ~0.3°) are all within 0.2° of the horizon, where the two refraction models differ
(and real refraction there varies with the weather anyway).

## 4. Aircraft: dead-reckoned label vs the real later ADS-B fix (live data, frankfurt)
47 snapshots over 5.6 min, 103 aircraft seen, 80 used (within 150 km, above 2°).
Data age when it reaches the server: median 1.20 s, P90 4.55 s (the app then polls every 10 s).

| Latency | Pairs | Dead-reckoned median ° | P90 ° | No prediction median ° | P90 ° |
|---|---:|---:|---:|---:|---:|
| 2-5 s | 896 | 0.033 | 0.19 | 0.29 | 0.83 |
| 5-10 s | 1849 | 0.037 | 0.25 | 0.57 | 1.69 |
| 10-20 s | 3790 | 0.041 | 0.30 | 1.12 | 3.38 |
| 20-30 s | 3212 | 0.046 | 0.34 | 1.92 | 5.42 |
| 30-60 s | 8862 | 0.067 | 0.56 | 3.37 | 9.63 |

## 5. Phone calibration (Monte Carlo simulation, 2000 sessions × 20 labels)
Simulated phone: compass error σ=10°, tilt noise σ=1°, lens FOV off by up to ±10%, finger tap error σ=8 px. Uses the app's real calibration code.

| Mode | Labels | Median ° | Mean ° | P90 ° | Max ° |
|---|---:|---:|---:|---:|---:|
| No calibration | 40000 | 4.42 | 5.84 | 12.65 | 37.67 |
| 1-tap calibration | 40000 | 1.33 | 1.74 | 3.07 | 37.51 |
| 2-tap calibration | 40000 | 1.01 | 1.23 | 2.31 | 15.25 |

## Takeaway
- **The sky math is not the problem.** Satellites, Sun/Moon/planets and stars are within ~0.01° of the references
  (about 0.1 px on screen). Fresh TLEs matter, though: a 25-day-old one is ~7.53° off.
- **Aircraft:** feeds arrive a few seconds late and planes move fast. Dead-reckoning cuts the error 10-50×
  (e.g. 1.12° → 0.041° at 10-20 s latency).
- **The phone's compass is the biggest error source.** Uncalibrated, labels are ~4.42° off (median);
  one tap on a known object brings that to ~1.33°, two taps to ~1.01°.
