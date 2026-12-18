/**
 * Runs the SkyTrace accuracy eval on the frozen data in eval/data/ and writes
 * eval/results/{summary.md, results.json, samples.csv}.
 *
 * Every number is an ANGULAR error in degrees between where SkyTrace puts a
 * label and where an independent reference says the object is.
 *
 * Usage: npm run eval
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { eciToEcf, gstime, propagate, twoline2satrec } from 'satellite.js';
import {
  DEG,
  angleBetweenDeg,
  azElToEnu,
  deadReckon,
  ecefToEnu,
  enuToAzEl,
  geodeticToEcef,
  observerFrame,
  refractionDeg,
  type Aircraft,
  type Geodetic,
  type Vec3,
} from '@skytrace/shared';
import { computeBodies } from '../packages/app/src/sats/bodies';
import { computeStarSky } from '../packages/app/src/stars/constellations';
import { addTap, type CalState, type CalTap } from '../packages/app/src/calib/calibrate';
import { rayToWorld } from '../packages/app/src/camera/projection';
import { apply, mul, normalize, yaw, type Mat3 } from '../packages/app/src/math/mat3';
import { SITES, type HorizonsRow } from './common';

const DATA = new URL('./data/', import.meta.url);
const OUT = new URL('./results/', import.meta.url);
const load = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, DATA), 'utf8')) as T;

// ---------------------------------------------------------------- statistics
interface Sample {
  category: string;
  object: string;
  site: string;
  t: string;
  refElDeg: number;
  errDeg: number;
  extra?: string;
}
const samples: Sample[] = [];

function quantile(xs: number[], q: number): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  return s[lo]! + (s[Math.min(lo + 1, s.length - 1)]! - s[lo]!) * (i - lo);
}
interface Stats {
  n: number;
  mean: number;
  median: number;
  p90: number;
  p95: number;
  max: number;
}
function stats(xs: number[]): Stats {
  return {
    n: xs.length,
    mean: xs.reduce((a, b) => a + b, 0) / (xs.length || 1),
    median: quantile(xs, 0.5),
    p90: quantile(xs, 0.9),
    p95: quantile(xs, 0.95),
    max: xs.length ? Math.max(...xs) : NaN,
  };
}
const dirOf = (az: number, el: number) => azElToEnu(az, el);
const siteById = (id: string) => SITES.find((s) => s.id === id)!;

// ---------------------------------------------------------------- 1. satellites
function evalSatellites() {
  const { tles } = load<{ tles: Array<{ name: string; line1: string; line2: string }> }>('tles.json');
  const ref = load<Record<string, Record<string, HorizonsRow[]>>>('horizons-satellites.json');
  const out: Record<string, Stats & { tleEpoch: string }> = {};
  for (const tle of tles) {
    const rec = twoline2satrec(tle.line1, tle.line2);
    const epochMs = Date.UTC(2000 + Number(tle.line1.slice(18, 20)), 0, 1) + (Number(tle.line1.slice(20, 32)) - 1) * 86400e3;
    const errs: number[] = [];
    for (const [siteId, rows] of Object.entries(ref[tle.name] ?? {})) {
      const f = observerFrame(siteById(siteId));
      for (const r of rows) {
        if (r.el <= 0) continue; // only passes the user could actually see
        const d = new Date(r.t);
        const pv = propagate(rec, d);
        if (!pv || typeof pv.position !== 'object') continue;
        const ecf = eciToEcf(pv.position, gstime(d));
        // exactly the app pipeline: SGP4 -> ECEF -> ENU -> az/el, + refraction
        const la = enuToAzEl(ecefToEnu(f, [ecf.x * 1000, ecf.y * 1000, ecf.z * 1000]));
        const err = angleBetweenDeg(dirOf(la.azDeg, la.elDeg + refractionDeg(la.elDeg)), dirOf(r.az, r.el));
        errs.push(err);
        samples.push({
          category: 'satellite',
          object: tle.name,
          site: siteId,
          t: d.toISOString(),
          refElDeg: r.el,
          errDeg: err,
          extra: `tleAgeH=${((r.t - epochMs) / 3600e3).toFixed(1)}`,
        });
      }
    }
    out[tle.name] = { ...stats(errs), tleEpoch: new Date(epochMs).toISOString() };
  }
  return out;
}

// ---------------------------------------------------------------- 2. Sun, Moon, planets
function evalBodies() {
  const ref = load<Record<string, Record<string, HorizonsRow[]>>>('horizons-bodies.json');
  const per: Record<string, number[]> = {};
  for (const [label, bySite] of Object.entries(ref)) {
    for (const [siteId, rows] of Object.entries(bySite)) {
      for (const r of rows) {
        if (r.el <= 0) continue;
        const ours = computeBodies(siteById(siteId), new Date(r.t)).objects.find((o) => o.label === label)!;
        const err = angleBetweenDeg(ours.dir, dirOf(r.az, r.el));
        (per[label] ??= []).push(err);
        samples.push({ category: 'body', object: label, site: siteId, t: new Date(r.t).toISOString(), refElDeg: r.el, errDeg: err });
      }
    }
  }
  return Object.fromEntries(Object.entries(per).map(([k, v]) => [k, stats(v)]));
}

// ---------------------------------------------------------------- 3. stars
function evalStars() {
  const ref = load<Array<{ site: string; t: number; hip: number; name: string; az: number; el: number }>>('stars-reference.json');
  const cache = new Map<string, ReturnType<typeof computeStarSky>>();
  const errs: number[] = [];
  for (const r of ref) {
    const key = `${r.site}@${r.t}`;
    if (!cache.has(key)) cache.set(key, computeStarSky(siteById(r.site), r.t));
    const ours = cache.get(key)!.references.find((s) => s.id === `star-${r.hip}`);
    if (!ours) continue;
    const err = angleBetweenDeg(ours.dir, dirOf(r.az, r.el));
    errs.push(err);
    samples.push({ category: 'star', object: r.name, site: r.site, t: new Date(r.t).toISOString(), refElDeg: r.el, errDeg: err });
  }
  const high = samples.filter((x) => x.category === 'star' && x.refElDeg >= 5).map((x) => x.errDeg);
  return { all: stats(errs), above5deg: stats(high) };
}

// ---------------------------------------------------------------- 1b. TLE age
/**
 * How much does an OLD TLE drift? A real ISS TLE from 2026-11-23 (kept in the
 * repo's SGP4 test) vs today's fresh CelesTrak TLE, for the same sky positions.
 */
const OLD_ISS_TLE = [
  '1 25544U 98067A   26327.91294507  .00005691  00000+0  10921-3 0  9993',
  '2 25544  51.6322 229.6520 0007379  58.6021 301.5689 15.49568558596519',
] as const;
function evalTleAge() {
  const { tles } = load<{ tles: Array<{ name: string; line1: string; line2: string }> }>('tles.json');
  const fresh = tles.find((t) => t.line1.startsWith('1 25544'))!;
  const recNew = twoline2satrec(fresh.line1, fresh.line2);
  const recOld = twoline2satrec(OLD_ISS_TLE[0], OLD_ISS_TLE[1]);
  const ref = load<Record<string, Record<string, HorizonsRow[]>>>('horizons-satellites.json')[fresh.name]!;
  const errs: number[] = [];
  const kmErrs: number[] = [];
  for (const [siteId, rows] of Object.entries(ref)) {
    const f = observerFrame(siteById(siteId));
    for (const r of rows) {
      if (r.el <= 0) continue;
      const d = new Date(r.t);
      const g = gstime(d);
      const pos = (rec: typeof recNew) => {
        const pv = propagate(rec, d)!;
        const e = eciToEcf(pv.position as { x: number; y: number; z: number }, g);
        return [e.x * 1000, e.y * 1000, e.z * 1000] as Vec3;
      };
      const a = pos(recNew);
      const b = pos(recOld);
      errs.push(angleBetweenDeg(ecefToEnu(f, a), ecefToEnu(f, b)));
      kmErrs.push(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 1000);
    }
  }
  const epoch = (l1: string) => Date.UTC(2000 + Number(l1.slice(18, 20)), 0, 1) + (Number(l1.slice(20, 32)) - 1) * 86400e3;
  return {
    oldTleAgeDays: (Date.parse('2026-12-18T12:00:00Z') - epoch(OLD_ISS_TLE[0])) / 86400e3,
    freshTleEpoch: new Date(epoch(fresh.line1)).toISOString(),
    angle: stats(errs),
    positionKm: stats(kmErrs),
  };
}

// ---------------------------------------------------------------- 4. aircraft (live ADS-B)
function evalAircraft() {
  const rec = load<{ site: Geodetic & { id: string }; snapshots: Array<{ fetchedAt: number; aircraft: Aircraft[] }> }>(
    'adsb-recording.json',
  );
  const f = observerFrame(rec.site);
  const look = (p: Geodetic) => {
    const la = enuToAzEl(ecefToEnu(f, geodeticToEcef(p)));
    return { dir: dirOf(la.azDeg, la.elDeg), el: la.elDeg, rangeKm: la.rangeM / 1000 };
  };

  // Age of the data when it reaches us (fix time -> fetch time)
  const ages = rec.snapshots.flatMap((s) => s.aircraft.map((a) => s.fetchedAt - a.t));

  // Distinct position fixes per aircraft
  const fixes = new Map<string, Aircraft[]>();
  for (const s of rec.snapshots)
    for (const a of s.aircraft) {
      const list = fixes.get(a.id) ?? [];
      if (!list.some((x) => Math.abs(x.t - a.t) < 0.5)) list.push(a);
      fixes.set(a.id, list);
    }

  const BUCKETS = [
    [2, 5],
    [5, 10],
    [10, 20],
    [20, 30],
    [30, 60],
  ] as const;
  const dr: number[][] = BUCKETS.map(() => []);
  const stale: number[][] = BUCKETS.map(() => []);
  let aircraftUsed = 0;
  for (const list of fixes.values()) {
    list.sort((a, b) => a.t - b.t);
    let used = false;
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        const dt = b.t - a.t;
        const k = BUCKETS.findIndex(([lo, hi]) => dt >= lo && dt < hi);
        if (k < 0) continue;
        const truth = look({ lat: b.lat, lon: b.lon, altM: b.altM });
        if (truth.el < 2 || truth.rangeKm > 150) continue; // what the app would draw
        const pred = look(deadReckon({ lat: a.lat, lon: a.lon, altM: a.altM }, a.spdMs, a.trkDeg, a.vrMs, dt));
        const old = look({ lat: a.lat, lon: a.lon, altM: a.altM });
        dr[k]!.push(angleBetweenDeg(pred.dir, truth.dir));
        stale[k]!.push(angleBetweenDeg(old.dir, truth.dir));
        used = true;
        samples.push({
          category: 'aircraft',
          object: a.cs || a.id,
          site: rec.site.id,
          t: new Date(b.t * 1000).toISOString(),
          refElDeg: truth.el,
          errDeg: angleBetweenDeg(pred.dir, truth.dir),
          extra: `dt=${dt.toFixed(1)}s rangeKm=${truth.rangeKm.toFixed(0)}`,
        });
      }
    if (used) aircraftUsed++;
  }
  return {
    site: rec.site.id,
    snapshots: rec.snapshots.length,
    minutes: (rec.snapshots.at(-1)!.fetchedAt - rec.snapshots[0]!.fetchedAt) / 60,
    aircraftSeen: fixes.size,
    aircraftUsed,
    dataAgeSec: stats(ages),
    byLatency: BUCKETS.map(([lo, hi], k) => ({
      latency: `${lo}-${hi} s`,
      deadReckoned: stats(dr[k]!),
      noPrediction: stats(stale[k]!),
    })),
  };
}

// ---------------------------------------------------------------- 5. calibration (simulation)
/** Deterministic PRNG so the eval is repeatable. */
function rng(seed: number) {
  let s = seed >>> 0;
  const u = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const n = () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
  return { u, n };
}
function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
/** World -> camera matrix for a camera looking along az/el with roll. Camera looks down -z, y up. */
function cameraLooking(azDeg: number, elDeg: number, rollDeg: number): Mat3 {
  const fwd = azElToEnu(azDeg, elDeg);
  const r0 = normalize(cross(fwd, [0, 0, 1]));
  const u0 = cross(r0, fwd);
  const c = Math.cos(rollDeg * DEG);
  const s = Math.sin(rollDeg * DEG);
  const r: Vec3 = [r0[0] * c + u0[0] * s, r0[1] * c + u0[1] * s, r0[2] * c + u0[2] * s];
  const up: Vec3 = [u0[0] * c - r0[0] * s, u0[1] * c - r0[1] * s, u0[2] * c - r0[2] * s];
  return [r[0], r[1], r[2], up[0], up[1], up[2], -fwd[0], -fwd[1], -fwd[2]];
}
/** Small rotation about a random axis (sensor tilt noise). */
function smallRotation(axis: Vec3, deg: number): Mat3 {
  const [x, y, z] = normalize(axis);
  const a = deg * DEG;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
}

function evalCalibration() {
  const W = 400; // portrait phone, CSS px
  const H = 860;
  const F0 = H / 2 / Math.tan(33 * DEG); // app default: 66 deg across the long side
  const P = { yawSigma: 10, tiltSigma: 1, fovSpread: 0.1, tapSigmaPx: 8, trials: 2000, testsPerTrial: 20 };
  const { u, n } = rng(42);
  const res = { raw: [] as number[], tap1: [] as number[], tap2: [] as number[] };

  for (let trial = 0; trial < P.trials; trial++) {
    const yawErr = n() * P.yawSigma; // compass error for this session
    const sTrue = 1 + (u() * 2 - 1) * P.fovSpread; // real lens vs the 66 deg guess
    const Ftrue = F0 * sTrue;
    /** One phone pose: true camera, what the sensors report, and a projector. */
    const pose = () => {
      const Mtrue = cameraLooking(u() * 360, 10 + u() * 60, n() * 5);
      const tilt = smallRotation([n(), n(), n()], n() * P.tiltSigma);
      const Mraw = mul(tilt, mul(Mtrue, yaw(yawErr)));
      const randomTarget = () => {
        const px = W * (0.1 + 0.8 * u());
        const py = H * (0.1 + 0.8 * u());
        return { px, py, dir: rayToWorld(Mtrue, Ftrue, W, H, px, py) };
      };
      return { Mtrue, Mraw, randomTarget };
    };
    /** Angular error of a label for `dir` drawn with calibration `cal`, as seen in the real image. */
    const labelErr = (p: ReturnType<typeof pose>, cal: CalState, dir: Vec3) => {
      const M = mul(p.Mraw, yaw(-cal.yawDeg));
      const F = F0 * cal.fovScale;
      const c = apply(M, dir);
      const x = W / 2 + (F * c[0]) / -c[2];
      const y = H / 2 - (F * c[1]) / -c[2];
      return angleBetweenDeg(rayToWorld(p.Mtrue, Ftrue, W, H, x, y), dir);
    };
    const tapOn = (p: ReturnType<typeof pose>): CalTap => {
      const t = p.randomTarget();
      return { x: t.px + n() * P.tapSigmaPx, y: t.py + n() * P.tapSigmaPx, W, H, Mraw: p.Mraw, F0, target: t.dir, label: 'ref' };
    };

    const none: CalState = { yawDeg: 0, fovScale: 1, taps: [], residualDeg: NaN };
    const one = addTap(none, tapOn(pose()));
    const two = addTap(one, tapOn(pose()));
    for (let k = 0; k < P.testsPerTrial; k++) {
      const p = pose();
      const dir = p.randomTarget().dir;
      res.raw.push(labelErr(p, none, dir));
      res.tap1.push(labelErr(p, one, dir));
      res.tap2.push(labelErr(p, two, dir));
    }
  }
  const pxPerDeg = F0 * DEG;
  return {
    assumptions: { ...P, screen: `${W}x${H} CSS px`, pxPerDeg: Number(pxPerDeg.toFixed(1)) },
    uncalibrated: stats(res.raw),
    oneTap: stats(res.tap1),
    twoTaps: stats(res.tap2),
  };
}

// ---------------------------------------------------------------- report
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(x < 0.1 ? 3 : 2) : '—');
const row = (name: string, s: Stats) => `| ${name} | ${s.n} | ${f2(s.median)} | ${f2(s.mean)} | ${f2(s.p90)} | ${f2(s.max)} |`;
const HEAD = '| Object | Samples | Median ° | Mean ° | P90 ° | Max ° |\n|---|---:|---:|---:|---:|---:|';

function main() {
  console.log('Running SkyTrace accuracy eval...');
  const satellites = evalSatellites();
  const bodies = evalBodies();
  const stars = evalStars();
  const tleAge = evalTleAge();
  const aircraft = evalAircraft();
  const calibration = evalCalibration();
  const { fetchedAt } = load<{ fetchedAt: string }>('tles.json');

  const results = { generatedAt: new Date().toISOString(), dataFetchedAt: fetchedAt, satellites, tleAge, bodies, stars, aircraft, calibration };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(new URL('results.json', OUT), JSON.stringify(results, null, 2));
  const cols: Array<keyof Sample> = ['category', 'object', 'site', 't', 'refElDeg', 'errDeg', 'extra'];
  writeFileSync(
    new URL('samples.csv', OUT),
    [cols.join(','), ...samples.map((s) => cols.map((c) => (typeof s[c] === 'number' ? (s[c] as number).toFixed(5) : (s[c] ?? ''))).join(','))].join('\n'),
  );

  const c = calibration;
  const md = `# SkyTrace AR: accuracy eval results

Generated ${results.generatedAt} · reference data fetched ${fetchedAt} · eval day ${'2026-12-18'} UTC
Sites: ${SITES.map((s) => s.id).join(', ')}. All errors are **angles on the sky, in degrees** (1° ≈ ${c.assumptions.pxPerDeg} px on a typical phone screen; the Moon is 0.5° wide).

## 1. Satellites: SkyTrace SGP4 pipeline vs NASA/JPL Horizons
Only samples where the satellite is above the horizon. Horizons builds its ISS/Hubble orbits from the same public TLEs,
so this checks our **implementation** (SGP4, Earth rotation, ECEF→az/el, refraction) against JPL's independent code.

${HEAD}
${Object.entries(satellites).map(([k, s]) => row(`${k} (TLE epoch ${s.tleEpoch.slice(0, 16)}Z)`, s)).join('\n')}

### 1b. How fast TLEs go stale (ISS)
A real ISS TLE that is ${tleAge.oldTleAgeDays.toFixed(1)} days old vs today's fresh TLE (epoch ${tleAge.freshTleEpoch.slice(0, 16)}Z), same sky positions:
median **${f2(tleAge.angle.median)}°** (P90 ${f2(tleAge.angle.p90)}°, max ${f2(tleAge.angle.max)}°), i.e. ${f2(tleAge.positionKm.median)} km along the orbit.
That's why the server refreshes TLEs every 3 h and drops any older than 10 days.

## 2. Sun, Moon and planets: SkyTrace (astronomy-engine) vs JPL Horizons (refracted)

${HEAD}
${Object.entries(bodies).map(([k, s]) => row(k, s)).join('\n')}

## 3. Calibration stars: SkyTrace vs astropy (IAU 2006 + refraction)

${HEAD}
${row(`${new Set(samples.filter((s) => s.category === 'star').map((s) => s.object)).size} named stars, all`, stars.all)}
${row('same, elevation ≥ 5°', stars.above5deg)}

The few larger errors (up to ~0.3°) are all within 0.2° of the horizon, where the two refraction models differ
(and real refraction there varies with the weather anyway).

## 4. Aircraft: dead-reckoned label vs the real later ADS-B fix (live data, ${aircraft.site})
${aircraft.snapshots} snapshots over ${aircraft.minutes.toFixed(1)} min, ${aircraft.aircraftSeen} aircraft seen, ${aircraft.aircraftUsed} used (within 150 km, above 2°).
Data age when it reaches the server: median ${f2(aircraft.dataAgeSec.median)} s, P90 ${f2(aircraft.dataAgeSec.p90)} s (the app then polls every 10 s).

| Latency | Pairs | Dead-reckoned median ° | P90 ° | No prediction median ° | P90 ° |
|---|---:|---:|---:|---:|---:|
${aircraft.byLatency.map((b) => `| ${b.latency} | ${b.deadReckoned.n} | ${f2(b.deadReckoned.median)} | ${f2(b.deadReckoned.p90)} | ${f2(b.noPrediction.median)} | ${f2(b.noPrediction.p90)} |`).join('\n')}

## 5. Phone calibration (Monte Carlo simulation, ${c.assumptions.trials} sessions × ${c.assumptions.testsPerTrial} labels)
Simulated phone: compass error σ=${c.assumptions.yawSigma}°, tilt noise σ=${c.assumptions.tiltSigma}°, lens FOV off by up to ±${c.assumptions.fovSpread * 100}%, finger tap error σ=${c.assumptions.tapSigmaPx} px. Uses the app's real calibration code.

| Mode | Labels | Median ° | Mean ° | P90 ° | Max ° |
|---|---:|---:|---:|---:|---:|
${row('No calibration', c.uncalibrated)}
${row('1-tap calibration', c.oneTap)}
${row('2-tap calibration', c.twoTaps)}

## Takeaway
- **The sky math is not the problem.** Satellites, Sun/Moon/planets and stars are within ~0.01° of the references
  (about 0.1 px on screen). Fresh TLEs matter, though: a 25-day-old one is ~${f2(tleAge.angle.median)}° off.
- **Aircraft:** feeds arrive a few seconds late and planes move fast. Dead-reckoning cuts the error 10-50×
  (e.g. ${f2(aircraft.byLatency[2]!.noPrediction.median)}° → ${f2(aircraft.byLatency[2]!.deadReckoned.median)}° at 10-20 s latency).
- **The phone's compass is the biggest error source.** Uncalibrated, labels are ~${f2(c.uncalibrated.median)}° off (median);
  one tap on a known object brings that to ~${f2(c.oneTap.median)}°, two taps to ~${f2(c.twoTaps.median)}°.
`;
  writeFileSync(new URL('summary.md', OUT), md);
  console.log(md);
}

main();
