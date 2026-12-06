// Single source for map paint hexes (MapLibre styles cannot read CSS vars).
// These values are built FROM tokens.css tokens — the hexes here must stay
// identical to the named tokens; this file is (besides tokens.css and
// existing tests) the ONLY place hex literals may appear outside tokens.css:
//
//   --risk-0 #3FB8AF  --risk-1 #E9B949  --risk-2 #F2862B
//   --risk-3 #E5484D  --risk-4 #C93FD6  --accent #C8F03C
//   --nodata #4A5664  --bg #0A0E13      --surface-1 #10161D
//   --surface-2 #161E27  --surface-3 #1D2732  --line #25313E
//   --line-strong #34424F  --text #E7ECF2  --text-2 #A3AFBD  --text-3 #6E7C8C
//   --info #7CC4FF

export const RISK_HEX = ['#3FB8AF', '#E9B949', '#F2862B', '#E5484D', '#C93FD6'] as const;

// Chip text on each risk color (categories.ts chipText): #0A0E13 on all five
// meets WCAG AA (8.01 / 10.60 / 7.58 / 4.94 / 4.76 :1).
export const RISK_TEXT_HEX = ['#0A0E13', '#0A0E13', '#0A0E13', '#0A0E13', '#0A0E13'] as const;

export const MAP_COLORS = {
  // --risk-0..4 (also as indexed arrays for MapLibre match expressions)
  risk0: '#3FB8AF',
  risk1: '#E9B949',
  risk2: '#F2862B',
  risk3: '#E5484D',
  risk4: '#C93FD6',
  risk: RISK_HEX,
  riskText: RISK_TEXT_HEX,
  // --accent
  accent: '#C8F03C',
  // --info
  info: '#7CC4FF',
  // --nodata
  nodata: '#4A5664',
  // Surfaces / lines / text (--surface-*, --line*, --text*)
  bg: '#0A0E13',
  surface1: '#10161D',
  surface2: '#161E27',
  surface3: '#1D2732',
  line: '#25313E',
  lineStrong: '#34424F',
  text: '#E7ECF2',
  text2: '#A3AFBD',
  text3: '#6E7C8C',
  // Route casing (drawn under every route line)
  casing: '#05080B',
  // Checkpoint circle stroke (dark stroke on the dark basemap)
  checkpointStroke: '#05080B',
  // Beyond-forecast ring (--info: forecast-horizon uncertainty, drawn translucent)
  beyondRing: '#7CC4FF',
  // Aliases for label paint
  labelText: '#E7ECF2',
  labelHalo: '#0A0E13',
  // Labels / text on the dark basemap (--text / --text-2)
  labels: {
    text: '#E7ECF2',
    text2: '#A3AFBD',
    halo: '#0A0E13',
  },
  // Basemap paint (dark). bg/background is --bg; land/water/roads/boundaries are the
  // dark basemap spec values mirrored here for MapLibre (no CSS var access).
  basemap: {
    bg: '#0A0E13', // --bg
    background: '#0A0E13', // --bg (MapLibre background layer)
    land: '#0D1218',
    water: '#0A1A26',
    motorway: '#2A3541',
    road: '#1E2731',
    label: '#6E7C8C', // --text-3, for basemap symbol/text layers
    roads: {
      motorway: '#2A3541',
      trunk: '#1E2731',
      primary: '#1E2731',
      secondary: '#1E2731',
      minor: '#1E2731',
      other: '#1E2731',
    },
    boundaries: '#33404D',
    boundary: '#33404D',
    nodata: '#4A5664', // --nodata
  },
} as const;

export type MapColors = typeof MAP_COLORS;
