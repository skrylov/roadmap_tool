const paths = {
  minimize: 'M4 11h12',
  restore: 'M7 6V3h10v10h-3M3 7h10v10H3z',
  close: 'm5 5 10 10M15 5 5 15',
  trash: 'M3 5h14M7 5V3h6v2M5 5l1 12h8l1-12M8 8v6m4-6v6',
  lock: 'M6 9V7a4 4 0 0 1 8 0v2M4 9h12v8H4zM10 12v2',
  copy: 'M7 6V3h10v10h-3M3 7h10v10H3z',
  share: 'M10 13V3m-4 4 4-4 4 4M5 10H3v7h14v-7h-2',
  access: 'M3 16v-1a4 4 0 0 1 4-4h3m-2-2a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm4 4h5v4h-5zM13 13v-1a1.5 1.5 0 0 1 3 0v1',
  external: 'M11 3h6v6m0-6-8 8m8 1v5H3V3h5',
  success: 'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-12 0 2.5 2.5L14 7',
};

export function EditorIcon({ name }: { name: keyof typeof paths }) {
  return <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>;
}
