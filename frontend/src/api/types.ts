import type { FeatureCollection, LineString, Point } from 'geojson';
import type { CategoryIndex } from '../lib/categories';

export interface LatLngLabel {
  lat: number;
  lng: number;
  label?: string;
}

export interface GeocodeSuggestion {
  label: string;
  lat: number;
  lng: number;
}

export interface PlaceInputWithCoords {
  lat: number;
  lng: number;
  label?: string;
}
export interface PlaceInputQuery {
  query: string;
}
export type PlaceInput = PlaceInputWithCoords | PlaceInputQuery;

export interface RouteOption {
  label: 'A' | 'B' | 'C';
  id: string;
  summary: string;
  distance_mi: number;
  duration_s: number;
  geometry: { type: 'LineString'; coordinates: Array<[number, number]> };
}

export interface RoutesResponse {
  routes_id: string;
  origin: LatLngLabel & { label?: string } | unknown;
  destination: LatLngLabel & { label?: string } | unknown;
  routes: RouteOption[];
  warnings: Array<{ code: string; message: string }>;
  provider?: string;
}

export interface RoutesRequest {
  origin: PlaceInput;
  destination: PlaceInput;
}

export interface RiskMiles {
  low: number;
  moderate: number;
  high: number;
  severe: number;
  no_travel: number;
}

export interface Checkpoint {
  seq: number;
  mile: number;
  lat: number;
  lng: number;
  eta: string;
  forecast_time?: string;
  wind_mph: number;
  rain_in_hr: number;
  snow_in_hr: number;
  category: string | number;
  reasons: string[];
  beyond_forecast?: boolean;
}

export interface ScoreSegmentProps {
  route_id: string;
  index: number;
  category: string | number;
  from_mile: number;
  to_mile: number;
}

export type SegmentsFC = FeatureCollection<LineString, ScoreSegmentProps>;

export interface ScoredRoute {
  label: 'A' | 'B' | 'C';
  id: string;
  rank: number;
  recommended: boolean;
  summary: string;
  distance_mi: number;
  duration_s: number;
  arrival_eta: string;
  risk_miles: RiskMiles;
  average_risk: number;
  worst: { category: string | number; mile: number; eta: string } | null;
  sort_key?: unknown;
  reason: string;
  segments: SegmentsFC;
  checkpoints: Checkpoint[];
}

export interface ScoreRequest {
  routes_id: string;
  departure: string;
  load_weight_lb: number;
  sample_interval_miles: 10 | 25 | 50;
  debug_weather_scenario?: 'windy' | 'blizzard' | 'storm';
}

export interface ScoreResponse {
  recommended_route_id: string | null;
  routes: ScoredRoute[];
  corridor: { cell_deg: number; cells: Array<[number, number]> };
  warnings: Array<{ code: string; message: string }>;
  attribution?: string;
  weather_provider?: string;
}

export interface HeatmapRequest {
  cells: Array<[number, number]>;
  start: string;
  load_weight_lb: number;
  hours: number;
  cell_deg?: number;
  debug_weather_scenario?: 'windy' | 'blizzard' | 'storm';
}

export interface HeatmapResponse {
  start: string;
  hours: number;
  cell_deg: number;
  cells: Array<[number, number]>;
  frames: number[][];
  warnings?: Array<{ code: string; message: string }>;
}

export type { CategoryIndex };
export type { Point };
