/**
 * Cohesive authored 1.5px-stroke SVG icon set (zero unicode/emoji UI icons).
 */
export type StudioIconName =
  | "bot"
  | "phone"
  | "shield"
  | "star"
  | "send"
  | "check"
  | "alert"
  | "lock"
  | "refresh"
  | "code"
  | "wire"
  | "sun"
  | "moon"
  | "copy"
  | "download"
  | "external"
  | "broadcast"
  | "cart"
  | "calendar"
  | "headset"
  | "arrowLeft";

const PATHS: Record<StudioIconName, string> = {
  bot: `<rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4M9 12h.01M15 12h.01M9.5 15.5h5"/>`,
  phone: `<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10 5.5h4M11 18.5h2"/>`,
  shield: `<path d="M12 3l7 3v5.5c0 4.6-3 7.9-7 9.5-4-1.6-7-4.9-7-9.5V6l7-3z"/><path d="M9.2 12.2l1.9 1.9 3.8-3.8"/>`,
  star: `<path d="M12 3.2l2.6 5.3 5.9.8-4.2 4.1 1 5.8L12 16.5l-5.3 2.7 1-5.8-4.2-4.1 5.9-.8L12 3.2z"/>`,
  send: `<path d="M3.5 11.6L20.5 4.5l-4.2 15-4.7-4.4-3.1 2.7v-4.3l9.2-6.6-10.3 5.7-3.9-1z"/>`,
  check: `<path d="M5 12.5l4.5 4.5L19 7.5"/>`,
  alert: `<path d="M12 4L2.8 19.5h18.4L12 4z"/><path d="M12 9.5v4.5M12 17h.01"/>`,
  lock: `<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 018 0v3"/>`,
  refresh: `<path d="M20 11a8 8 0 10-2.1 5.4"/><path d="M20 6v5h-5"/>`,
  code: `<path d="M8.5 8L4 12l4.5 4M15.5 8L20 12l-4.5 4M13.5 5.5l-3 13"/>`,
  wire: `<path d="M3 12h4l2.2-5 3.6 10 2.2-5H21"/>`,
  sun: `<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/>`,
  moon: `<path d="M19.5 14.5A7.5 7.5 0 019.5 4.5a7.5 7.5 0 1010 10z"/>`,
  copy: `<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7.5a2 2 0 002 2h2.5"/>`,
  download: `<path d="M12 4v11M7.5 10.8L12 15.3l4.5-4.5M4.5 19.5h15"/>`,
  external: `<path d="M14 4.5h5.5V10M19.2 4.8L10.5 13.5M16 13.5v4a2 2 0 01-2 2H6.5a2 2 0 01-2-2V10a2 2 0 012-2h4"/>`,
  broadcast: `<path d="M4.5 10.5v3a2 2 0 002 2h2.2l5.8 3.5V5L8.7 8.5H6.5a2 2 0 00-2 2z"/><path d="M17.5 9a4.2 4.2 0 010 6M19.8 6.8a7.4 7.4 0 010 10.4"/>`,
  cart: `<path d="M3.5 4.5h2.2l1.9 9.5h9.8l2-6.5H6.6"/><circle cx="9.2" cy="18.2" r="1.4"/><circle cx="16.4" cy="18.2" r="1.4"/>`,
  calendar: `<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M8 3v4M16 3v4M3.5 9.5h17"/>`,
  headset: `<path d="M5 13v-1a7 7 0 0114 0v1"/><rect x="3.5" y="12.5" width="3.5" height="5.5" rx="1.2"/><rect x="17" y="12.5" width="3.5" height="5.5" rx="1.2"/><path d="M18.5 18v1a2 2 0 01-2 2H13"/>`,
  arrowLeft: `<path d="M19 12H5M10.5 6.5L5 12l5.5 5.5"/>`,
};

export function iconSvg(name: StudioIconName, size = 16): string {
  return `<svg class="studio-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
}
