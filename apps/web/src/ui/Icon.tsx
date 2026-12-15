const paths = {
  overview: 'M3 20h18M6 16v-4m6 4V8m6 8V4',
  analysis: 'M20 11.5a8 8 0 0 1-8.5 8 10 10 0 0 1-3.4-.6L3 21l1.6-5.1A8.4 8.4 0 1 1 20 11.5Z',
  examples: 'M12 6Q8 3 3 4v14q5-1 9 2 4-3 9-2V4q-5-1-9 2v14',
  system: 'M1 12h5L10 2l5 20 3-10h5',
  preview: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  list: 'M3 5h.5M7 5h14M3 12h.5M7 12h14M3 19h.5M7 19h14',
  star: 'M12 1.5l3.2 7.3 7.3 3.2-7.3 3.2L12 22.5l-3.2-7.3L1.5 12l7.3-3.2z',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19m0-14-1.4 1.4M6.4 17.6 5 19M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0',
  moon: 'M21 14A9 9 0 0 1 10 3a9.1 9.1 0 1 0 11 11Z',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v6m0-10v.5',
  warning: 'M12 3 2 20h20zM12 10v4m0 2v.5',
  error: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 9l6 6m-6 0 6-6',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  close: 'M6 6l12 12M6 18 18 6',
  plus: 'M4 12h16M12 4v16',
};

export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export function BrandMark() {
  return <svg aria-hidden="true" width="26" height="36" viewBox="0 0 26 36">
    <path fill="#4845CC" d="M1 12 9 16v19l-8-4z" />
    <path fill="#8482FF" d="M1 12 25 1v8L9 16z" />
    <path fill="#ACAAFF" d="M9 21 21 15v8L9 29z" />
    <path fill="#6461FA" d="M9 27 25 20v8L9 35z" />
  </svg>;
}
