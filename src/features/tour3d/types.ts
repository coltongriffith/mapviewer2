/* ExplorationMaps · 3D Tour — data contracts
 * Input  = what the app already has for a project (claims + drill tables).
 * Output = TourPackage, the JSON injected into the viewer template.
 */

// ---------- INPUT ----------
export type Ring = [number, number][];
export interface ClaimsFC { type: 'FeatureCollection'; features: { type: 'Feature'; properties?: Record<string, unknown>; style?:{color:string;label?:string}; geometry: { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] } }[] }

export interface Collar {
  holeId: string;
  x: number;            // easting (or longitude if crs = EPSG:4326)
  y: number;            // northing (or latitude)
  z: number;            // collar elevation, metres ASL
  azimuth: number;      // degrees from grid north, 0–360
  dip: number;          // degrees, negative = down (e.g. -55)
  depth: number;        // total depth, metres
  year?: number;
  target?: string;      // zone / target name, e.g. "Star Main"
  provisional?: boolean;// position uncertain -> drawn lighter
}

export interface Survey { holeId: string; depth: number; azimuth: number; dip: number; }

export interface Assay {
  holeId: string;
  from: number;         // metres downhole
  to: number;
  values: Record<string, number | null>; // e.g. { Cu: 0.55, Au: 0.12 }
}
export interface Envelope { name:string; vertices:number[]; indices:number[]; color:string; opacity:number; kind:'supplied'|'estimated'; }

export interface TourInput {
  title: string;                       // "Star Project"
  crs: string;                         // CRS of collars, e.g. "EPSG:26909" or "EPSG:4326"
  claims: ClaimsFC;   // claim polygons in WGS84 (lon/lat), as stored in the app
  collars: Collar[];
  surveys?: Survey[];                  // optional; collar az/dip used if missing
  assays: Assay[];
  paths?: Record<string, { depth: number; x: number; y: number; z: number }[]>; // current figure's desurvey, original CRS
  grade: { field: string; unit: string; bins?: number[]; colors?: string[]; includeBelow?:boolean; displayCutoff?:number|null }; // field "Cu", unit "%"
  envelopes?:Envelope[];
  includeEnvelopes?:boolean;
  appearance?:{traceColor?:string;primary?:string;accent?:string};
  look?:{theme?:'light'|'night';drillReveal?:boolean};
  footprintThreshold?: number;         // default = bins[1]
  footprintEnabled?: boolean;          // explicit opt-in; generalized illustration only
  areasEnabled?: boolean;              // dotted plan outline around each cluster of drill traces
  mainTarget?: string;                 // default = target with most holes, else densest cluster
  resultTags?: number; // best-intercept tags in the below-surface view (default 4, 0 hides)
  labels?: { text: string; holeId?: string; lon?: number; lat?: number; views?: number[]; below?: boolean }[];
  mainLabel?: string; // the label over the drilling; '' hides it
  envelopeLabels?: Record<string, string>; // envelope name -> label text; '' hides the label
  legendNames?: { holes?: string; grade?: string };
  tabs?: [string, string][];           // 3 view tabs [title, subtitle]
  claimsLegend?: string;               // "Star Copper claims"
  imageryUrl?: string;                 // XYZ template {z}/{x}/{y}; default Esri World Imagery
  notices?: TourNotice[];              // a registry's licence terms for the claims shown (Quebec: shared/registryNotices.js)
}

// A source notice the viewer always shows: the text, then the link (its URL written out, so it reads where a
// sandboxed embed cannot open it). package.ts accepts only the registries' own agreement URLs.
export interface TourNotice { text: string; url?: string; }

// ---------- OUTPUT (matches viewer template v1) ----------
// Local frame: x = E - origin.E, y = elev - origin.Z, z = -(N - origin.N)  (metres, equal scale)
export interface TourPackage {
  v: 1;
  holes: { n: string; yr?: number; pv: boolean; sm: boolean; p: number[] }[]; // p = flat [x,y,z,...]
  runs: [number, number[], number][];      // [holeIndex, flat path, binIndex]
  claims: number[][];                      // rings, flat [x,z,...]
  fpoly: number[][];                       // footprint rings, flat [x,z,...]
  areas?: number[][];                      // drilled-area outlines (plan view of traces), flat [x,z,...]
  collars: [number, number, number, number][]; // [x,y,z, inMainTarget 0|1]
  envelopes?:Envelope[]; // vertices in the same local metre frame as drilling
  terrain: {
    utm: [number, number, number, number]; // local extent [x0,z0,x1,z1]
    corners: [number, number][];           // lon/lat of SW, SE, NW, NE (bilinear)
    step: number; demZoom: number; imgZoom: number; detailZoom: number; detailR: number;
  };
  config: {
    title: string; tag: string;
    tabs: [string, string][];
    legend: { claims: string; holes: string; grade: string };
    bins: [string, string][];              // [label, colour]
    labels: { t: string; x?: number; z?: number; y?: number; deep?: boolean; res?: boolean; fp?: boolean; views: number[]; below?: boolean }[];
    envLegend?: { color: string; label: string }[]; // one legend row per envelope
    imagery?: string;
    traceColor?:string;primary?:string;accent?:string;claimColors?:string[];
    claimLegend?:{color:string;label:string}[]; // one entry per distinct claim outline colour, when there are several
    theme?:'light'|'night';            // viewer look; light when absent
    drillReveal?:boolean;              // holes drill down during the tour; on when absent
    notices?: TourNotice[];            // licence notices for the claims, always on screen
  };
  meta: { origin: [number, number, number]; crs: string; holes: number; built: string; warnings: string[] };
}
