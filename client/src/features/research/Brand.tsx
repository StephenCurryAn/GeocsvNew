export function Brand() {
  return (
    <div className="rs-brand">
      <svg viewBox="0 0 40 40" aria-hidden="true" className="atlas-mark">
        <circle cx="20" cy="20" r="14.5" stroke="currentColor" fill="none" strokeWidth="1.35" />
        <path
          d="M20 0 23.8 16.2 40 20 23.8 23.8 20 40 16.2 23.8 0 20 16.2 16.2Z"
          fill="var(--panel)"
          stroke="currentColor"
          strokeWidth=".9"
        />
        <path
          fill="currentColor"
          d="M20 0 23.8 16.2 20 20 16.2 16.2ZM20 20 40 20 23.8 23.8ZM0 20H20L16.2 16.2ZM20 20V40L16.2 23.8Z"
        />
        <path fill="var(--rubric)" d="M20 0V20L16.2 16.2Z" />
      </svg>
      GeoCSV
    </div>
  );
}
