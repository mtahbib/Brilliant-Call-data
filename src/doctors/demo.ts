import type { DoctorDay, DoctorStore } from './types';
import { DEFAULT_SETTINGS } from './types';

/**
 * SIMULATED data so the Doctors pages can be explored before real wallboard exports are added.
 * Names are deliberately fake ("Demo Doctor A" …). The UI shows a "Demo data" banner whenever this is loaded.
 */
const PERSONAS = [
  { name: 'Dr. Demo Doctor A', start: 9, hours: [7, 9.5], pause: 0.12, offEvery: 7, overloadChance: 0.15 },
  { name: 'Dr. Demo Doctor B', start: 14, hours: [8, 12], pause: 0.1, offEvery: 9, overloadChance: 0.45 }, // regularly over shift
  { name: 'Dr. Demo Doctor C', start: 21, hours: [6, 9], pause: 0.08, offEvery: 6, overloadChance: 0.2 }, // night shift
  { name: 'Dr. Demo Doctor D', start: 10, hours: [3, 6], pause: 0.38, offEvery: 3, overloadChance: 0 }, // part-time, long pauses
  { name: 'Dr. Demo Doctor E', start: 8, hours: [7, 8.5], pause: 0.1, offEvery: 7, overloadChance: 0.05 },
  { name: 'Dr. Demo Doctor F', start: 16, hours: [4, 7], pause: 0.15, offEvery: 4, overloadChance: 0.1, idle: true },
];

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export function demoStore(endDate = new Date(2026, 11, 25)): DoctorStore {
  const r = rng(42);
  const days: DoctorDay[] = [];
  PERSONAS.forEach((p, pi) => {
    for (let back = 60; back >= 0; back--) {
      const d = new Date(endDate);
      d.setDate(d.getDate() - back);
      if ((back + pi) % p.offEvery === 0) continue; // day off
      let hours = p.hours[0] + r() * (p.hours[1] - p.hours[0]);
      if (r() < p.overloadChance) hours += 2 + r() * 3;
      const loginSec = Math.round(hours * 3600);
      const pauseSec = Math.round(loginSec * p.pause * (0.6 + r() * 0.8));
      const workSec = loginSec - pauseSec;
      const startMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), p.start, Math.floor(r() * 50)).getTime();
      const idle = p.idle && r() < 0.25;
      const inAnswered = idle ? 0 : Math.round((workSec / 3600) * (0.8 + r() * 1.6));
      const outDialed = idle ? 0 : Math.round((workSec / 3600) * r());
      const outAnswered = Math.round(outDialed * 0.55);
      const inTalkSec = inAnswered * Math.round(180 + r() * 200);
      const outTalkSec = outAnswered * Math.round(90 + r() * 120);
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const id = p.name.toLowerCase().replace(/^dr\.\s*/, '');
      days.push({
        key: `${id}|${day}`, doctorId: id, name: p.name, day, rangeDays: 1,
        loginSec, workSec, pauseSec, talkSec: inTalkSec + outTalkSec, inAnswered, inTalkSec, outDialed, outAnswered, outTalkSec,
        firstLogin: startMs, lastLogout: startMs + loginSec * 1000,
      });
    }
  });
  return {
    days,
    profiles: {
      'demo doctor b': { specialization: 'General Practitioner', qualifications: 'MBBS', extras: { '2026-12': { campaignHours: 8 } } },
      'demo doctor d': { rate: 125, shiftHours: 6, qualifications: 'MBBS, FCPS Part 1' },
      'demo doctor c': { specialization: 'Medicine', qualifications: 'MBBS' },
    },
    settings: DEFAULT_SETTINGS,
    files: [],
    demo: true,
  };
}
