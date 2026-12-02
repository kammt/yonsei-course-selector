/** Column catalogue of the results table (ids, labels, defaults). Rendering lives in ResultsTable. */
export interface ColumnInfo {
  id: string;
  label: string;
  /** Shown unless the user hides it. */
  defaultVisible: boolean;
  /** Width in px — the minimum width for columns that `grow`. */
  width: number;
  /** Share of the table's free width this column takes; columns without it keep their width. */
  grow?: number;
  canHide: boolean;
  align?: 'right' | 'center';
}

export const COLUMNS: ColumnInfo[] = [
  { id: 'actions', label: 'Plan', defaultVisible: true, width: 80, canHide: false },
  { id: 'code', label: 'Code', defaultVisible: true, width: 140, canHide: true },
  { id: 'name', label: 'Course', defaultVisible: true, width: 180, grow: 3, canHide: true },
  { id: 'credits', label: 'Credits', defaultVisible: true, width: 90, canHide: true, align: 'right' },
  { id: 'professor', label: 'Professor', defaultVisible: true, width: 110, grow: 1, canHide: true },
  { id: 'time', label: 'Time', defaultVisible: true, width: 152, canHide: true },
  { id: 'room', label: 'Room', defaultVisible: true, width: 84, grow: 0.7, canHide: true },
  { id: 'department', label: 'Department', defaultVisible: true, width: 130, grow: 2, canHide: true },
  { id: 'campus', label: 'Campus', defaultVisible: false, width: 150, canHide: true },
  { id: 'courseType', label: 'Course type', defaultVisible: false, width: 140, canHide: true },
  { id: 'grade', label: 'Grade', defaultVisible: false, width: 76, canHide: true },
  { id: 'language', label: 'Language', defaultVisible: false, width: 104, canHide: true },
  { id: 'exchange', label: 'Exchange', defaultVisible: false, width: 104, canHide: true },
  { id: 'evaluation', label: 'Evaluation', defaultVisible: false, width: 156, canHide: true },
  { id: 'delivery', label: 'Delivery', defaultVisible: false, width: 180, canHide: true },
  { id: 'session', label: 'Session', defaultVisible: false, width: 104, canHide: true },
  { id: 'notes', label: 'Notes', defaultVisible: false, width: 240, canHide: true },
  { id: 'cancelled', label: 'Cancelled', defaultVisible: false, width: 104, canHide: true },
];

export const DEFAULT_COLUMN_VISIBILITY: Record<string, boolean> = Object.fromEntries(
  COLUMNS.filter((c) => c.canHide).map((c) => [c.id, c.defaultVisible]),
);

export interface SortEntry {
  id: string;
  desc: boolean;
}
