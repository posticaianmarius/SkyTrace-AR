/**
 * Builds the SkyTrace accuracy eval set: downloads independent reference data
 * and freezes it into eval/data/ so `npm run eval` is reproducible offline.
 *
 *   - Satellites: current CelesTrak TLEs (what the app uses) + NASA/JPL Horizons
 *     topocentric az/el for the ISS and Hubble (NASA trajectory data, NOT SGP4).
 *   - Sun, Moon, planets: JPL Horizons apparent (refracted) az/el.
 *   - Aircraft: a few minutes of live ADS-B (adsb.lol) recorded every 5 s, so
 *     dead-reckoned predictions can be checked against the real later fixes.
 *   - Stars: reference alt/az from astropy (run eval/stars_reference.py).
 *
 * Usage: npm run eval:fetch [-- --adsb-minutes 6]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fetchAdsbLol } from '../packages/api/src/sources/adsblol';
import type { Aircraft } from '@skytrace/shared';
import { SITES, EVAL_DAY, AIRCRAFT_SITE, type HorizonsRow } from './common';

const OUT = new URL('./data/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const save = (name: string, data: unknown) => {
  writeFileSync(new URL(name, OUT), JSON.stringify(data, null, 1));
  console.log(`  saved eval/data/${name}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const SATS = [
  { name: 'ISS (ZARYA)', norad: 25544, horizons: '-125544' },
  { name: 'HST', norad: 20580, horizons: '-48' },
];
const BODIES = [
  { label: 'Sun', horizons: '10' },
  { label: 'Moon', horizons: '301' },
  { label: 'Venus', horizons: '299' },
  { label: 'Mars', horizons: '499' },
  { label: 'Jupiter', horizons: '599' },
  { label: 'Saturn', horizons: '699' },
];

async function horizons(command: string, site: (typeof SITES)[number], step: string): Promise<HorizonsRow[]> {
  const p = new URLSearchParams({
    format: 'text',
    COMMAND: `'${command}'`,
    OBJ_DATA: "'NO'",
    EPHEM_TYPE: "'OBSERVER'",
    CENTER: "'coord@399'",
    COORD_TYPE: "'GEODETIC'",
    SITE_COORD: `'${site.lon},${site.lat},${site.altM / 1000}'`,
    START_TIME: `'${EVAL_DAY} 00:00'`,
    STOP_TIME: `'${EVAL_DAY} 23:59'`,
    STEP_SIZE: `'${step}'`,
    QUANTITIES: "'4'",
    APPARENT: "'REFRACTED'",
    EXTRA_PREC: "'YES'",
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`https://ssd.jpl.nasa.gov/api/horizons.api?${p}`, { signal: AbortSignal.timeout(60_000) });
    if (res.ok) {
      const text = await res.text();
      const body = text.split('$$SOE')[1]?.split('$$EOE')[0];
      if (!body) throw new Error(`Horizons ${command}: no ephemeris\n${text.slice(-800)}`);
      const rows: HorizonsRow[] = [];
      for (const line of body.split('\n')) {
        const m = /^\s*(\d{4}-\w{3}-\d{2} \d{2}:\d{2})\S*\s.*?(-?\d+\.\d+)\s+(-?\d+\.\d+)\s*$/.exec(line);
        if (m) rows.push({ t: Date.parse(`${m[1]} UTC`), az: Number(m[2]), el: Number(m[3]) });
      }
      return rows;
    }
    await sleep(2000 * (attempt + 1));
  }
  throw new Error(`Horizons ${command} failed`);
}

async function fetchTle(norad: number) {
  const res = await fetch(`https://celestrak.org/NORAD/elements/gp.php?CATNR=${norad}&FORMAT=tle`);
  if (!res.ok) throw new Error(`CelesTrak HTTP ${res.status}`);
  const [name, line1, line2] = (await res.text()).trim().split(/\r?\n/).map((l) => l.trim());
  return { name: name!, line1: line1!, line2: line2! };
}

async function main() {
  const adsbMinutes = Number(process.argv[process.argv.indexOf('--adsb-minutes') + 1]) || 6;

  console.log('Satellite TLEs (CelesTrak)...');
  const tles = [];
  for (const s of SATS) tles.push({ ...s, ...(await fetchTle(s.norad)) });
  save('tles.json', { fetchedAt: new Date().toISOString(), tles });

  console.log('JPL Horizons reference ephemerides...');
  const satRef: Record<string, Record<string, HorizonsRow[]>> = {};
  for (const s of SATS) {
    satRef[s.name] = {};
    for (const site of SITES) {
      satRef[s.name]![site.id] = await horizons(s.horizons, site, '2m');
      console.log(`  ${s.name} @ ${site.id}: ${satRef[s.name]![site.id]!.length} rows`);
    }
  }
  save('horizons-satellites.json', satRef);

  const bodyRef: Record<string, Record<string, HorizonsRow[]>> = {};
  for (const b of BODIES) {
    bodyRef[b.label] = {};
    for (const site of SITES) {
      bodyRef[b.label]![site.id] = await horizons(b.horizons, site, '15m');
    }
    console.log(`  ${b.label}: ${SITES.length} sites`);
  }
  save('horizons-bodies.json', bodyRef);

  console.log(`Recording live ADS-B around ${AIRCRAFT_SITE.id} for ${adsbMinutes} min...`);
  const snapshots: Array<{ fetchedAt: number; aircraft: Aircraft[] }> = [];
  const end = Date.now() + adsbMinutes * 60_000;
  while (Date.now() < end) {
    const t = Date.now();
    try {
      snapshots.push({ fetchedAt: t / 1000, aircraft: await fetchAdsbLol(AIRCRAFT_SITE.lat, AIRCRAFT_SITE.lon, 150) });
      process.stdout.write(`\r  ${snapshots.length} snapshots, ${snapshots.at(-1)!.aircraft.length} aircraft   `);
    } catch (err) {
      console.log(`\n  ADS-B error: ${String(err)}`);
    }
    await sleep(Math.max(0, 5000 - (Date.now() - t)));
  }
  console.log();
  save('adsb-recording.json', { site: AIRCRAFT_SITE, snapshots });
  console.log('Done. Now run: python eval/stars_reference.py, then npm run eval');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
