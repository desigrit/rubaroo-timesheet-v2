function warmTeamCalendar() {
  const active = S.people.filter((p) => p.active && p.canOpen);
  let last = '';
  try {
    last = sessionStorage.getItem('rub-last-person.' + S.actor.id);
  } catch {}
  const likely = active.find((p) => p.id === last) || active[0];
  if (likely && document.visibilityState === 'visible')
    fetchMonth(likely.id, S.today.slice(0, 7)).catch(() => {});
}
function renderDirectory() {
  const active = S.people.filter((p) => p.active);
  const inactive = S.people.filter((p) => !p.active);
  warmTeamCalendar();
  const annual = (d) => (d ? longDate('2000-' + d, { day: 'numeric', month: 'long' }) : '');
  function table(people, label) {
    const headings = ['Team member', 'Supervisor', 'Mentor', 'Joined', 'Birthday', 'Anniversary'];
    const rows = people
      .map((p) => {
        const cells = [
          [p.supervisor],
          [p.mentor],
          [p.joined && longDate(p.joined)],
          [annual(p.birthday)],
          [annual(p.anniversary)]
        ];
        const profile = [p.position, p.workEmail]
          .filter(Boolean)
          .map((line) => `<small>${esc(line)}</small>`)
          .join('');
        const name = p.canOpen
          ? `<button class="textbtn" data-person="${esc(p.id)}">${esc(p.name)}</button>`
          : `<button type="button" class="directory-name" disabled>${esc(p.name)}</button>`;
        return `<tr role="row"><th role="rowheader" scope="row">${name}${profile}</th>${cells
          .map(
            ([value, extra], i) =>
              `<td role="cell" class="${value || extra ? '' : 'unspecified'}"><span class="directory-label" aria-hidden="true">${headings[i + 1]}</span><span>${esc(value || (extra ? '' : '–'))}${extra ? '<small>' + esc(extra) + '</small>' : ''}</span></td>`
          )
          .join('')}</tr>`;
      })
      .join('');
    return `<div class="surface team-table"><table class="simple directory" role="table" aria-label="${label}"><thead role="rowgroup"><tr role="row">${headings.map((h) => '<th scope="col">' + h + '</th>').join('')}</tr></thead><tbody role="rowgroup">${rows}</tbody></table></div>`;
  }
  const intro = S.actor.ownOnly
    ? S.actor.hasTimesheet
      ? 'Select your name to open your timesheet.'
      : 'Find your colleagues’ contact details.'
    : 'Open a colleague’s timesheet or find their team details.';
  $('#main').innerHTML =
    `<div class="team-page"><h1>Team</h1><p class="section-intro">${intro}</p>${table(active, 'Team directory')}${inactive.length ? '<details class="inactive-list"><summary>Inactive <span>' + inactive.length + '</span></summary>' + table(inactive, 'Inactive team members') + '</details>' : ''}</div>`;
}
