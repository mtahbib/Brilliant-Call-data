/** One raw row from the uploaded CDR file, normalised. */
export type LegKind = 'inbound' | 'ivr' | 'network' | 'internal' | 'outbound' | 'other';

export interface CdrRow {
  key: string; // dedupe key
  account: string;
  from: string;
  to: string;
  country: string;
  description: string;
  huntGroup: string;
  start: number; // epoch ms (local time)
  end: number;
  durationSec: number;
  amount: number;
  kind: LegKind;
  simple?: boolean; // from a one-row-per-call export (no call-type column): direction comes from From/To
  /** Brilliant API record id (live data only), used to fetch the recording */
  xdr?: string;
  /** the API listed a recording_url for this leg */
  hasRecording?: boolean;
}

export type InboundStatus = 'answered' | 'missed';
export type CallbackState = 'called-back' | 'returned' | 'pending';

/** A logical call, reconstructed from one or more legs. */
export interface Call {
  id: string;
  direction: 'inbound' | 'outbound';
  start: number;
  end: number;
  /** customer phone (caller for inbound, destination for outbound) */
  customer: string;
  customerKey: string; // last 10 digits, used to match people across calls
  line: string; // account / DID the call came in on or went out from
  agent: string; // display label, "" if none
  operator: string;
  country: string;
  durationSec: number; // total leg duration (IVR + talk for inbound)
  talkSec: number; // time actually spoken with an agent / callee
  amount: number;
  connected: boolean; // inbound: answered by agent; outbound: callee picked up
  /** API record ids that may hold this call's recording, answering leg first (live data only) */
  recXdrs?: string[];
  /** outbound only: returning a missed inbound call, or a fresh call we started */
  outType?: 'callback' | 'new';
  callback?: { state: CallbackState; delayMin?: number };
}

export interface Dataset {
  rows: CdrRow[];
  files: { name: string; rows: number; added: number; addedAt: number }[];
  updatedAt: number;
  /** Live call records from the Brilliant CDR API (via our server). */
  live?: LiveSync;
}

export interface LiveSync {
  format?: number; // LIVE_FORMAT the rows were loaded with (older → reloaded once)
  historyMonths: number; // how far back to load: this month + (n-1) previous months
  syncedFrom: string; // YYYY-MM-DD, first day loaded from the API
  syncedTo: string; // YYYY-MM-DD, last day loaded (today at the last sync)
  lastSync: number; // epoch ms
  warnings?: string[];
}

export interface Filters {
  from: number | null; // epoch ms inclusive
  to: number | null; // epoch ms exclusive
  preset: string;
  direction: 'all' | 'inbound' | 'outbound' | 'callback' | 'new';
  agent: string; // '' = all
  operator: string;
  line: string;
  status: 'all' | 'connected' | 'not-connected';
}
