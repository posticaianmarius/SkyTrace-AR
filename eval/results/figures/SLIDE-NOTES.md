# Results slides: what to put on each one

All numbers come from `npm run eval` (see `../summary.md`). The images are 1920×1080 on a dark navy background and go straight onto the night-sky deck.

## Slide 1: Accuracy at a glance (`04-key-numbers.png`)
- Sky math (satellites, Sun, Moon, planets, 91 stars): **≤ 0.005°**, under a tenth of a screen pixel
- Aircraft: **1.12° → 0.04°** with dead-reckoning
- Phone compass: **4.4° → 1.0°** with 2-tap calibration
- Old orbit data: a 25-day-old ISS TLE is **7.5°** off
- *Say:* "We built an eval set with 6 cities × 1 full day, checked against NASA/JPL Horizons, astropy and live air traffic."

## Slide 2: Where the error comes from (`01-error-budget.png`)
- Log scale: every blue bar (our math) is left of the 1-pixel line
- The big bars are the phone's compass and stale data, and both have a fix in the app
- *Say:* "The astronomy isn't the problem. The phone's sensors are, so that's where we put the work."

## Slide 3: Calibration (`02-calibration.png`)
- No calibration: median 4.4°, bad case (90th percentile) 12.7°
- 1 tap: 1.3° · 2 taps: **1.0°**, 4.4× smaller
- *Be honest:* this is a simulation (2,000 sessions) that runs the app's real calibration code

## Slide 4: Planes (`03-aircraft-prediction.png`)
- ADS-B positions arrive seconds late, and a plane moves ~250 m/s
- Without prediction the error grows to 3.4° after 30–60 s; with dead-reckoning it stays under 0.07°
- 80 real aircraft, 18,609 checks against where the plane actually was

## Method (small print or speaker notes)
- 6 sites: Chișinău, Bucharest, London, New York, Tokyo, Sydney · 2026-12-18 UTC · only objects above the horizon
- Satellites: Horizons builds ISS/Hubble orbits from public TLEs too, so this checks our **code**, not the TLE itself
- Stars near the horizon (< 0.2° elevation) differ up to 0.3° because the two refraction models disagree; above 5° the worst is 0.012°
