const PATHS = {
  outline: 'M2.5 4h11M2.5 8h11M2.5 12h7',
  enlarge: 'M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9',
  shrink: 'M13 7H9V3M9 7l4.5-4.5M3 9h4v4M7 9l-4.5 4.5',
  settings:
    'M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6M10 3a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM6 10a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z',
  chat: 'M2.5 3h11v8H7l-3 2.5V11H2.5z',
  send: 'M8 13V3M4 7l4-4 4 4',
  edit: 'M10.5 3 13 5.5 5.5 13H3v-2.5zM8.5 5 11 7.5',
  closed: 'M6 3.5 10.5 8 6 12.5',
  open: 'M3.5 6 8 10.5 12.5 6',
} as const;

/** Decoration beside a text or inside a control that has its own name. */
export function Icon({ name }: { readonly name: keyof typeof PATHS }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
