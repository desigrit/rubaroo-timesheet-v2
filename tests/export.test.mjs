import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import * as zip from 'fflate';
import { harness } from '../tools/harness.mjs';

test('a peer downloads only the selected employee and fiscal year with Excel data types', () => {
  const { ctx, db, call, uid } = harness();
  const note = '=1+1\nकार्य & <programme>';
  const save = (employee, date, patch) =>
    call(
      'saveDay',
      {
        employee,
        date,
        request: uid(),
        patch,
        base: Object.fromEntries(Object.keys(patch).map((k) => [k, '']))
      },
      employee + '@example.org'
    );
  save('staff-one', '2026-04-04', { checkIn: '09:00', checkOut: '14:30', activities: note });
  save('staff-one', '2027-03-31', { leave: 'comp:1', reflection: 'Last day' });
  save('staff-one', '2026-03-31', { activities: 'outside year' });
  save('staff-two', '2026-04-04', { activities: 'different employee' });
  const args = { employee: 'staff-one', year: 2026 };
  const data = call('exportTimesheet', args, 'staff-two@example.org');
  assert.deepEqual(Object.keys(data.rows).sort(), ['2026-04-04', '2027-03-31']);
  assert.equal(data.rows['2026-04-04'].earned, 1);
  assert.equal(data.rows['2027-03-31'].used, 0.5);
  assert.match(data.rows['2027-03-31'].leave, /half day/);
  const book = vm.runInNewContext(readFileSync('src/Workbook.js', 'utf8') + '\ntimesheetWorkbook_');
  const xml = zip.strFromU8(zip.unzipSync(book(data, zip))['xl/worksheets/sheet1.xml']);
  assert.equal((xml.match(/<row /g) || []).length, 369);
  assert.match(xml, /<c r="C7" s="4"><v>0.375<\/v><\/c>/);
  assert.match(xml, /t="inlineStr"><is><t xml:space="preserve">=1\+1\nकार्य &amp; &lt;programme&gt;/);
  assert.doesNotMatch(xml, /different employee|outside year/);
  assert.match(xml, /SUM\(E4:E368\)/);
  assert.throws(() => call('exportTimesheet', args, 'unknown@example.org'), /active/);
  const roster = db.get('config/roster');
  roster.value.people.find((p) => p.id === 'staff-one').active = false;
  db.commit([roster]);
  assert.throws(() => call('exportTimesheet', args, 'staff-two@example.org'), /unavailable/);
  assert.equal(call('exportTimesheet', args, ctx.owner).year, 2026);
});
