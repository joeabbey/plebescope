export const modes = {
  lenses: {
    name: 'Lenses', heading: 'Lens candidates', action: 'Scan for arcs',
    help: 'Looks for blue arcs around warm, bright galaxies. Results need visual review.',
    result: 'Candidate', score: 'Arc score', scan: 'Scanning image tiles for arcs…',
  },
  galaxies: {
    name: 'Galaxies', heading: 'Galaxy candidates', action: 'Find galaxies',
    help: 'Looks for extended sources. Compact galaxies and stars can be hard to distinguish.',
    result: 'Galaxy candidate', score: 'Source score', scan: 'Measuring extended sources…',
  },
  clusters: {
    name: 'Galaxy clusters', heading: 'Cluster candidates', action: 'Find clusters',
    help: 'Looks for overdensities of galaxies in the image. Physical membership requires distance measurements.',
    result: 'Cluster candidate', score: 'Overdensity score', scan: 'Measuring galaxy densities…',
  },
  mergers: {
    name: 'Galaxy mergers', heading: 'Merger candidates', action: 'Find mergers',
    help: 'Looks for close pairs with asymmetric light. Overlapping galaxies can look similar.',
    result: 'Merger candidate', score: 'Interaction score', scan: 'Looking for close, disturbed galaxy pairs…',
  },
  anomalies: {
    name: 'Anomalies', heading: 'Unusual sources', action: 'Find outliers',
    help: 'Ranks unusual size, asymmetry and surface brightness among extended sources. Needs at least eight sources.',
    result: 'Outlier', score: 'Outlier score', scan: 'Comparing source profiles…',
  },
  supernovae: {
    name: 'Supernovae', heading: 'Transient candidates', action: 'Compare epochs',
    help: 'Use aligned images of the same field, filter, and similar sharpness. Brightenings need follow-up to identify their cause.',
    result: 'Transient candidate', score: 'Residual score', scan: 'Comparing the two exposures…',
  },
};
