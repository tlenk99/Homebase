// Floor plan traced from the apartment drawing.
// All coordinates are pixels on that drawing (x to the right, y down), about 30 px per foot.
// Checked against the printed sizes: Living 21'11" x 12'11", Primary 12'9" x 12'2",
// Bedroom 2 11'8" x 10'11", Bedroom 3 11'6" x 11'11".

export const PX_PER_FOOT = 30;
export const METERS_PER_PX = 0.3048 / PX_PER_FOOT;
export const CENTER = [923, 875]; // middle of the plan, becomes the 3D origin
export const WALL_HEIGHT = 2.44; // 8 ft ceilings
export const CUTAWAY_HEIGHT = 1.05;

// ---------- rooms (floors + labels) ----------
// floor: wood | tile | concrete. minor rooms (closets) count as their parent room for lights.
export const rooms = [
  { id: 'living', name: 'Living Room', floor: 'wood', poly: [[858, 400], [1255, 400], [1255, 1053], [858, 1053]], label: [1056, 455] },
  { id: 'kitchen', name: 'Kitchen', floor: 'wood', poly: [[828, 1053], [1255, 1053], [1255, 1220], [1312, 1292], [1312, 1410], [828, 1410]], label: [1060, 1255] },
  { id: 'entry', name: 'Entry', floor: 'wood', poly: [[1312, 1292], [1512, 1292], [1512, 1410], [1312, 1410]], label: [1420, 1395] },
  { id: 'hallway', name: 'Hallway', floor: 'wood', poly: [[522, 945], [858, 945], [858, 1053], [522, 1053]], label: [760, 1000] },
  { id: 'primary', name: 'Primary Bedroom', floor: 'wood', poly: [[1255, 532], [1628, 532], [1628, 925], [1255, 925]], label: [1440, 570] },
  { id: 'primary-closet', name: 'Closet', floor: 'wood', poly: [[1255, 925], [1443, 925], [1443, 1128], [1255, 1128]], label: [1350, 1030], minor: true, parent: 'primary' },
  { id: 'primary-bath', name: 'Primary Bath', floor: 'tile', poly: [[1443, 925], [1628, 925], [1628, 1292], [1348, 1292], [1348, 1128], [1443, 1128]], label: [1500, 1050] },
  { id: 'mech', name: 'Mech', floor: 'tile', poly: [[1255, 1128], [1348, 1128], [1348, 1292], [1312, 1292], [1255, 1220]], minor: true, parent: 'kitchen' },
  { id: 'balcony', name: 'Balcony', floor: 'concrete', poly: [[1255, 340], [1628, 340], [1628, 532], [1255, 532]], label: [1440, 375] },
  { id: 'bedroom2', name: 'Bedroom 2', floor: 'wood', poly: [[522, 480], [858, 480], [858, 835], [632, 835], [632, 945], [522, 945]], label: [690, 760] },
  { id: 'bedroom2-closet', name: 'Closet', floor: 'wood', poly: [[632, 835], [858, 835], [858, 945], [632, 945]], label: [745, 890], minor: true, parent: 'bedroom2' },
  { id: 'bath2', name: 'Bedroom 2 Bath', floor: 'tile', poly: [[218, 713], [522, 713], [522, 884], [218, 884]], label: [400, 745] },
  { id: 'hall-bath', name: 'Hall Bath', floor: 'tile', poly: [[218, 884], [522, 884], [522, 1053], [218, 1053]], label: [400, 1020] },
  { id: 'bedroom3', name: 'Bedroom 3', floor: 'wood', poly: [[268, 1053], [632, 1053], [632, 1410], [268, 1410]], label: [450, 1110] },
  { id: 'laundry', name: 'Laundry', floor: 'tile', poly: [[632, 1053], [828, 1053], [828, 1218], [632, 1218]], label: [690, 1180] },
  { id: 'bedroom3-closet', name: 'Closet', floor: 'wood', poly: [[632, 1218], [828, 1218], [828, 1410], [632, 1410]], label: [730, 1300], minor: true, parent: 'bedroom3' },
];

// ---------- walls ----------
// a -> b along the wall's centre line. type: ext | int | railing | glass
// doors / windows: [from, to] measured along the wall's long axis (x for horizontal, y for vertical walls).
export const walls = [
  // Exterior
  { a: [858, 400], b: [1255, 400], type: 'ext', windows: [[915, 1185]] },
  { a: [858, 400], b: [858, 480], type: 'ext' },
  { a: [522, 480], b: [858, 480], type: 'ext', windows: [[595, 770]] },
  { a: [522, 480], b: [522, 713], type: 'ext' },
  { a: [218, 713], b: [522, 713], type: 'ext', windows: [[320, 455]] },
  { a: [218, 713], b: [218, 1053], type: 'ext' },
  { a: [218, 1053], b: [268, 1053], type: 'ext' },
  { a: [268, 1053], b: [268, 1410], type: 'ext', windows: [[1150, 1330]] },
  { a: [268, 1410], b: [1512, 1410], type: 'ext' },
  { a: [1512, 1292], b: [1512, 1410], type: 'ext', doors: [[1300, 1395]] }, // front door
  { a: [1512, 1292], b: [1628, 1292], type: 'ext' },
  { a: [1628, 340], b: [1628, 1292], type: 'ext' },
  { a: [1255, 532], b: [1628, 532], type: 'ext', windows: [[1345, 1532]] },
  { a: [1255, 340], b: [1628, 340], type: 'railing' },
  { a: [1255, 340], b: [1255, 532], type: 'ext', doors: [[408, 500]] }, // balcony door

  // Interior, left side
  { a: [858, 480], b: [858, 945], type: 'int' },
  { a: [522, 713], b: [522, 1053], type: 'int', doors: [[725, 810], [960, 1045]] },
  { a: [218, 884], b: [522, 884], type: 'int' },
  { a: [522, 945], b: [858, 945], type: 'int', doors: [[535, 620]] },
  { a: [632, 835], b: [858, 835], type: 'int', doors: [[708, 785]] },
  { a: [632, 835], b: [632, 945], type: 'int' },
  { a: [268, 1053], b: [900, 1053], type: 'int', doors: [[535, 620], [645, 730]] },
  { a: [632, 1053], b: [632, 1410], type: 'int', doors: [[1222, 1345]] },
  { a: [632, 1218], b: [828, 1218], type: 'int' },
  { a: [828, 1053], b: [828, 1410], type: 'int' },

  // Interior, right side
  { a: [1255, 532], b: [1255, 1220], type: 'int', doors: [[826, 915]] },
  { a: [1255, 1220], b: [1312, 1292], type: 'int' },
  { a: [1312, 1292], b: [1512, 1292], type: 'int' },
  { a: [1255, 925], b: [1628, 925], type: 'int', doors: [[1458, 1540]] },
  { a: [1443, 925], b: [1443, 1128], type: 'int', doors: [[1020, 1085]] },
  { a: [1255, 1128], b: [1443, 1128], type: 'int' },
  { a: [1348, 1128], b: [1348, 1292], type: 'int' },
  { a: [1443, 1135], b: [1443, 1288], type: 'glass' }, // shower glass
];

// Furniture lives in furniture.js (and, once you edit the layout, in data/layout.json).

// ---------- light fixtures ----------
// Where each light from config.json starts out. Moving a light in Edit layout saves its new spot
// in data/layout.json, which wins over this list. A light that is in neither goes to its room's
// centre (or set "at": [x, y] on it in config.json, in the drawing's pixel coordinates).
//   lamp:    height 1 m or more is a floor lamp; lower is a table lamp, which stands on whatever
//            furniture is under it (nightstand, dresser, desk...).
//   bars:    a pair of light bars standing on furniture (bars = where each bar stands).
//   pendant: spread = where each pendant hangs.  strip: tvRef = the TV it sits behind.
export const fixtures = {
  // Govee floor lamps (H6076), one each side of the primary bed
  'primary-floor-lamp-1': { at: [1598, 566], height: 1.6 },
  'primary-floor-lamp-2': { at: [1598, 896], height: 1.6 },
  // Govee bulbs (H6008) in the nightstand lamps
  'primary-nightstand-trev': { at: [1606, 609], height: 0.5 },
  'primary-nightstand-kayla': { at: [1606, 851], height: 0.5 },
  // Govee light bars (H6056) on the Bedroom 2 dresser
  'bedroom2-light-bars': { at: [838, 630], bars: [[838, 578], [838, 682]] },
  // Spots for lights you may add later
  'living-ceiling': { at: [1056, 650] },
  'living-floor-lamp': { at: [1222, 795], height: 1.55 },
  'tv-strip': { at: [880, 640], tvRef: 'living-tv' },
  'kitchen-ceiling': { at: [950, 1250] },
  'kitchen-pendants': { at: [1076, 1145], spread: [[1030, 1145], [1076, 1145], [1122, 1145]] },
  'entry-ceiling': { at: [1420, 1350] },
  'hallway-ceiling': { at: [690, 1000] },
  'primary-ceiling': { at: [1440, 730] },
  'primary-bath-ceiling': { at: [1500, 1110] },
  'bedroom2-ceiling': { at: [690, 650] },
  'bedroom2-lamp': { at: [787, 505], height: 0.5 },
  'bath2-ceiling': { at: [370, 790] },
  'bedroom3-ceiling': { at: [450, 1230] },
  'bedroom3-lamp': { at: [297, 1085], height: 0.45 },
  'hall-bath-ceiling': { at: [370, 975] },
  'laundry-ceiling': { at: [700, 1135] },
  'balcony-light': { at: [1440, 400] },
};

export const roomOrder = [
  'living', 'kitchen', 'entry', 'hallway', 'primary', 'primary-bath', 'bedroom2', 'bath2',
  'bedroom3', 'hall-bath', 'laundry', 'balcony',
];
