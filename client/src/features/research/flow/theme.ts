import { Database, Filter, Grid2X2, ScanLine } from 'lucide-react';
import { tag, type Step, type Graph } from './model';
export const glyph = { source: Database, filter: Filter, pivot: Grid2X2, diagnosis: ScanLine };
const colors = { source: '#0da79b', filter: '#e48a31', pivot: '#427bfa', diagnosis: '#158987' };
export const hue = (step: Step, g: Graph) =>
  step.kind === 'pivot' && tag(step, g) === 'B'
    ? '#13979d'
    : step.kind === 'diagnosis'
      ? '#df8b28'
      : colors[step.kind];
