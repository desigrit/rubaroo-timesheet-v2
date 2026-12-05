// Both characters share a scale and a few landmarks, so their gestures carry across the panels.
function guideFigure(x, y, character, pose, scale = 1, faceLeft = false) {
  const tara = character === 'tara';
  const limbs = {
    wave: [
      'M0 42 Q-12 47 -18 55 M0 43 Q12 41 17 32 L20 21',
      'M0 68 Q-7 78 -12 92 l-7 1 M0 68 Q7 81 12 92 l7 0'
    ],
    point: ['M0 43 Q-9 51 -16 52 M0 44 L13 50 L29 38 m-3 0 5-2', 'M0 68 L-7 91 l-6 2 M0 68 L11 90 l7 1'],
    carry: ['M0 43 L-12 57 L-19 54 M0 44 L10 53 L19 44', 'M0 68 L-12 82 l-6 11 -6 0 M0 68 L11 87 l8 2'],
    think: ['M0 43 L-11 56 L2 59 M0 45 L12 51 L9 34', 'M0 68 L-5 92 l-7 1 M0 68 L10 91 l7 1'],
    seated: [
      'M0 42 L10 53 L24 49 M0 45 L8 58 L22 54',
      'M0 68 L20 69 L20 90 l7 0 M0 68 L10 75 L6 90 l7 1'
    ]
  };
  const [arms, legs] = limbs[pose];
  const hair = tara
    ? '<circle cx="-13" cy="10" r="5.5" fill="currentColor"/><path d="M-11 15q3-15 17-10l5 6q-11 0-14-4z" fill="currentColor"/>'
    : '<path d="M-11 14q-1-7 3-10l3 2L-3 0l4 4 6-2 3 4" />';
  return `<g transform="translate(${x} ${y}) scale(${faceLeft ? -scale : scale} ${scale})"><circle class="art-face" cx="0" cy="18" r="12"/>${hair}<g stroke="none" fill="currentColor"><circle cx="2" cy="16.7" r="1.2"/><circle cx="8" cy="16.7" r="1.2"/></g><path d="M4 22q3 2 5-1" stroke-width="1.5"/><path d="M0 31Q-2 49 0 68 ${arms} ${legs}"/><path d="M-4 33Q1 35 6 32" class="art-accessory"/>${tara ? '<path d="m1 35-8 12" class="art-accessory"/>' : '<path class="art-accessory" d="M-2 43 6 59l-6 2"/>'}</g>`;
}
function guideScene(scene) {
  const picture = {
    welcome: () =>
      `<circle class="art-sun" cx="177" cy="31" r="17"/><path class="art-faint" d="M11 114q74 5 124 1t76-1M172 9l-2-5m27 20 5-2m-8 26 4 4"/><path class="art-paper" d="m88 35 41-13-12 26-9-8-11 8 3-12z"/><path d="m99 36 29-13-22 18" stroke-width="1.5"/><path class="art-trail" d="M38 40c23-21 41 1 26 3-9 1-5-13 11-12"/>${guideFigure(53, 23, 'tara', 'wave')}${guideFigure(152, 31, 'kabir', 'point', 0.91, true)}`,
    time: () =>
      `<circle class="art-sun" cx="158" cy="35" r="23"/><path d="M158 19v17l10 5m-10-27v3m18 18h-3m-15 20v-3m-18-17h3"/><path class="art-faint" d="M23 113h140m-5-47v7m31-35h6"/>${guideFigure(66, 21, 'tara', 'carry')}<path class="art-paper" d="m83 57 9 2-3 15-9-2z"/>`,
    leave: () =>
      `<path class="art-faint" d="M26 112h171"/><rect x="119" y="24" width="63" height="58" rx="4" class="art-face"/><path class="art-paper" d="M119 30q0-6 6-6h51q6 0 6 6v10h-63z"/><path d="M132 19v10m35-10v10m-37 20h7m7 0h7m7 0h7m-35 12h7m7 0h7"/><path class="art-accessory" d="m155 64 4 4 10-12"/>${guideFigure(64, 18, 'kabir', 'point')}`,
    comp: () =>
      `<path class="art-faint" d="M15 113h189"/><path class="art-paper" d="m131 60 47-5 3 29-48 5z"/><path class="art-face" d="m127 52 47-5 2 28-47 5z"/><path class="art-sun" d="m121 44 47-5 3 28-47 5z"/><path d="m141 49 1 13m-7-6 13-1"/><path class="art-faint" d="m177 45 5-5m-24-12 2-6"/>${guideFigure(67, 19, 'tara', 'think')}`,
    team: () =>
      `<path class="art-faint" d="M15 114h185"/><path d="M35 91h27v20m-27 0V91M62 80h99m-9 0v32"/><path class="art-paper" d="m95 56 30-2-7 24H90z"/><path d="m81 78 38 0"/>${guideFigure(46, 28, 'kabir', 'seated', 0.9)}${guideFigure(174, 38, 'tara', 'wave', 0.79, true)}`
  };
  return `<svg class="guide-art" data-scene="${scene}" viewBox="0 0 216 126" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${picture[scene]()}</svg>`;
}
function tryGuideTime(input) {
  const result = readClock_(input.value);
  $('#guide-clock-result').textContent =
    result === null
      ? 'Try 1930, 7:30p or noon.'
      : result
        ? displayClock_(result)
        : 'Type a time to try it.';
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
  const chapters = [
    {
      id: 'time',
      title: 'Daily entries',
      short: 'Log a day',
      speakers: ['Tara', 'Kabir'],
      lines: [
        'The last chair is stacked. We finished at 7:30.',
        'Type 1930. Your timesheet will read it as 7:30 pm.'
      ],
      steps: [
        'Home opens on today’s date in India. Open My timesheet to edit another date. On a phone, tap the date. On a laptop, type straight into the calendar or open the day editor.',
        'Enter your check-in, check-out and activities. Use + beside a meeting to add it to your activities. Reflections are optional. For evening hours, add pm or use the 24-hour clock. Look for “All changes saved” before you close.',
        'Catching up? Use Previous month, Next month or the date picker. On a laptop, Ctrl + Enter moves to the same field on the next date.'
      ]
    },
    {
      id: 'leave',
      title: 'Recording leave',
      short: 'Take leave',
      speakers: ['Kabir', 'Tara'],
      lines: [
        'I only need Friday afternoon off.',
        'Pick Friday, then choose the half-day leave option.'
      ],
      steps: [
        'On the date you take leave, choose the leave type and a full or half day. You can add saved leave to the HR Leave calendar. HR can correct a past booking.',
        `The annual allowances are ${p.casualAnnual} days of Casual Leave and ${p.careAnnual} days of Care Leave. Casual Leave starts after ${p.probationMonths} months of probation. Other leave types are available during probation. HR reviews excess leave monthly during this period.`,
        'Plan a single day of Casual Leave or comp-off at least three working days ahead. Allow six working days for two consecutive comp-off days. Agree longer absences with HR. For emergency Care Leave, tell your supervisor as soon as you can.'
      ]
    },
    {
      id: 'comp',
      title: 'Earning and using comp-off',
      short: 'Use comp-off',
      speakers: ['Tara', 'Kabir'],
      lines: [
        'Two Saturday workshops, two credits. Which one do I spend?',
        'Choose Comp Off. The app uses the oldest eligible credit first.'
      ],
      steps: [
        `Working on a weekend or an organisation holiday earns half a day from ${hours(p.halfMinutes)} and a full day from ${hours(p.fullMinutes)}. On a normal working day, a residential workshop of at least ${hours(p.residentialMinutes)} earns half a day.`,
        `A credit stays usable through the date ${p.expiryDays} days after you earned it. Open Leaves dashboard to see which credits expired unused.`,
        'If you book more than you have, the full booking goes through. You and HR receive an email. New earnings settle the negative balance automatically. HR can correct how credits were used.'
      ]
    },
    {
      id: 'team',
      title: 'Team, balances and history',
      short: 'Find a teammate',
      speakers: ['Kabir', 'Tara'],
      lines: [
        'Where did we leave off at last week’s workshop?',
        'Open Team and tap my name. My activities are on that date.'
      ],
      steps: [
        'Team lists colleagues’ timesheets, joining dates, birthdays and anniversaries. All active staff can view each other’s timesheets and leave balances, including negative comp-off.',
        'For a balance on a particular date, open Leaves dashboard, choose “As of” and open Details beside a name. The financial year runs from 1 April to 31 March.',
        'For older entries, open the person’s timesheet and choose the financial year. Choose Export to create a new Google Sheet or download the year as Excel or PDF.'
      ]
    }
  ];
  const demo = `<div class="practice-clock"><label for="guide-clock">Try a time</label><input id="guide-clock" type="text" maxlength="24" autocapitalize="off" autocomplete="off" spellcheck="false" value="1930"><output id="guide-clock-result" for="guide-clock">7:30 pm</output></div>`;
  const chapter = (c) =>
    `<section class="guide-chapter" aria-labelledby="guide-${c.id}"><div class="guide-vignette tone-${c.id}">${guideScene(c.id)}<dl class="comic-talk">${c.lines.map((line, i) => `<div><dt>${c.speakers[i]}</dt><dd>${esc(line)}</dd></div>`).join('')}</dl></div><div class="guide-copy"><h2 id="guide-${c.id}" tabindex="-1">${c.title}</h2>${c.steps.map((t) => '<p>' + esc(t) + '</p>').join('')}${c.id === 'time' ? demo : ''}</div></section>`;
  $('#main').innerHTML =
    `<article class="field-guide"><div class="guide-cover"><div><h1>Your timesheet field guide</h1><p>Follow Tara and Kabir from the first check-in to the last workshop chair.</p></div>${guideScene('welcome')}</div><div class="guide-contents" role="group" aria-label="Jump to a topic">${chapters.map((c) => `<button type="button" data-guide-jump="guide-${c.id}">${esc(c.short)}</button>`).join('')}</div>${chapters.map(chapter).join('')}${S.instructions?.trim() ? '<section class="guide-hr"><h2>Notes from HR</h2><p>' + esc(S.instructions) + '</p></section>' : ''}</article>`;
}
