/** Fixed parameters of the eval set (shared by fetch.ts and run.ts). */

/** UTC day the reference ephemerides cover. */
export const EVAL_DAY = '2026-12-18';

/** Observer sites spread over latitudes/longitudes so geometry varies. */
export const SITES = [
  { id: 'chisinau', lat: 47.0105, lon: 28.8638, altM: 85 },
  { id: 'bucharest', lat: 44.4268, lon: 26.1025, altM: 80 },
  { id: 'london', lat: 51.5074, lon: -0.1278, altM: 20 },
  { id: 'new-york', lat: 40.7128, lon: -74.006, altM: 10 },
  { id: 'tokyo', lat: 35.6762, lon: 139.6503, altM: 40 },
  { id: 'sydney', lat: -33.8688, lon: 151.2093, altM: 20 },
] as const;

/** Observer for the live aircraft recording (busy airspace, 150 km radius like the app). */
export const AIRCRAFT_SITE = { id: 'frankfurt', lat: 50.0379, lon: 8.5622, altM: 110 };

/** Hours (UTC) at which star positions are checked. */
export const STAR_HOURS = [0, 3, 6, 9, 12, 15, 18, 21];

export interface HorizonsRow {
  /** Unix ms, UT. */
  t: number;
  az: number;
  el: number;
}
