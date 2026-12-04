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
  check('reg search returns the reg', r.body && r.body.student && r.body.student.reg === '24222043535');
  check('reg search hides the roll (privacy)', r.body && r.body.student && r.body.student.roll === undefined);
  check('reg search reports searchedBy=reg', r.body && r.body.searchedBy === 'reg');

  // 2b. Roll search hides the reg, keeps the roll, and grades carry credit
  r = await call({ roll: '5057164' });
  check('roll search returns the roll', r.body && r.body.student && r.body.student.roll === '5057164');
  check('roll search hides the reg (privacy)', r.body && r.body.student && r.body.student.reg === undefined);
  check('roll search reports searchedBy=roll', r.body && r.body.searchedBy === 'roll');
  check('grades carry credit (8216651 ICT = 3)',
    r.body && r.body.student && r.body.student.grades &&
    r.body.student.grades.some((g) => g.code === '8216651' && g.credit === 3));
  check('vpn flag is false without a public IP', r.body && r.body.vpn === false);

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
  check('Marketing top is JANNAT ARA MIM 3.08',
    topBySubject['Marketing (23)'] && topBySubject['Marketing (23)'].name === 'JANNAT ARA MIM' && topBySubject['Marketing (23)'].gpa === 3.08);
  check('Economics top is MST. SADIA AKTER JANNATI 3.79',
    topBySubject['Economics (22)'] && topBySubject['Economics (22)'].name === 'MST. SADIA AKTER JANNATI' && topBySubject['Economics (22)'].gpa === 3.79);
  check('English top is RAISA AYESA TASI 3.39',
    topBySubject['English (11)'] && topBySubject['English (11)'].name === 'RAISA AYESA TASI' && topBySubject['English (11)'].gpa === 3.39);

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

  // 12. Visitor info (IP / device / location) in the Telegram message
  const msgVisitor = handler.buildMessage(
    { roll: '5057164', reg: '' },
    { name: 'SARIA AKTER', roll: '5057164', reg: '24223043896', subject: 'Marketing (23)', result: 'Promoted', gpa: 2.94 },
    { ip: '103.86.12.34', device: 'Android • Chrome (মোবাইল)', location: 'Barishal, Barisal Division, Bangladesh' }
  );
  check('telegram msg (visitor) has IP/device/location lines',
    msgVisitor.includes('103.86.12.34') && msgVisitor.includes('Android • Chrome (মোবাইল)') &&
    msgVisitor.includes('Barishal, Barisal Division, Bangladesh'));
  check('telegram msg (no visitor) has no IP line',
    !msgFound.includes('🌐 IP:'));
  check('parseDevice: Android Chrome UA',
    handler.parseDevice('Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36') === 'Android • Chrome (মোবাইল)');
  check('parseDevice: Windows Chrome UA',
    handler.parseDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36') === 'Windows • Chrome (ডেস্কটপ)');
  check('getClientIp prefers CF-Connecting-IP',
    handler.getClientIp({ headers: { 'cf-connecting-ip': '103.86.12.34', 'x-forwarded-for': '1.2.3.4, 5.6.7.8' } }) === '103.86.12.34');
  check('getClientIp falls back to first X-Forwarded-For',
    handler.getClientIp({ headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' } }) === '1.2.3.4');
  const loc = await handler.getLocation({ headers: { 'x-vercel-ip-country': 'BD', 'x-vercel-ip-country-region': 'Barisal Division', 'x-vercel-ip-city': 'Barishal' } }, '103.86.12.34');
  check('getLocation from Vercel geo headers',
    loc === 'Barishal, Barisal Division, BD');

  // 13. Privacy: buildPublicStudent strips the unsearched identifier and
  // enriches grades with credit, without mutating the original record
  const full = { roll: '5057164', reg: '24223043896', name: 'SARIA AKTER', grades: [{ code: '8216651', grade: 'A-' }, { code: '8212351', grade: 'B+' }] };
  const pubRoll = handler.buildPublicStudent(full, 'roll');
  check('buildPublicStudent (roll) keeps roll, drops reg',
    pubRoll.roll === '5057164' && pubRoll.reg === undefined);
  check('buildPublicStudent adds credit to grades',
    pubRoll.grades[0].credit === 3 && pubRoll.grades[1].credit === 4);
  const pubReg = handler.buildPublicStudent(full, 'reg');
  check('buildPublicStudent (reg) keeps reg, drops roll',
    pubReg.reg === '24223043896' && pubReg.roll === undefined);
  check('buildPublicStudent does not mutate the original',
    full.reg === '24223043896' && full.roll === '5057164' && full.grades[0].credit === undefined);
  check('detectVpn is false for a private IP (no network call)',
    (await handler.detectVpn('192.168.1.5')) === false);
  check('detectVpn is false with no IP',
    (await handler.detectVpn('')) === false);

  // 14. Site off (admin) — API refuses searches with 503, then works again
  const fs = require('fs');
  const cfgPath = require.resolve('../public/site-config.json');
  const realCfg = fs.readFileSync(cfgPath, 'utf8');
  try {
    fs.writeFileSync(cfgPath, JSON.stringify({ enabled: false, notice: 'test' }));
    delete require.cache[cfgPath];
    check('siteEnabled is false when config disables it', handler.siteEnabled() === false);
    r = await call({ roll: '5057164' });
    check('site off -> 503 site_off', r.status === 503 && r.body && r.body.error === 'site_off');
  } finally {
    fs.writeFileSync(cfgPath, realCfg);
    delete require.cache[cfgPath];
  }
  check('siteEnabled is true with the real config', handler.siteEnabled() === true);
  r = await call({ roll: '5057164' });
  check('site back on -> search works again', r.body && r.body.found === true);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('test crashed:', e); process.exit(1); });
