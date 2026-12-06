// A single 24-unit grid and stroke weight keeps small toolbar and navigation icons aligned.
const iconPaths = {
  home: '<path d="m2.5 10 9.5-7.5 9.5 7.5M5 9v11h5m4 0h5V9"/><path data-cue="ink" pathLength="1" d="M10 20v-6h4v6"/>',
  sheet:
    '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/><path data-cue="ink" pathLength="1" d="M8 14h3m3 0h2"/><path data-cue="ink" data-delay="45" pathLength="1" d="M8 17h3"/>',
  team: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2"/><path data-cue="gather" d="M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v2"/>',
  dashboard:
    '<path d="M3 3v17h18"/><path data-cue="ink" pathLength="1" d="M7 16v-5"/><path data-cue="ink" data-delay="35" pathLength="1" d="M12 16V7"/><path data-cue="ink" data-delay="70" pathLength="1" d="M17 16v-7"/>',
  instructions:
    '<path d="M12 5.6C9 3.7 6.3 3.5 3 4.5v14.8c3.5-.9 6.3-.5 9 1.2z"/><path data-cue="page" d="M12 5.6c3-1.9 5.7-2.1 9-1.1v14.8c-3.5-.9-6.3-.5-9 1.2"/>',
  admin:
    '<rect x="3" y="7" width="18" height="13" rx="2"/><path data-cue="handle" d="M8 7V5c0-1 .7-2 2-2h4c1.3 0 2 .9 2 2v2"/><path d="M3 12c5 3 13 3 18 0m-9 1v3"/>',
  settings:
    '<g data-cue="gear"><path d="m10.1 2.8-.5 2a8 8 0 0 0-1.4.8l-2-.6-1.9 3.2 1.5 1.5a7 7 0 0 0 0 1.7l-1.5 1.5 1.9 3.2 2-.6a8 8 0 0 0 1.4.8l.5 2h3.8l.5-2a8 8 0 0 0 1.4-.8l2 .6 1.9-3.2-1.5-1.5a7 7 0 0 0 0-1.7l1.5-1.5L17.8 5l-2 .6a8 8 0 0 0-1.4-.8l-.5-2z" transform="translate(0 1.3)"/></g><circle cx="12" cy="12" r="3.1"/>',
  newSheet: '<path d="M13 3H5v18h14v-9M13 3v5h5m-3-5 5 5M8 12h8m-8 4h8m-5-4v7"/>',
  export:
    '<path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-6M13 3v5h5m-5-5 5 5M8 12h4m-4 3h2"/><path data-cue="download" d="M16 11v6m-3-3 3 3 3-3"/>',
  prev: '<path d="m14 6-6 6 6 6"/>',
  next: '<path d="m10 6 6 6-6 6"/>',
  today:
    '<rect x="3.5" y="5" width="17" height="16" rx="2"/><path d="M7.5 3v4m9-4v4M4 10h16"/><circle cx="12" cy="15.5" r="1.8" fill="currentColor" stroke="none"/>',
  day: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8m-8 4h8m-8 4h5"/>',
  system:
    '<rect x="2.5" y="4" width="19" height="13" rx="1.8"/><path d="M12 17v3m-4 1h8"/><path data-cue="scan" opacity="0" d="M6 7.5h12"/>',
  light:
    '<circle data-cue="sun" cx="12" cy="12" r="4"/><path data-cue="rays" d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  dark: '<path data-cue="moon" d="M20.5 15a8.9 8.9 0 0 1-11.5-11.5A9 9 0 1 0 20.5 15Z"/><path data-cue="star" opacity="0" fill="currentColor" stroke="none" d="m17 2.2 1.1 3.1 3.1 1.1-3.1 1.1-1.1 3.1-1.1-3.1-3.1-1.1 3.1-1.1z"/>',
  check: '<path data-cue="ink" pathLength="1" d="m4.5 12 4.7 4.7L19.5 6.8"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6.5v6l3.5 2"/>',
  leaf: '<path d="M4 18c-1-8 4-13 16-14 1 12-4 17-11 15M4 21l11-11"/>',
  credit:
    '<rect x="3" y="9" width="13" height="11" rx="2"/><path d="M7 9V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v8m-15 0h6m-3-3v6"/>'
};
function uiIcon(name) {
  return (
    '<svg class="ui-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    iconPaths[name] +
    '</svg>'
  );
}
