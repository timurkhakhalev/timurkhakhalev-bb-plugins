/** bb has no built-in GIF glyph; registered as an app icon in app.tsx. */
export const GIF_ICON_NAME = "gif-reactions-gif";

export function GifIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="2.5" y="4.5" width="19" height="15" rx="4" />
      <path d="M10 10.2A2.1 2.1 0 0 0 6.2 11.3v1.4a2 2 0 0 0 3.9.6V12.4H8.6M13 9.2v5.6M16 14.8V9.2h2.6M16 12.1h2.1" />
    </svg>
  );
}
