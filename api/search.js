// GET /api/search?roll=... or ?reg=...
// Exact-match lookup over the prebuilt data/students.json (6,713 students).
// No external dependencies. The JSON is required once at module load and
// cached in memory; per-student lookup maps are built once too.
//
// Telegram notification: after every search (found or not-found) a short
// Bangla message is sent to the site owner via the Telegram Bot API.
// Credentials come ONLY from the environment variables
// TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID (set them in Vercel env vars).
// If either is missing, or the Telegram send fails, the notification is
// skipped silently and the search result is returned normally.
// The token is never logged.
const students = require('../data/students.json');

const byRoll = new Map();
const byReg = new Map();
for (const s of students) {
  if (s.roll !== undefined && s.roll !== null && String(s.roll) !== '') {
    byRoll.set(String(s.roll).trim(), s);
  }
  if (s.reg !== undefined && s.reg !== null && String(s.reg) !== '') {
    byReg.set(String(s.reg).trim(), s);
  }
}

const TELEGRAM_TIMEOUT_MS = 3000;

// Build the short Bangla notification text.
// input: { roll, reg } as entered by the visitor (already trimmed).
// student: the matched record, or null when nothing was found.
function buildMessage(input, student) {
  const parts = [];
  if (input.roll) parts.push('রোল ' + input.roll);
  if (input.reg) parts.push('রেজি ' + input.reg);
  const head = '🔍 খোঁজ: ' + (parts.join(', ') || '—');
  if (!student) {
    return head + '\n❌ কোনো ফলাফল পাওয়া যায়নি';
  }
  const gpa = (student.gpa === null || student.gpa === undefined || student.gpa === '')
    ? '—'
    : Number(student.gpa).toFixed(2);
  return head +
    '\n✅ ' + student.name + ' | ' + student.subject +
    '\nরোল: ' + student.roll + ' | রেজি: ' + student.reg +
    '\nফলাফল: ' + student.result + ' | GPA: ' + gpa;
}

// Fire-and-forget Telegram send, bounded by a short timeout.
// Never throws and never logs the token.
async function notifyTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);
  try {
    await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: controller.signal,
    });
  } catch (e) {
    // Telegram failure must never affect the search response.
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async (req, res) => {
  const q = (req && req.query) || {};
  const roll = typeof q.roll === 'string' ? q.roll.trim() : '';
  const reg = typeof q.reg === 'string' ? q.reg.trim() : '';

  if (!roll && !reg) {
    return res.status(400).json({ found: false, error: 'roll or reg required' });
  }

  // If both are given, search by Roll.
  let student = null;
  if (roll) {
    student = byRoll.get(roll) || null;
  } else if (reg) {
    student = byReg.get(reg) || null;
  }

  // Notify the owner (best effort, short timeout). A Telegram failure
  // never changes the search response.
  await notifyTelegram(buildMessage({ roll, reg }, student));

  if (!student) {
    return res.status(200).json({ found: false });
  }
  return res.status(200).json({ found: true, student });
};

// Exported for tests only; Vercel calls the module itself as the handler.
module.exports.buildMessage = buildMessage;
