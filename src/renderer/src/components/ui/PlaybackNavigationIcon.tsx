import './PlaybackNavigation.css'

export function PlaybackNavigationIcon({ control }: { control: 'follow' | 'jump' }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {control === 'follow' ? (
        <>
          <path d="M4 5h16M4 11h8M4 17h5" />
          <path d="m15 11 6 4-6 4z" />
        </>
      ) : (
        <>
          <circle cx="12" cy="12" r="7" />
          <path d="M12 2v5m0 10v5M2 12h5m10 0h5" />
          <circle cx="12" cy="12" r="1" />
        </>
      )}
    </svg>
  )
}
