/**
 * FieldNotes Default Data:
 * - 12 Verified Columbus, OH site boundaries ([lng, lat] GeoJSON rings)
 * - Landscaping & snow vocabulary cleanup dictionary
 * - Auto-sort category keyword classifiers
 * - Default app settings
 */
(function (root) {
  'use strict';

  const DEFAULT_PROPERTIES = [
    {
      id: 'prop-etc',
      name: 'Easton Town Center',
      aliases: ['easton town', 'town center', 'easton mall', 'e t c'],
      lat: 40.05212,
      lng: -82.91522,
      radiusMeters: 500,
      polygons: [[
        [-82.918593, 40.0495297], [-82.9185871, 40.0485699], [-82.9167063, 40.048386],
        [-82.9153118, 40.048229], [-82.9132506, 40.0481965], [-82.9130827, 40.0501714],
        [-82.9129496, 40.0513948], [-82.9129396, 40.0516577], [-82.9118915, 40.0516719],
        [-82.9118797, 40.0541547], [-82.9139651, 40.0541477], [-82.9138812, 40.056056],
        [-82.915236, 40.056078], [-82.9164627, 40.0556978], [-82.9172513, 40.0551996],
        [-82.9174567, 40.0542801], [-82.9175355, 40.0530197], [-82.9175739, 40.0508285],
        [-82.9176521, 40.0495438], [-82.9185837, 40.0495598]
      ]]
    },
    {
      id: 'prop-egw',
      name: 'Easton Gateway',
      aliases: ['easton gate way', 'gateway easton'],
      lat: 40.05545,
      lng: -82.90738,
      radiusMeters: 400,
      polygons: [[
        [-82.9104095, 40.0574695], [-82.9103905, 40.0566066], [-82.9097106, 40.0548713],
        [-82.9090377, 40.0538528], [-82.9082802, 40.053885], [-82.9078634, 40.0539881],
        [-82.9075821, 40.0541823], [-82.9072564, 40.0543059], [-82.9065192, 40.0542929],
        [-82.9053803, 40.0542538], [-82.9036535, 40.0541888], [-82.9041179, 40.0553252],
        [-82.9048942, 40.056197], [-82.9064347, 40.0569858], [-82.9076672, 40.0572482],
        [-82.9098055, 40.0574194], [-82.9103909, 40.0574552]
      ]]
    },
    {
      id: 'prop-bldgw',
      name: 'Building W',
      aliases: ['building double u', 'bldg w', 'building dub'],
      lat: 40.05226,
      lng: -82.91917,
      radiusMeters: 150,
      polygons: [[
        [-82.9186163, 40.0525502], [-82.9186742, 40.0524635], [-82.9186921, 40.0518485],
        [-82.9198516, 40.0518577], [-82.9197332, 40.0522406], [-82.9195565, 40.0526257],
        [-82.91945, 40.0525978], [-82.9193136, 40.052566], [-82.9186337, 40.0525561]
      ]]
    },
    {
      id: 'prop-mcrc',
      name: 'MCRC',
      aliases: ['m c r c', 'mc rc', 'm crc', 'em c r c'],
      lat: 40.05012,
      lng: -82.91946,
      radiusMeters: 200,
      polygons: [[
        [-82.9189587, 40.050597], [-82.9199287, 40.0506454], [-82.9199727, 40.0496567],
        [-82.9189899, 40.049624], [-82.9189513, 40.050585]
      ]]
    },
    {
      id: 'prop-ea',
      name: 'Easton Association',
      aliases: ['easton assoc', 'easton foundation', 'eston association'],
      lat: 40.0502,
      lng: -82.9115,
      radiusMeters: 1200,
      polygons: [[
        [-82.9245, 40.0612], [-82.8985, 40.0612], [-82.8985, 40.0392],
        [-82.9245, 40.0392], [-82.9245, 40.0612]
      ]]
    },
    {
      id: 'prop-ud-easton',
      name: 'Urban District',
      aliases: ['easton urban district', 'the urban district', 'the yard'],
      lat: 40.05494,
      lng: -82.91182,
      radiusMeters: 220,
      polygons: [[
        [-82.9138421, 40.0560674], [-82.9138941, 40.0551374], [-82.9139462, 40.054335],
        [-82.9128592, 40.0543078], [-82.9116106, 40.0542777], [-82.9109751, 40.0542687],
        [-82.9100256, 40.0545607], [-82.9098015, 40.0546472], [-82.9098252, 40.0546907],
        [-82.910484, 40.0545484], [-82.9106294, 40.0548158], [-82.9107014, 40.0550059],
        [-82.9113996, 40.055057], [-82.9116921, 40.0550795], [-82.9116827, 40.0560086],
        [-82.9138204, 40.056064]
      ]]
    },
    {
      id: 'prop-midtown',
      name: 'Midtown',
      aliases: ['mid town', 'easton midtown', 'midtown easton'],
      lat: 40.05379,
      lng: -82.91015,
      radiusMeters: 200,
      polygons: [[
        [-82.9098161, 40.0546295], [-82.9093999, 40.0539069], [-82.9093867, 40.0532984],
        [-82.9099602, 40.0530376], [-82.9110005, 40.0530376], [-82.9109181, 40.0542674],
        [-82.9098272, 40.0546154]
      ]]
    },
    {
      id: 'prop-ewo',
      name: 'Easton Way Offices',
      aliases: ['easton way', 'easton way office', 'easton offices'],
      lat: 40.04651,
      lng: -82.91125,
      radiusMeters: 300,
      polygons: [[
        [-82.9132127, 40.0479215], [-82.9133234, 40.0451237], [-82.9091895, 40.0449899],
        [-82.909126, 40.0480733], [-82.9115237, 40.047953], [-82.9131646, 40.0479089]
      ]]
    },
    {
      id: 'prop-oval',
      name: 'Easton Oval',
      aliases: ['easton oval drive', 'the oval'],
      lat: 40.04476,
      lng: -82.90616,
      radiusMeters: 250,
      polygons: [[
        [-82.908972, 40.0450541], [-82.909102, 40.0446414], [-82.9066171, 40.0444113],
        [-82.9066899, 40.0438251], [-82.9066369, 40.0432236], [-82.9063245, 40.0430673],
        [-82.9059403, 40.0430785], [-82.9056421, 40.0430673], [-82.9053632, 40.0431906],
        [-82.9051426, 40.0435054], [-82.9050611, 40.0440331], [-82.9049659, 40.0450955],
        [-82.9049485, 40.046178], [-82.9052243, 40.0464187], [-82.9057165, 40.0464736],
        [-82.9062546, 40.0463817], [-82.9065515, 40.0460453], [-82.9066294, 40.0449604],
        [-82.9089585, 40.0450743]
      ]]
    },
    {
      id: 'prop-ca',
      name: 'Columbus Academy',
      aliases: ['columbus acad', 'academy'],
      lat: 40.04803,
      lng: -82.87459,
      radiusMeters: 650,
      polygons: [[
        [-82.8812088, 40.0471074], [-82.8764595, 40.0487813], [-82.8756368, 40.0505762],
        [-82.8735124, 40.0510806], [-82.8708571, 40.0501071], [-82.870274, 40.0484074],
        [-82.8700456, 40.0463294], [-82.8705662, 40.0459977], [-82.8717487, 40.0476358],
        [-82.8789295, 40.0451945], [-82.8812507, 40.0470637]
      ]]
    },
    {
      id: 'prop-univ',
      name: 'University District',
      aliases: ['univeristy district', 'uni district', 'u district'],
      lat: 40.00029,
      lng: -83.00745,
      radiusMeters: 300,
      polygons: [[
        [-83.0084905, 40.001855], [-83.0075404, 40.001975], [-83.0070515, 39.999329],
        [-83.0063315, 39.9993204], [-83.006335, 39.9988133], [-83.007868, 39.9989017],
        [-83.0085086, 40.0018451]
      ]]
    },
    {
      id: 'prop-gw-univ',
      name: 'Gateway-University District',
      aliases: ['gateway university district', 'gateway university', 'campus gateway', 'south campus gateway', 'gateway high street'],
      lat: 39.99465,
      lng: -83.00658,
      radiusMeters: 220,
      polygons: [[
        [-83.0064029, 39.9957924], [-83.0071494, 39.9958096], [-83.0075438, 39.9956051],
        [-83.0079387, 39.9951262], [-83.0077036, 39.9939542], [-83.0070679, 39.9938126],
        [-83.00687, 39.9933426], [-83.0046256, 39.9933099], [-83.0045478, 39.9947223],
        [-83.0061672, 39.9949107], [-83.0063936, 39.995779]
      ]]
    }
  ];

  const DEFAULT_DICTIONARY = [
    { from: 'back flow preventer', to: 'backflow preventer' },
    { from: 'back flow', to: 'backflow preventer' },
    { from: 'backflow preventer preventer', to: 'backflow preventer' },
    { from: 'arbor vitae', to: 'arborvitae' },
    { from: 'arbor vita', to: 'arborvitae' },
    { from: 'arborvita', to: 'arborvitae' },
    { from: 'salt brian', to: 'salt brine' },
    { from: 'salt brime', to: 'salt brine' },
    { from: 'box woods', to: 'boxwoods' },
    { from: 'box wood', to: 'boxwood' },
    { from: 'one note', to: 'OneNote' },
    { from: 'onenote', to: 'OneNote' },
    { from: 'high drangea', to: 'hydrangea' },
    { from: 'high drangeas', to: 'hydrangeas' },
    { from: 'spy rea', to: 'spirea' },
    { from: 'day lily', to: 'daylily' },
    { from: 'day lilies', to: 'daylilies' },
    { from: 'crab grass', to: 'crabgrass' },
    { from: 'nut sedge', to: 'nutsedge' },
    { from: 'broad leaf', to: 'broadleaf' },
    { from: 'pre emergent', to: 'pre-emergent' },
    { from: 'post emergent', to: 'post-emergent' },
    { from: 'over seed', to: 'overseed' },
    { from: 'over seeding', to: 'overseeding' },
    { from: 'top dress', to: 'topdress' },
    { from: 'winter burn', to: 'winterburn' },
    { from: 'mag chloride', to: 'magnesium chloride' },
    { from: 'de icer', to: 'de-icer' },
    { from: 'deicer', to: 'de-icer' },
    { from: 'pop up head', to: 'pop-up head' },
    { from: 'pop up heads', to: 'pop-up heads' },
    { from: 'skid steer', to: 'skid-steer' },
    { from: 'bob cat', to: 'Bobcat' },
    { from: 'mulch volano', to: 'mulch volcano' },
    { from: 'tree well', to: 'tree well' },
    { from: 'catch basin', to: 'catch basin' },
    { from: 'french drain', to: 'French drain' },
    { from: 'm c r c', to: 'MCRC' }
  ];

  const DEFAULT_SETTINGS = {
    theme: 'auto', // 'auto' | 'light' | 'dark'
    startTrigger: 'Bravo Note',
    stopTrigger: 'Roger Done',
    silenceTimeoutSec: 8, // 4..30
    soundEnabled: true,
    gpsEnabled: true,
    stripFillers: true,
    geminiApiKey: '',
    geminiCleanupEnabled: false,
    supabaseUrl: '',
    supabaseAnonKey: '',
    supabaseTable: 'fieldnotes_sync',
    supabaseAutoSync: false,
    lastSyncAt: null,
    customDictionary: DEFAULT_DICTIONARY
  };

  const CATEGORIES = {
    maintenance: {
      id: 'maintenance',
      label: 'Maintenance',
      short: 'Maint',
      subtitle: 'Site Conditions, Irrigation, Turf & Snow',
      color: '#059669'
    },
    office: {
      id: 'office',
      label: 'Office',
      short: 'Office',
      subtitle: 'Clients, Quotes, Crew & Follow-Ups',
      color: '#0284C7'
    },
    personal: {
      id: 'personal',
      label: 'Personal',
      short: 'Personal',
      subtitle: 'Errands, Family & Personal Tasks',
      color: '#D97706'
    }
  };

  const PROJECT_STATUSES = [
    { id: 'open', label: 'Open' },
    { id: 'in-progress', label: 'In Progress' },
    { id: 'waiting', label: 'Waiting' },
    { id: 'done', label: 'Done' }
  ];

  const CLASSIFIER_RULES = {
    maintenance: [
      'irrigation', 'sprinkler', 'zone', 'rotor', 'head', 'valve', 'drip', 'backflow', 'leak', 'broken',
      'geyser', 'puddle', 'drain', 'catch basin', 'culvert', 'erosion', 'washout', 'mulch', 'bed',
      'shrub', 'tree', 'branch', 'limb', 'dead', 'prune', 'trim', 'arborvitae', 'boxwood', 'hydrangea',
      'spirea', 'daylily', 'hosta', 'turf', 'grass', 'mow', 'mowing', 'edge', 'edging', 'weed', 'crabgrass',
      'nutsedge', 'broadleaf', 'pre-emergent', 'fertilizer', 'aerate', 'overseed', 'grub', 'fungus',
      'winterburn', 'snow', 'plow', 'plowed', 'plowing', 'salt', 'brine', 'ice', 'de-icer', 'sidewalk',
      'walkway', 'curb', 'lot', 'dock', 'ramp', 'entrance', 'stake', 'marker', 'drift', 'pile', 'push',
      'skid-steer', 'bobcat', 'spreader', 'shovel', 'blower', 'trash', 'litter', 'debris', 'lighting',
      'fixture', 'planter', 'annual', 'perennial', 'flower', 'sod', 'soil', 'grade', 'grading', 'damage',
      'repair', 'replace', 'clogged', 'standing water', 'slippery', 'black ice', 'freeze', 'refreeze'
    ],
    office: [
      'call', 'email', 'text', 'reply', 'follow up', 'followup', 'quote', 'proposal', 'bid', 'estimate',
      'enhancement', 'contract', 'renewal', 'invoice', 'billing', 'budget', 'schedule', 'crew', 'foreman',
      'manager', 'property manager', 'client', 'meeting', 'walkthrough', 'site walk', 'audit', 'report',
      'onenote', 'photo', 'send', 'order', 'vendor', 'nursery', 'supplier', 'po', 'purchase order',
      'approve', 'approval', 'sign', 'timesheets', 'payroll', 'route', 'dispatch', 'truck', 'trailer',
      'shop', 'office', 'hr', 'hire', 'interview', 'safety', 'incident', 'claim', 'insurance', 'check with',
      'ask', 'tell', 'remind', 'talk to', 'update'
    ],
    personal: [
      'personal', 'home', 'wife', 'husband', 'kids', 'kid', 'family', 'grocery', 'groceries', 'dinner',
      'lunch', 'doctor', 'dentist', 'vet', 'dog', 'cat', 'school', 'pickup', 'drop off', 'gym', 'workout',
      'car', 'oil change', 'bank', 'pay bill', 'amazon', 'pharmacy', 'prescription', 'birthday', 'gift',
      'weekend', 'vacation', 'flight', 'hotel', 'haircut', 'errand', 'costco', 'target', 'walmart', 'kroger'
    ]
  };

  const FILLER_PATTERNS = [
    /\b(?:um+|uh+|er+|ah+|hmm+)\b[,\s]*/gi,
    /^(?:so|well|okay|ok|hey|alright|all right)[,\s]+/i,
    /\b(?:you know|i mean)\b[,\s]*/gi
  ];

  const FieldNotesData = {
    DEFAULT_PROPERTIES,
    DEFAULT_DICTIONARY,
    DEFAULT_SETTINGS,
    CATEGORIES,
    PROJECT_STATUSES,
    CLASSIFIER_RULES,
    FILLER_PATTERNS
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = FieldNotesData;
  } else {
    root.FieldNotesData = FieldNotesData;
  }
})(typeof window !== 'undefined' ? window : globalThis);
