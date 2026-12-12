// The server accepts only these survey keys. Clients never supply a service URL.
function survey(telescope, label, hips, path) {
  return { telescope, label, hips: 'CDS/P/' + hips, url: 'https://alasky.cds.unistra.fr/' + path };
}

export const surveys = {
  dss: survey('DSS2', 'DSS2 · Optical', 'DSS2/color', 'DSS/DSSColor'),
  mass: survey('2MASS', '2MASS · Near-infrared', '2MASS/color', '2MASS/Color'),
  wise: survey('AllWISE', 'AllWISE · Infrared', 'allWISE/color', 'AllWISE/RGB-W4-W2-W1'),
  galex: survey('GALEX', 'GALEX · Ultraviolet', 'GALEXGR6/AIS/color', 'GALEX/GR6-03-2014/AIS-Color'),
  ring: survey('Euclid', 'Euclid · Einstein ring', 'Euclid/NGC6505-Einstein-Ring', 'Euclid/CDS_P_Euclid_NGC6505-Einstein-Ring'),
  ero: survey('Euclid', 'Euclid · Early observations', 'Euclid/ERO/color', 'Euclid/ERO/CDS_P_Euclid_ERO_color'),
  q1: survey('Euclid', 'Euclid · Q1', 'Euclid/Q1/color', 'Euclid/Q1/CDS_P_Euclid_Q1_color'),
  cosmos: survey('Webb', 'Webb · COSMOS-Web', 'COSMOS-Web/DR1/NIRCam/color', 'COSMOS-Web/CDS_P_COSMOS-Web_DR1_NIRCam_color'),
  phat: survey('Hubble', 'Hubble · Andromeda PHAT', 'HST/PHAT/color', 'PHAT/color'),
  rubin: survey('Rubin', 'Rubin · First Look', 'Rubin/FirstLook', 'Rubin/CDS_P_Rubin_FirstLook'),
  wheel: survey('Webb', 'Webb · Cartwheel', 'JWST/Cartwheel/NIRCam-MIRI', 'JWST/CDS_P_JWST_Cartwheel_NIRCam-MIRI'),
  pan: survey('Pan-STARRS', 'Pan-STARRS · DR1', 'PanSTARRS/DR1/color-i-r-g', 'Pan-STARRS/DR1/color-i-r-g'),
  hst: survey('Hubble', 'Hubble · Color', 'HST/color', 'HST-hips/color'),
  webb: survey('Webb', 'Webb · Outreach', 'JWST/EPO', 'JWST-outreach/CDS_P_JWST_EPO'),
  group: survey('Webb', 'Webb · Stephan’s Quintet', 'JWST/Stephans-Quintet/NIRCam-MIRI', 'JWST/CDS_P_JWST_Stephans-Quintet_NIRCam-MIRI'),
  legacy: survey('DESI Legacy', 'DESI Legacy · DR10', 'DESI-Legacy-Surveys/DR10/color', 'DESI-legacy-surveys/DR10/CDS_P_DESI-Legacy-Surveys_DR10_color'),
  southern: survey('Webb', 'Webb · Southern Ring', 'JWST/Southern-Ring-Nebula/NIRCam', 'JWST/CDS_P_JWST_Southern-Ring-Nebula_NIRCam'),
};

// Name, collection, survey, ICRS center, square width in degrees, aliases.
const targets = [
  ['NGC 6505 · Einstein ring', 'Lensing', 'ring', 267.78109, 65.53079, 0.015],
  ['Abell 2390', 'Lensing', 'ero', 328.404, 17.695, 0.12],
  ['Perseus Cluster', 'Galaxy clusters', 'ero', 49.951, 41.512, 0.2],
  ['Deep Field North', 'Deep fields', 'q1', 269.73, 66.02, 0.3],
  ['COSMOS-Web', 'Deep fields', 'cosmos', 150.119, 2.206, 0.06],
  ['Andromeda · PHAT', 'Galaxies', 'phat', 10.88, 41.35, 0.2, 'M31 NGC 224'],
  ['Lagoon Nebula', 'Nebulae', 'rubin', 270.9, -24.38, 0.4, 'M8'],
  ['Cartwheel Galaxy', 'Galaxies', 'wheel', 9.42, -33.712, 0.04],
  ['Whirlpool Galaxy', 'Galaxies', 'pan', 202.47, 47.19, 0.08, 'M51 NGC 5194'],
  ['MACS J0416', 'Lensing', 'hst', 64.04, -24.07, 0.03],
  ['Abell 370', 'Lensing', 'hst', 39.97, -1.577, 0.03],
  ['MACS J0416', 'Lensing', 'webb', 64.04, -24.07, 0.03],
  ['El Gordo', 'Lensing', 'webb', 15.74, -49.25, 0.03],
  ['Stephan’s Quintet', 'Galaxies', 'group', 339, 33.96, 0.03],
  ['MACS J0717', 'Lensing', 'hst', 109.39, 37.746, 0.04],
  ['MACS J1149', 'Lensing', 'hst', 177.398, 22.399, 0.04],
  ['Abell S1063', 'Lensing', 'hst', 342.184, -44.531, 0.04],
  ['Hubble Ultra Deep Field', 'Deep fields', 'hst', 53.16, -27.785, 0.04, 'HUDF'],
  ['Sombrero Galaxy', 'Galaxies', 'legacy', 189.9976, -11.623, 0.25, 'M104'],
  ['Trifid Nebula', 'Nebulae', 'rubin', 270.66, -23.03, 0.45, 'M20'],
  ['Virgo · M49', 'Galaxies', 'rubin', 187.444, 8.0, 0.5],
  ['Southern Ring Nebula', 'Nebulae', 'southern', 151.756, -40.437, 0.024, 'NGC 3132'],
  ['Horsehead Nebula', 'Nebulae', 'ero', 85.25, -2.45, 0.42],
  ['NGC 6744', 'Galaxies', 'ero', 287.443, -63.858, 0.48],
  ['Pinwheel Galaxy', 'Galaxies', 'pan', 210.802, 54.349, 0.54, 'M101'],
  ['M87', 'Galaxies', 'legacy', 187.706, 12.391, 0.26, 'Virgo A NGC 4486'],
  ['Andromeda Galaxy', 'Galaxies', 'dss', 10.6847, 41.269, 3.6, 'M31 NGC 224'],
  ['Triangulum Galaxy', 'Galaxies', 'pan', 23.462, 30.66, 1.1, 'M33'],
  ['Bode’s Galaxy', 'Galaxies', 'pan', 148.888, 69.065, 0.5, 'M81'],
  ['Cigar Galaxy', 'Galaxies', 'pan', 148.969, 69.679, 0.23, 'M82'],
  ['Black Eye Galaxy', 'Galaxies', 'pan', 194.182, 21.683, 0.2, 'M64'],
  ['Sunflower Galaxy', 'Galaxies', 'pan', 198.956, 42.029, 0.25, 'M63'],
  ['Sculptor Galaxy', 'Galaxies', 'dss', 11.888, -25.288, 0.65, 'NGC 253'],
  ['Centaurus A', 'Galaxies', 'dss', 201.365, -43.019, 0.6, 'NGC 5128'],
  ['Crab Nebula', 'Nebulae', 'pan', 83.633, 22.015, 0.15, 'M1'],
  ['Ring Nebula', 'Nebulae', 'pan', 283.396, 33.029, 0.06, 'M57'],
  ['Dumbbell Nebula', 'Nebulae', 'pan', 299.901, 22.721, 0.2, 'M27'],
  ['Helix Nebula', 'Nebulae', 'dss', 337.41, -20.837, 0.55, 'NGC 7293'],
  ['Eagle Nebula', 'Nebulae', 'wise', 274.7, -13.81, 1.4, 'M16'],
  ['Orion’s Sword', 'Nebulae', 'mass', 83.82, -5.39, 1.7, 'M42'],
  ['Rosette Nebula', 'Nebulae', 'wise', 97.98, 4.95, 2.2, 'NGC 2237'],
  ['North America Nebula', 'Nebulae', 'wise', 314, 44.5, 3.8, 'NGC 7000'],
  ['Pleiades', 'Star clusters', 'dss', 56.75, 24.12, 2.4, 'M45'],
  ['Hercules Cluster', 'Star clusters', 'dss', 250.422, 36.46, 0.45, 'M13'],
  ['Omega Centauri', 'Star clusters', 'mass', 201.697, -47.479, 0.9, 'NGC 5139'],
  ['47 Tucanae', 'Star clusters', 'dss', 6.024, -72.081, 0.85, 'NGC 104'],
  ['Double Cluster', 'Star clusters', 'dss', 35.55, 57.13, 1.3, 'NGC 869 NGC 884'],
  ['Coma Cluster', 'Galaxy clusters', 'pan', 194.95, 27.98, 0.6, 'Abell 1656'],
  ['Fornax Cluster', 'Galaxy clusters', 'dss', 54.62, -35.45, 1.7, 'Abell S373'],
  ['Small Magellanic Cloud', 'Galaxies', 'mass', 13.19, -72.83, 5, 'SMC'],
];

export function atlasField(key, ra, dec, width) {
  if (!Object.hasOwn(surveys, key) || !(ra >= 0 && ra < 360 && Math.abs(dec) <= 90 &&
    width >= 0.001 && width <= 60)) return;
  const units = 1e6;
  const x = Math.round(ra * units) % (360 * units);
  const y = Math.round((dec + 90) * units);
  const z = Math.round(width * units);
  const id = ['atlas', key, x, y, z].join('-');
  const fov = z / units;
  const size = 2048;
  const scale = Math.tan(fov * Math.PI / 360) * 360 / Math.PI / size;
  const center = [x / units, y / units - 90];
  const { telescope, label, url } = surveys[key];
  const name = center.map(n => n.toFixed(5) + '°').join(', ');
  return {
    id, name, telescope, fov, atlas: key, category: 'Sky Atlas',
    credit: label + ' · CDS HiPS2FITS' + (key === 'q1' ? ' · ESA/Euclid · CC BY-NC 3.0 IGO' : ''),
    releaseUrl: url + '/properties', width: size, height: size, tileSize: size, overlap: 0,
    format: 'jpg', tiles: '/tiles/' + id + '/',
    sky: { center, pixel: [(size + 1) / 2, (size + 1) / 2], cd: [-scale, 0, 0, scale] },
  };
}

export function decodeAtlas(id) {
  const match = /^atlas-([a-z0-9]+)-(\d{1,9})-(\d{1,9})-(\d{1,8})$/.exec(id);
  if (!match) return;
  const field = atlasField(match[1], match[2] / 1e6, match[3] / 1e6 - 90, match[4] / 1e6);
  if (field?.id === id) return field;
}

export const featured = targets.map(([name, category, key, ra, dec, fov, aliases = '']) => ({
  ...atlasField(key, ra, dec, fov), name, category, aliases,
  stops: [[name, 'Compare surveys in Layers or inspect the center for catalog matches.', 1024, 1024, 880]],
}));
