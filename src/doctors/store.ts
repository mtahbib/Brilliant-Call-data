import { get, set } from 'idb-keyval';
import { DEFAULT_SETTINGS, type DoctorDay, type DoctorStore } from './types';

// Separate from the call-report data. Stays in this browser only (doctor hours and pay are private).
const KEY = 'bca-doctors-v1';

export async function loadDoctors(): Promise<DoctorStore> {
  const d = await get<DoctorStore>(KEY);
  return d ? { ...d, settings: { ...DEFAULT_SETTINGS, ...d.settings } } : { days: [], profiles: {}, settings: DEFAULT_SETTINGS, files: [] };
}

export const saveDoctors = (d: DoctorStore) => set(KEY, d);

/**
 * Merge a live sync. Every day in [from, to] is replaced by what the wallboard returned for it
 * (so a doctor removed from a day disappears too). Demo data is dropped on the first live sync.
 */
export function mergeLive(store: DoctorStore, from: string, to: string, rows: DoctorDay[]): DoctorStore {
  const kept = store.demo ? [] : store.days.filter((d) => d.day < from || d.day > to);
  return { ...store, demo: false, profiles: store.demo ? {} : store.profiles, days: [...kept, ...rows], lastSync: Date.now() };
}
