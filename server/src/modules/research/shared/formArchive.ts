// Pinned public morphology example and its built-in source metadata.
export const formExample = '4370aa82-54de-463c-921b-d1b3bf1f88eb';
export const roadVintage = 2025;
export const formInputs = {
  mode: 'compute' as const,
  boundary: 'town',
  code: 'code',
  name: 'name',
  county: 'county',
  roads: 'osm',
  major: '',
  rasters: ['lc2018', 'lc2020', 'lc2023'],
  years: [2018, 2020, 2023],
  built: 7,
  excluded: [0, 10],
};
