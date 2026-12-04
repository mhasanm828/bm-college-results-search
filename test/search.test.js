// Node-level test for api/search.js (no server needed). Run: npm test
const handler = require('../api/search');

function mockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(obj) { this.body = obj; return this; },
  };
  return res;
}

async function call(query) {
  const res = mockRes();
  await handler({ query }, res);
  return { status: res.statusCode, body: res.body };
}

let pass = 0;
let fail = 0;
function check(label, cond) {
  if (cond) { pass++; console.log('PASS:', label); }
  else { fail++; console.log('FAIL:', label); }
}

async function main() {
  // 1. Roll 5057164 -> SARIA AKTER (Marketing)
  let r = await call({ roll: '5057164' });
  check('roll 5057164 found', r.body && r.body.found === true);
  check('roll 5057164 name is SARIA AKTER', r.body && r.body.student && r.body.student.name === 'SARIA AKTER');
  check('roll 5057164 subject is Marketing (23)', r.body && r.body.student && r.body.student.subject === 'Marketing (23)');
  check('roll 5057164 rank is null (has a Fail paper)', r.body && r.body.student && r.body.student.rank === null);

  // 2. Reg 24222043535 -> SUMAIA AKTHER (Economics)
  r = await call({ reg: '24222043535' });
  check('reg 24222043535 found', r.body && r.body.found === true);
  check('reg 24222043535 name is SUMAIA AKTHER', r.body && r.body.student && r.body.student.name === 'SUMAIA AKTHER');
  check('reg 24222043535 subject is Economics (22)', r.body && r.body.student && r.body.student.subject === 'Economics (22)');
  check('reg 24222043535 roll is 5056607', r.body && r.body.student && r.body.student.roll === '5056607');

  // 3. Nonsense roll -> found:false
  r = await call({ roll: '9999999' });
  check('nonsense roll returns found:false', r.body && r.body.found === false);

  // 4. Neither roll nor reg -> 400
  r = await call({});
  check('no query returns 400', r.status === 400);

  // 5. Total students = 6713
  const students = require('../data/students.json');
  check('total students is 6713', students.length === 6713);

  // 6. Topper spot checks (rank 1 per subject)
  const topBySubject = {};
  for (const s of students) {
    if (s.rank === 1) topBySubject[s.subject] = s;
  }
  check('Marketing top is JANNAT ARA MIM 3.14',
    topBySubject['Marketing (23)'] && topBySubject['Marketing (23)'].name === 'JANNAT ARA MIM' && topBySubject['Marketing (23)'].gpa === 3.14);
  check('Economics top is MST. SADIA AKTER JANNATI 3.81',
    topBySubject['Economics (22)'] && topBySubject['Economics (22)'].name === 'MST. SADIA AKTER JANNATI' && topBySubject['Economics (22)'].gpa === 3.81);
  check('English top is RAISA AYESA TASI 3.47',
    topBySubject['English (11)'] && topBySubject['English (11)'].name === 'RAISA AYESA TASI' && topBySubject['English (11)'].gpa === 3.47);

  // 7. Both roll and reg given -> search by Roll
  r = await call({ roll: '5057164', reg: '24222043535' });
  check('both given -> uses Roll (SARIA AKTER)', r.body && r.body.student && r.body.student.name === 'SARIA AKTER');

  // 8. Whitespace is trimmed
  r = await call({ roll: '  5057164  ' });
  check('roll with surrounding spaces still matches', r.body && r.body.found === true);

  // 9. Telegram message text (found, by roll)
  const msgFound = handler.buildMessage(
    { roll: '5057164', reg: '' },
    { name: 'SARIA AKTER', roll: '5057164', reg: '24223043896', subject: 'Marketing (23)', result: 'Promoted', gpa: 2.94 }
  );
  check('telegram msg (found) has roll input', msgFound.includes('5057164'));
  check('telegram msg (found) has name/subject/result/GPA',
    msgFound.includes('SARIA AKTER') && msgFound.includes('Marketing (23)') &&
    msgFound.includes('Promoted') && msgFound.includes('2.94'));

  // 10. Telegram message text (not found)
  const msgMiss = handler.buildMessage({ roll: '9999999', reg: '' }, null);
  check('telegram msg (not found) has roll input + not-found line',
    msgMiss.includes('9999999') && msgMiss.includes('কোনো ফলাফল পাওয়া যায়নি'));

  // 11. Telegram message text (found, by reg) includes the reg input
  const msgReg = handler.buildMessage(
    { roll: '', reg: '24222043535' },
    { name: 'SUMAIA AKTHER', roll: '5056607', reg: '24222043535', subject: 'Economics (22)', result: 'Promoted', gpa: 1.78 }
  );
  check('telegram msg (by reg) has reg input + name',
    msgReg.includes('24222043535') && msgReg.includes('SUMAIA AKTHER'));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('test crashed:', e); process.exit(1); });
