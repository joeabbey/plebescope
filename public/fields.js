import { featured, decodeAtlas } from './atlas-fields.js';
// Curated, fixed sources only. DZI fields stream from STScI. Other fields
// build a local tile pyramid from a NASA release on first open.
const assets = 'https://assets.science.nasa.gov/content/dam/science/missions/';
const romanBase = assets + 'rst/releases/2026/12/';
const webbBase = assets + 'webb/science/';
const smacs = webbBase + '2022/07/STScI-01G8H15R2PGEXQD7TYYBFJ3FT4.png';
const pandora = webbBase + '2023/02/STScI-01GQQF9WVPFVMCVHRZY54N2TAR.png';
const hubble = assets + 'hubble/releases/2011/06/STScI-01EVT4N17ZKM0Z5K5KCGW4CD5F.tif/jcr:content/renditions/';
const roman = { telescope: 'Roman', credit: 'NASA, Caltech/IPAC, STScI' };

function rotation(angle, sx, sy) {
  const a = angle * Math.PI / 180;
  return [sx * Math.cos(a), -sy * Math.sin(a), sx * Math.sin(a), sy * Math.cos(a)];
}

// Sky solutions use the original FITS reference pixels and TAN matrices
// from the release AVM headers, except for the two Gaia fits noted below.
const entries = [
  {
    ...roman, id: 'roman', name: 'Abell 3128', category: 'Galaxy clusters', width: 31000, height: 21000,
    release: 'abell-3128', source: 'STScI-01M8G3A09A2C9YBP30DJNDAQNK',
    file: romanBase + 'STScI-01M8YEM6DKGDVYNZAXYC0F3DBX.jpg',
    reference: { id: 'nasa-lens', x: 11060, y: 11102, width: 246, height: 214 },
    spikeExample: { x: 12672, y: 7904 }, spikeSize: 1800,
    sky: { pixel: [15501.92392665285, 10499.362564832925], center: [52.649679092104215, -52.591604721498385],
      cd: rotation(75.48144740963062, -3.0211405771072354e-5, 3.020555569838125e-5) },
  },
  {
    ...roman, id: 'fornax', name: 'Fornax A', category: 'Galaxies', width: 30237, height: 19976,
    release: 'fornax-a', source: 'STScI-01M89HW1PJ88FH3T7X9EATNR95', format: 'png',
    file: romanBase + 'STScI-01M90ZZTSTZEH4SZN6SVCJZVN4.jpg/jcr:content/renditions/100.jpg',
    reference: { id: 'nasa-lens', x: 6000, y: 17930, width: 124, height: 116 },
    interactingPair: { id: 'nasa-pair', x: 2190, y: 15520, width: 255, height: 132 },
    spikeExample: { x: 25665, y: 8896 },
    stops: [['Fornax A', 'Click the bright core to inspect NGC 1316.', 14155, 9128, 3100]],
    sky: { pixel: [13275, 12243], center: [50.6476631048, -37.1624376742],
      cd: [-1.663926593774e-5, -2.562765702053e-5, -2.562765702053e-5, 1.663926593774e-5] },
  },
  {
    ...roman, id: 'orion', name: 'Orion Nebula', category: 'Nebulae', width: 55320, height: 57844,
    release: 'orion-nebula', source: 'STScI-01M8PTVR3M16AVNEX6S6D1HV45',
    stops: [['The Trapezium', 'Inspect the bright stars at the heart of M42.', 29119, 28748, 3600],
      ['M43', 'Explore the neighboring nebula and dark dust lanes.', 29386, 24269, 5100]],
    sky: { pixel: [42026, 7729], center: [83.1479857731, -5.75880723219],
      cd: [-2.647326714233e-5, 1.525805040363e-5, 1.525805040363e-5, 2.647326714233e-5] },
  },
  {
    ...roman, id: 'carina', name: 'Carina Nebula', category: 'Nebulae', width: 45680, height: 28406,
    release: 'carina-nebula-complex', source: 'STScI-01M8T3MQVVB82KNJ2RBHKEM0ND',
    stops: [['Gum 31', 'Follow the bright rim of the nebula.', 21763, 16762, 13800],
      ['Gem Star Cluster', 'Zoom in on the cluster and its surrounding dust.', 35597, 21434, 6200],
      ['Dark dust plume', 'Trace the dust across the field of stars.', 12081, 16185, 3600]],
    sky: { pixel: [35343, 13271], center: [159.372494353, -58.2054963096],
      cd: [-5.372322314998e-6, 3.007956329890e-5, 3.007956329890e-5, 5.372322314998e-6] },
  },
  {
    ...roman, id: 'lmc', name: 'Large Magellanic Cloud', category: 'Galaxies', width: 52205, height: 31171,
    release: 'large-magellanic-cloud', source: 'STScI-01M84PD57MCHYM3B4JF4878WPS',
    stops: [['Nebula N119', 'Explore the filaments in this star-forming region.', 35894, 19337, 8300],
      ['Star clusters', 'Compare the concentrations of stars.', 28892, 23879, 5800],
      ['Background galaxy', 'Look beyond the stars of the Large Magellanic Cloud.', 15085, 18998, 1600]],
    sky: { pixel: [27988, 13338], center: [80.1214985384, -69.4588501401],
      cd: [-4.070116412649e-6, 3.028326481237e-5, 3.028326481237e-5, 4.070116412649e-6] },
  },
  {
    ...roman, id: 'galactic-center', name: 'Galactic Center', category: 'Star fields', width: 97501, height: 107819,
    release: 'galactic-center', source: 'STScI-01M8S7KHFSSGZG3Y26GBBRKDS8',
    stops: [['Sagittarius A* vicinity', 'Look into the crowded center of the Milky Way.', 38542, 67262, 4700],
      ['Arches Cluster', 'Inspect the concentration of stars near the Galactic Center.', 44461, 69347, 2400]],
    sky: { pixel: [91817, 95802], center: [269.012781144, -28.4497401326],
      cd: [1.507574706920e-5, 2.657750600817e-5, 2.657750600817e-5, -1.507574706920e-5] },
  },
  {
    telescope: 'Webb', id: 'smacs', name: 'SMACS 0723', category: 'Galaxy clusters', width: 4537, height: 4630,
    release: 'webbs-first-deep-field-unveiled-nircam-image', credit: 'NASA, ESA, CSA, STScI',
    file: smacs, preview: smacs + '/jcr:content/renditions/1960x2000.png', mb: 29,
    stops: [['Webb’s First Deep Field', 'Trace the arcs around the bright cluster galaxies.', 2268, 2315, 1850]],
    sky: { pixel: [3164.45080566, 3546.60713196], center: [110.785677941, -73.4497732804],
      cd: rotation(34.968546008628266, -0.0000083307098715, 0.0000083307098715) },
  },
  // Both Pandora fits use the same tangent point, so a single affine
  // transform registers their pixels. Derived from Gaia DR3 star matches.
  {
    telescope: 'Webb', id: 'webb-pandora', name: 'Pandora’s Cluster', category: 'Galaxy clusters',
    width: 17644, height: 13422, paired: 'hubble-pandora', release: 'pandoras-cluster-nircam-image',
    credit: 'NASA, ESA, CSA, I. Labbe, R. Bezanson, A. Pagan (STScI)',
    file: pandora, preview: pandora + '/jcr:content/renditions/2000x1521.png', mb: 186,
    stops: [['Abell 2744', 'Compare the cluster core with the Hubble composite in Layers.', 5378, 7877, 4900]],
    sky: { pixel: [5378.94619, 5545.32569], center: [3.5875, -30.3966667],
      cd: [-4.10434935e-6, 3.74438501e-6, 3.74438501e-6, 4.10434935e-6] },
  },
  {
    telescope: 'Hubble', id: 'hubble-pandora', name: 'Pandora’s Cluster', category: 'Galaxy clusters',
    width: 8068, height: 8067, paired: 'webb-pandora', release: 'pandoras-cluster-abell-2744',
    credit: 'Hubble, VLT & Chandra · NASA, ESA, J. Merten, D. Coe (STScI)',
    file: hubble + '8068x8067.jpg', preview: hubble + '1000x1000.jpg', mb: 29,
    stops: [['Abell 2744', 'Compare the composite with Webb’s infrared image in Layers.', 3921, 3800, 1960]],
    sky: { pixel: [3921.11006, 4267.85806], center: [3.5875, -30.3966667],
      cd: [-1.38732323e-5, -1.96419839e-9, -1.96419839e-9, 1.38732323e-5] },
  },
];

export const fields = new Map(entries.map(entry => {
  const remote = Boolean(entry.source);
  return [entry.id, {
    ...entry, tiles: '/tiles/' + entry.id + '/', format: entry.format ?? (remote ? 'jpg' : 'jpeg'),
    tileSize: remote ? 256 : 512, overlap: remote ? 1 : 64,
    releaseUrl: 'https://science.nasa.gov/asset/' + entry.telescope.toLowerCase() + '/' + entry.release + '/',
  }];
}));

for (const field of featured) fields.set(field.id, field);

export function resolveField(id) {
  return fields.get(id) ?? decodeAtlas(id);
}
