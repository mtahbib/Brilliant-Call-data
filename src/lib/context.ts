import type { Call, Dataset, Filters } from './types';
import type { Range } from './periods';

/** Everything a page needs, computed once in App. */
export interface Ctx {
  dataset: Dataset;
  calls: Call[]; // all calls, no filters
  scoped: Call[]; // non-date filters only (agent, operator, …): for trends across all months
  filtered: Call[]; // all filters incl. date range
  previous: Call[] | null; // same filters, comparison period
  range: Range;
  prevRange: Range | null;
  filters: Filters;
  setFilters: (f: Filters) => void;
  dataStart: number;
  dataEnd: number;
  compareLabel: string;
  options: { agents: string[]; operators: string[]; lines: string[] };
  onDataset: (d: Dataset | null) => void;
  go: (page: string) => void;
}
