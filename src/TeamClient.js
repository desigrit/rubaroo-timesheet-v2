function warmTeamCalendar() {
  const active = S.people.filter((p) => p.active && p.hasTimesheet !== false);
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
          [p.supervisor, p.supervisorEmail],
          [p.mentor],
          [p.joined && longDate(p.joined)],
          [annual(p.birthday)],
          [annual(p.anniversary)]
        ];
        const profile = [p.position, p.workEmail]
          .filter(Boolean)
          .map((line) => `<small>${esc(line)}</small>`)
          .join('');
        return `<tr role="row"><th role="rowheader" scope="row"><button class="textbtn" data-person="${esc(p.id)}">${esc(p.name)}</button>${profile}</th>${cells
          .map(
            ([value, extra], i) =>
              `<td role="cell" class="${value || extra ? '' : 'unspecified'}"><span class="directory-label" aria-hidden="true">${headings[i + 1]}</span><span>${esc(value || (extra ? '' : '–'))}${extra ? '<small>' + esc(extra) + '</small>' : ''}</span></td>`
          )
          .join('')}</tr>`;
      })
      .join('');
    return `<div class="surface team-table"><table class="simple directory" role="table" aria-label="${label}"><thead role="rowgroup"><tr role="row">${headings.map((h) => '<th scope="col">' + h + '</th>').join('')}</tr></thead><tbody role="rowgroup">${rows}</tbody></table></div>`;
  }
  $('#main').innerHTML =
    `<div class="team-page"><h1>Team</h1><p class="section-intro">Open a colleague’s timesheet or find their team details.</p>${table(active, 'Team directory')}${inactive.length ? '<details class="inactive-list"><summary>Inactive <span>' + inactive.length + '</span></summary>' + table(inactive, 'Inactive team members') + '</details>' : ''}</div>`;
}
function renderInstructions() {
  const p = S.rules;
  const hours = (min) => {
    const h = Math.floor(min / 60),
      m = min % 60;
    return [h && h + (h === 1 ? ' hour' : ' hours'), m && m + (m === 1 ? ' minute' : ' minutes')]
      .filter(Boolean)
      .join(' ');
  };
  const sections = [
    [
      'Daily entries',
      [
        'My timesheet opens at today’s date in India. On a phone, tap a date to expand it. On a laptop, type in the calendar or open a date in the day editor.',
        'Enter check-in, check-out and the activities you worked on. Reflections are optional. Type 1930, 19:30 or 7:30p for 7:30 pm. Times without am or pm use the 24-hour clock.',
        'Changes save automatically. Check the save status before closing. Use Previous month, Next month or the date picker to catch up on older entries. On a laptop, Ctrl + Enter moves to the next date.'
      ]
    ],
    [
      'Recording leave',
      [
        'Choose the leave type on the date you take it. Each type offers a full day or half day. Enter your own leave and ask HR to correct a past booking when needed.',
        `The current annual allowances are ${p.casualAnnual} days of casual leave and ${p.careAnnual} days of care leave. Casual leave starts after ${p.probationMonths} months of probation.`,
        'Plan a single day of casual leave or comp-off at least three working days ahead. Allow six working days for two consecutive comp-off days. For a longer absence, agree dates with HR. For emergency care leave, inform your supervisor as soon as you can.'
      ]
    ],
    [
      'Earning and using comp-off',
      [
        `Work on a weekend or an organisation holiday earns half a day from ${hours(p.halfMinutes)} and a full day from ${hours(p.fullMinutes)}. On a normal working day, a residential workshop lasting at least ${hours(p.residentialMinutes)} earns half a day.`,
        `Each credit remains usable through the date ${p.expiryDays} days after it was earned. Booking comp-off uses the oldest eligible credit first. The dashboard shows the amount left unused when a credit expires.`,
        'If a booking exceeds your balance, the full booking goes through. You and HR receive an email. Future credits settle the shortfall automatically. HR can correct allocations.'
      ]
    ],
    [
      'Team, balances and history',
      [
        'Open Team to view a colleague’s timesheet, joining date, birthday and anniversary. All active staff can view team leave balances, including negative comp-off.',
        'In Dashboard, choose an “As of” date or open Details beside a name. The financial year runs from 1 April to 31 March. Use the financial year selector on a timesheet for earlier entries.'
      ]
    ]
  ];
  if (S.instructions?.trim()) sections.push(['Notes from HR', [S.instructions]]);
  $('#main').innerHTML =
    `<article class="instructions"><h1>Instructions</h1><p class="section-intro">A guide to recording your work and leave at Rubaroo.</p>${sections.map(([title, paras], i) => `<section><h2>${title}</h2>${paras.map((v) => '<p>' + esc(v) + '</p>').join('')}</section>`).join('')}</article>`;
}
