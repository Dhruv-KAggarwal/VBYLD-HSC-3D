/** What to call the computer this runs on. */
export const COMPUTER = /Mac/i.test(navigator.platform) ? 'Mac' : 'PC';

/** The choices offered when making a model, and the words used for them. */

export const QUALITY = [
  { id: 'Rapid', title: 'Fast', note: 'A quick look. Good for checking a clip before a longer run.' },
  { id: 'Balanced', title: 'Balanced', note: 'Sharp texture and solid shape. Right for most clips.' },
  { id: 'Detailed', title: 'Detailed', note: 'Up to 1.8 million triangles and an 8K texture. Takes longest.' },
];

// Ids match CAPTURE_TYPES in lib/capture.mjs.
export const CAPTURES = [
  {
    id: 'object', title: 'An object', short: 'Product, statue, vehicle, furniture',
    tip: 'Keep it still and walk the camera all the way around it.', height: 'Real height of the object', pick: true,
  },
  {
    id: 'person', title: 'A person', short: 'One person from the video',
    tip: 'They stand completely still while you walk all the way around them. Ask before you scan someone.', height: 'Height of the person', pick: true,
  },
  {
    id: 'drone', title: 'A place from the air', short: 'Drone footage of land, sites, buildings',
    tip: 'Fly overlapping passes with the camera tilted down 30 to 45 degrees.',
  },
  {
    id: 'building', title: 'A building or street', short: 'Filmed from the ground',
    tip: 'Walk along or around it. Standing still and turning gives no depth.', height: 'Real height of the building',
  },
  {
    id: 'indoor', title: 'A room', short: 'Interiors and stage sets',
    tip: 'Move sideways through the room. Bare white walls need furniture or pictures in view.', height: 'Floor-to-ceiling height',
  },
];

export const NAV_MODES = [
  { id: 'orbit', label: 'Orbit', hint: 'Drag to turn, scroll to zoom, right-drag to move' },
  { id: 'fly', label: 'Fly', hint: 'W A S D to move, Q and E for down and up, Esc to stop' },
  { id: 'walk', label: 'Walk', hint: 'W A S D to walk at eye level, Esc to stop' },
];

export const MEASURE_MODES = [
  { id: 'distance', label: 'Distance' },
  { id: 'height', label: 'Height' },
  { id: 'area', label: 'Area' },
];

export const SHADING = [['authored', 'Photo'], ['shaded', 'Lit'], ['flat', 'Shape only']];

export const DOWNLOADS = [
  ['glb', '3D model with texture', 'GLB'],
  ['repaired', 'Repaired model', 'GLB'],
  ['completed', 'Model with estimated sides', 'GLB'],
  ['video', 'Turntable video', 'MP4'],
  ['cloud', 'Point cloud', 'PLY'],
  ['mesh', 'Mesh without texture', 'PLY'],
  ['splat', 'Gaussian splat', 'PLY'],
  ['terrain', 'Terrain model', 'GLB'],
  ['ortho', 'Map picture from above', 'PNG'],
  ['meta', 'Measurements and metadata', 'JSON'],
  ['report', 'Report', 'MD'],
  ['confidence-glb', 'Confidence heatmap', 'GLB'],
  ['confidence-ply', 'Confidence data', 'PLY'],
  ['confidence-report', 'Confidence report', 'MD'],
  ['lod-report', 'Lighter versions report', 'JSON'],
];

/** What each pipeline stage does, in the operator's words. */
export const STAGE_NAMES = {
  cutout: 'Cutting out the subject',
  estimate: 'Estimating the sides you did not film',
  send: 'Sending the video to the other PC',
  bring: 'Bringing the model back',
  extract: 'Reading the video',
  features: 'Finding details to track',
  match: 'Comparing views',
  mapper: 'Working out camera positions',
  undistort: 'Preparing the pictures',
  crossmatch: 'Comparing the videos with each other',
  connectivity: 'Checking how the videos connect',
  densify: 'Measuring depth',
  mesh: 'Building the surface',
  texture: 'Applying the photo texture',
  products: 'Writing the files',
  analysis: 'Checking the mesh',
  confidence: 'Rating how reliable each part is',
  repair: 'Repairing the mesh',
  completion: 'Estimating unseen sides',
  lod: 'Making lighter versions',
  splat: 'Training the splat',
  turntable: 'Rendering the turntable video',
  dsm: 'Building the terrain model',
};
