/** One row of the wallboard "Daily Report": one doctor on one day. */
export interface DoctorDay {
  key: string; // doctorId|day (later uploads of the same day replace earlier ones)
  doctorId: string; // normalised wallboard name, e.g. "example doctor"
  name: string; // name as shown by the wallboard, e.g. "Dr. Example Doctor"
  day: string; // YYYY-MM-DD (start of the report range)
  rangeDays: number; // 1 for a single-day export; >1 means the row is a multi-day total
  loginSec: number;
  workSec: number;
  pauseSec: number;
  talkSec: number;
  inAnswered: number;
  inTalkSec: number;
  outDialed: number;
  outAnswered: number;
  outTalkSec: number;
  firstLogin: number | null; // epoch ms
  lastLogout: number | null; // epoch ms, null while still logged in
}

export interface CycleExtras {
  campaignHours?: number;
  deduction?: number;
  adjustHours?: number; // + or − countable hours, e.g. a manual correction
}

/** Editable per-doctor details (everything optional; settings supply defaults). */
export interface DoctorProfile {
  displayName?: string;
  bmdc?: string;
  qualifications?: string;
  specialization?: string;
  rate?: number; // ৳ per countable hour
  shiftHours?: number; // scheduled hours per day
  email?: string;
  paymentMethod?: string; // e.g. "Bank Account", "bKash"
  accountDetails?: string; // free text, multi-line (bank, branch, routing…)
  /** per pay cycle id ("2026-12"), added by hand: campaign/training hours, deductions, ± hour corrections */
  extras?: Record<string, CycleExtras>;
}

export interface DoctorSettings {
  cycleEndDay: number; // pay cycle runs (endDay+1) → endDay of the next month
  defaultRate: number;
  campaignRate: number;
  shiftHours: number; // default scheduled hours per day
  breakPaid: boolean;
  maxPaidBreakPct: number; // break counted as paid up to this % of login time (100 = no cap)
  overloadPolicy: 'pay' | 'cap'; // pay hours beyond the shift, or cap countable hours at the shift length
  longDayHours: number; // flag a day longer than this
  minRestHours: number; // flag a gap between shifts shorter than this
  highPausePct: number; // flag a day where pause ≥ this % of login
  idleHours: number; // flag ≥ this many work hours with no calls handled
  roundCountable: 'hour' | 'minute'; // pay on whole hours (like the payroll sheet) or to the minute
}

export const DEFAULT_SETTINGS: DoctorSettings = {
  cycleEndDay: 25,
  defaultRate: 150,
  campaignRate: 150,
  shiftHours: 8,
  breakPaid: true,
  maxPaidBreakPct: 100,
  overloadPolicy: 'pay',
  longDayHours: 10,
  minRestHours: 8,
  highPausePct: 30,
  idleHours: 2,
  roundCountable: 'hour',
};

export interface DoctorStore {
  days: DoctorDay[];
  profiles: Record<string, DoctorProfile>;
  settings: DoctorSettings;
  files: { name: string; rows: number; addedAt: number }[];
  demo?: boolean;
  lastSync?: number;
}
