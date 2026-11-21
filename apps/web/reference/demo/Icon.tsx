import type { CSSProperties } from "react";
const paths: Record<string, string> = {
  sparkle: "m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  chat: "M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6A8.4 8.4 0 0 1 12.5 3h.5a8.5 8.5 0 0 1 8 8v.5Z",
  clock: "M12 8v4l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  monitor: "M3 4h18v12H3z M8 21h8 M12 16v5",
  book: "M12 5c-3-2-6-2-9-1v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-3-1-6-1-9 1Zm0 0v15",
  settings: "M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3Z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  plus: "M12 5v14 M5 12h14",
  search: "m21 21-5-5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z",
  chevron: "m9 5 7 7-7 7",
  down: "m6 9 6 6 6-6",
  folder: "M3 7V4h6l2 3h10v13H3V7Z",
  arrow: "M12 19V5 m-6 6 6-6 6 6",
  check: "m5 12 4 4L19 6",
  close: "m6 6 12 12 M6 18 18 6",
  panel: "M3 4h18v16H3z M15 4v16",
  columns: "M3 4h18v16H3z M9 4v16 M15 4v16",
  terminal: "m4 7 5 5-5 5 M12 17h8",
  file: "M14 2H4v20h16V8l-6-6Z M14 2v6h6 M8 13h8 M8 17h5",
  git: "M6 3v12c0 3 3 4 6 4h4 M18 3v7c0 3-3 4-6 4H6 M8 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z M20 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  globe: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z M3 12h18 M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z",
  play: "m8 4 12 8-12 8V4Z",
  pause: "M8 5v14 M16 5v14",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4",
  moon: "M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z",
  sun: "M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  link: "m10 13 4-4 M8 16l-2 2a3 3 0 0 1-4-4l5-5a3 3 0 0 1 4 0 M13 7l2-2a3 3 0 0 1 4 4l-5 5a3 3 0 0 1-4 0",
  refresh: "M20 7v5h-5 M4 17v-5h5 M5 8a8 8 0 0 1 13-3l2 3 M19 16a8 8 0 0 1-13 3l-2-3",
  users:
    "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z M16 3a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-4",
  more: "M5 12h.01 M12 12h.01 M19 12h.01",
  attach: "m21 11-9 9a6 6 0 0 1-8-8l10-10a4 4 0 0 1 6 6L10 18a2 2 0 0 1-3-3l9-9",
  send: "m22 2-7 20-4-9L2 9l20-7Z M22 2 11 13",
  expand: "M14 3h7v7 M21 3l-9 9 M10 21H3v-7",
  shield: "m12 2 9 4v6c0 6-9 10-9 10S3 18 3 12V6l9-4Z m-4 10 3 3 5-6",
  logout: "M9 3H3v18h6 M9 12h12 m-5-5 5 5-5 5",
  hash: "M4 9h16 M3 15h16 M10 3 6 21 M18 3l-4 18",
  activity: "M2 12h4l3-8 6 16 3-8h4",
  archive: "M3 3h18v5H3z M5 8v13h14V8 M10 12h4",
  code: "m8 6-6 6 6 6 M16 6l6 6-6 6",
  stop: "M5 5h14v14H5z",
  menu: "M4 6h16 M4 12h16 M4 18h16",
};
export function Icon({ name, size = 18, style }: { name: string; size?: number; style?: CSSProperties }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
    >
      <path d={paths[name] ?? paths.sparkle} />
    </svg>
  );
}
