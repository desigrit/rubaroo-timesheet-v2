const dashboardBanks = { casual: 'Casual leave', care: 'Care leave', comp: 'Comp-off' };
const daysFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const percentFormat = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 1 });
function utilisation(used, earned) {
  return earned > 0 ? used / earned : null;
}
function usageBar(ratio) {
  const fill = Math.max(0, Math.min(1, ratio || 0)) * 100;
  return `<span class="usage-track" aria-hidden="true"><span style="width:${fill}%"></span></span>`;
}
function usageLabel(ratio) {
  return ratio === null
    ? '<abbr title="No days earned in this financial year">N/A</abbr>'
    : percentFormat.format(ratio);
}
function dashboardView(data, asOf) {
  const year = fiscal(asOf);
  const banks = Object.entries(dashboardBanks);
  const people = [...data].sort((a, b) => a.person.name.localeCompare(b.person.name, 'en-IN'));
  const heading = `<div class="dashboard-heading"><div><h1>Leave dashboard</h1><p>Financial year ${year}–${String(year + 1).slice(-2)}<span aria-hidden="true"> · </span>${people.length} ${people.length === 1 ? 'team member' : 'team members'}</p></div><label class="dashboard-date" for="balance-date">As of<span class="dashboard-picker"><input type="date" id="balance-date" value="${esc(asOf)}"><time aria-hidden="true" datetime="${esc(asOf)}">${esc(longDate(asOf))}</time></span></label></div>`;
  if (!people.length)
    return `<div class="leave-dashboard">${heading}<p class="empty-balances">There are no active staff with a timesheet.</p></div>`;
  const chart = banks
    .map(([key, label]) => {
      let used = 0,
        earned = 0;
      for (const person of people) {
        earned += person.detail[key].earned;
        used += person.detail[key].used;
      }
      const ratio = utilisation(used, earned);
      return `<li class="summary-bar bank-${key}"><span class="chart-bank">${label}</span>${usageBar(ratio)}<strong class="chart-percent">${usageLabel(ratio)}</strong><span class="chart-amount">${daysFormat.format(used)} of ${daysFormat.format(earned)} days</span></li>`;
    })
    .join('');
  const chartSection = `<section class="usage-panel" aria-labelledby="team-usage"><div class="usage-intro"><h2 id="team-usage">Team utilisation</h2><p>Share of earned days used so far this financial year.</p></div><ul class="usage-chart">${chart}</ul></section>`;
  const switches = banks
    .map(
      ([key, label]) =>
        `<button type="button" data-show-bank="${key}" aria-pressed="${key === S.balanceBank}" aria-controls="staff-balances">${label}</button>`
    )
    .join('');
  const groupHeads = banks
    .map(
      ([key, label]) =>
        `<th class="bank-title bank-${key}" id="group-${key}" scope="colgroup" role="columnheader" colspan="4" data-column-bank="${key}"><span class="bank-dot" aria-hidden="true"></span>${label}</th>`
    )
    .join('');
  const measures = [
    ['earned', 'Earned'],
    ['available', 'Available'],
    ['used', 'Used'],
    ['rate', '% used']
  ];
  const metricHeads = banks
    .map(([key]) =>
      measures
        .map(
          ([field, label]) =>
            `<th scope="col" class="metric-${field}" id="${key}-${field}" data-column-bank="${key}">${label}</th>`
        )
        .join('')
    )
    .join('');
  const rows = people
    .map(({ person, detail, ...balances }, index) => {
      const name = esc(person.name),
        id = esc(person.id),
        rowId = 'dashboard-person-' + index;
      const values = banks
        .map(([key]) => {
          const { earned, used } = detail[key],
            available = balances[key],
            ratio = utilisation(used, earned);
          const cells = [
            daysFormat.format(earned),
            daysFormat.format(available),
            daysFormat.format(used),
            `<span class="cell-rate">${usageLabel(ratio)}${usageBar(ratio)}</span>`
          ];
          return measures
            .map(
              ([field], i) =>
                `<td class="metric-${field} bank-${key}${field === 'available' && available < 0 ? ' negative' : ''}" headers="${rowId} group-${key} ${key}-${field}" data-column-bank="${key}">${cells[i]}</td>`
            )
            .join('');
        })
        .join('');
      return `<tr><th scope="row" id="${rowId}" class="person-cell"><button type="button" class="person-link" data-person="${id}">${name}</button><button type="button" class="balance-details" data-balance="${id}" aria-label="Balance details for ${name}">Details</button></th>${values}</tr>`;
    })
    .join('');
  const staffSection = `<section class="staff-balances" aria-labelledby="staff-balance-title"><div class="balance-heading"><h2 id="staff-balance-title">Staff balances</h2><span>Days per person</span></div><div class="bank-switch" role="group" aria-label="Leave type">${switches}</div><div class="balance-matrix"><table id="staff-balances" aria-labelledby="staff-balance-title"><thead><tr class="bank-groups"><th scope="col" rowspan="2" class="member-head">Team member</th>${groupHeads}</tr><tr class="metric-heads"><th class="compact-head" scope="col">Team member</th>${metricHeads}</tr></thead><tbody>${rows}</tbody></table></div><p class="balance-note">Available comp-off includes unexpired carry-forward credits. A negative balance shows a shortfall.</p></section>`;
  return `<div class="leave-dashboard" data-bank="${S.balanceBank}">${heading}${chartSection}${staffSection}</div>`;
}
