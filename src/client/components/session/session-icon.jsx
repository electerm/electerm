// One optical grid for the session toolbar. Keep the small stroke details
// inside the same 16px drawing area, independent of the button hit target.
const paths = {
  follow: 'M8 12l4-4M7.5 6.5l2.3-2.3a4.24 4.24 0 0 1 6 6l-2.3 2.3M12.5 13.5l-2.3 2.3a4.24 4.24 0 0 1-6-6l2.3-2.3',
  pulse: 'M2 10h4l2.4-6.5 3.3 13 2.4-6.5H18',
  broadcast: 'M5 3.5a8.2 8.2 0 0 0 0 13m10-13a8.2 8.2 0 0 1 0 13M7 7a4.3 4.3 0 0 0 0 6m6-6a4.3 4.3 0 0 1 0 6M10 9.2a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6',
  tunnel: 'M2.5 6.5H17l-3.5-3.4M17.5 13.5H3l3.5 3.4',
  settings: 'M2.5 6H6m4 0h7.5M2.5 14H10m4 0h3.5M6 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0m4 8a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  fullscreen: 'M3 8V3h5m4 0h5v5m0 4v5h-5m-4 0H3v-5',
  search: 'M14.5 8.75a5.75 5.75 0 1 1-11.5 0 5.75 5.75 0 1 1 11.5 0zm-1.6 4.15 4.4 4.4',
  serial: 'M5 3v6m0 4v4m5-14v2m0 4v8m5-14v7m0 4v3M3 9h4v4H3zM8 5h4v4H8zm5 5h4v4h-4z',
  exit: 'M9 3H3v14h6m-1-7h10m-4-4 4 4-4 4',
  plus: 'M3 10h14M10 3v14',
  minus: 'M3 10h14',
  menu: 'M3 5h14M3 10h14M3 15h14'
}

export default function SessionIcon ({ name }) {
  return (
    <svg
      aria-hidden='true' className='session-glyph' width='20' height='20' viewBox='0 0 20 20'
      fill='none' stroke='currentColor' strokeWidth='1.6' strokeLinecap='round' strokeLinejoin='round'
    >
      <path d={paths[name]} />
    </svg>
  )
}
