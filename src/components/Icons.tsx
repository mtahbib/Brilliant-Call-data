import type { ReactNode } from 'react';

const I = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);

export const Icon = {
  dashboard: () => <I><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></I>,
  trend: () => <I><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></I>,
  agents: () => <I><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5" /><circle cx="17.5" cy="9" r="2.5" /><path d="M17 14.5c2.4.2 4 1.8 4.5 4.5" /></I>,
  callback: () => <I><path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2" /><path d="M15 3v6h6" /><path d="M21 3l-6 6" /></I>,
  log: () => <I><path d="M8 6h13M8 12h13M8 18h13" /><circle cx="3.5" cy="6" r="1" /><circle cx="3.5" cy="12" r="1" /><circle cx="3.5" cy="18" r="1" /></I>,
  report: () => <I><path d="M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9z" /><path d="M14 3v6h6" /><path d="M8 17v-3M12 17v-6M16 17v-2" /></I>,
  recording: () => <I><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0014 0" /><path d="M12 18v3" /></I>,
  play: () => <I><path d="M7 5l12 7-12 7z" /></I>,
  data: () => <I><ellipse cx="12" cy="5.5" rx="8" ry="2.5" /><path d="M4 5.5v6c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5v-6" /><path d="M4 11.5v6c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5v-6" /></I>,
  doctor: () => <I><path d="M6 3v5a4 4 0 008 0V3" /><path d="M10 12v3a5 5 0 0010 0v-2" /><circle cx="20" cy="11" r="2" /></I>,
  upload: () => <I><path d="M12 16V4" /><path d="M7 9l5-5 5 5" /><path d="M4 16v3a2 2 0 002 2h12a2 2 0 002-2v-3" /></I>,
  download: () => <I><path d="M12 4v12" /><path d="M7 11l5 5 5-5" /><path d="M4 18v1a2 2 0 002 2h12a2 2 0 002-2v-1" /></I>,
  print: () => <I><path d="M6 9V3h12v6" /><rect x="3" y="9" width="18" height="8" rx="2" /><path d="M6 14h12v7H6z" /></I>,
  reset: () => <I><path d="M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8" /><path d="M3 3v5h5" /></I>,
  up: () => <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden><path d="M6 2l4 5H2z" fill="currentColor" /></svg>,
  down: () => <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden><path d="M6 10L2 5h8z" fill="currentColor" /></svg>,
};
