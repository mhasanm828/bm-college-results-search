// GET /api/search?roll=... or ?reg=...
// Exact-match lookup over the prebuilt data/students.json (6,713 students).
// No external dependencies. The JSON is required once at module load and
// cached in memory; per-student lookup maps are built once too.
//
// Telegram notification: after every search (found or not-found) a short
// Bangla message is sent to the site owner via the Telegram Bot API.
// The message also carries the visitor's IP, device and location
// (best effort, from request headers + Vercel geo headers).
// Credentials come ONLY from the environment variables
// TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID (set them in Vercel env vars).
// If either is missing, or the Telegram send fails, the notification is
// skipped silently and the search result is returned normally.
// The token is never logged.
const students = require('../data/students.json');
const CREDITS = require('../data/credits.json');

// Site on/off + notice, controlled by the admin (public/site-config.json).
// When enabled is false the API refuses every search.
function siteEnabled() {
  try {
    const cfg = require('../public/site-config.json');
    return cfg && cfg.enabled !== false;
  } catch (e) { return true; }
}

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

// Public copy of a student record for the API response:
// - grades carry their credit (from credits.json) for the course table,
// - the identifier NOT used for the search is removed, so a visitor who
//   knows only a roll cannot harvest the registration number (and vice
//   versa). The original record in students.json is never mutated.
// The Telegram alert still uses the full record (owner-only).
function buildPublicStudent(student, searchedBy) {
  const pub = Object.assign({}, student);
  pub.grades = (student.grades || []).map(function(g){
    const cr = CREDITS[String(g.code)];
    return { code: g.code, grade: g.grade, credit: (cr === undefined ? null : cr) };
  });
  if (searchedBy === 'roll') delete pub.reg;
  else if (searchedBy === 'reg') delete pub.roll;
  return pub;
}

const TELEGRAM_TIMEOUT_MS = 3000;
const GEO_TIMEOUT_MS = 1200;

// ---- visitor info (IP / device / location) for the Telegram alert ----

// Real client IP. Cloudflare sets CF-Connecting-IP; otherwise the first
// entry of X-Forwarded-For is the original client.
function getClientIp(req) {
  const h = (req && req.headers) || {};
  const cf = h['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return cf.trim();
  const xff = h['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  const xr = h['x-real-ip'];
  if (typeof xr === 'string' && xr.trim()) return xr.trim();
  return '';
}

// Friendly device string from the User-Agent, e.g.
// "Android • Chrome (মোবাইল)" or "Windows • Chrome (ডেস্কটপ)".
function parseDevice(ua) {
  if (!ua) return '';
  const s = String(ua);
  let os = '';
  if (/Android/i.test(s)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
  else if (/Windows/i.test(s)) os = 'Windows';
  else if (/Mac OS X/i.test(s)) os = 'macOS';
  else if (/Linux/i.test(s)) os = 'Linux';
  let browser = '';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera';
  else if (/Chrome\//i.test(s)) browser = 'Chrome';
  else if (/Firefox\//i.test(s)) browser = 'Firefox';
  else if (/Safari\//i.test(s)) browser = 'Safari';
  const mobile = /Mobi|Android|iPhone|iPad/i.test(s);
  const kind = mobile ? 'মোবাইল' : 'ডেস্কটপ';
  const core = [os, browser].filter(Boolean).join(' • ');
  return (core || 'অজানা ডিভাইস') + ' (' + kind + ')';
}

function isPublicIp(ip) {
  if (!ip) return false;
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|127\.|0\.|::1)/.test(ip)) return false;
  return true;
}

function dec(v) {
  try { return decodeURIComponent(String(v)); } catch (e) { return String(v); }
}

// Location: Vercel geo headers first (they follow X-Forwarded-For),
// then Cloudflare's country header, then one quick ipwho.is lookup
// (HTTPS, free, no key) when city/region are still missing.
// Best effort — returns '' when nothing is known. Never throws.
async function getLocation(req, ip) {
  const h = (req && req.headers) || {};
  const country = h['x-vercel-ip-country'] || h['cf-ipcountry'] || '';
  const region = h['x-vercel-ip-country-region'] ? dec(h['x-vercel-ip-country-region']) : '';
  const city = h['x-vercel-ip-city'] ? dec(h['x-vercel-ip-city']) : '';
  const parts = [city, region, country].filter(Boolean);
  if (parts.length >= 2) return parts.join(', ');
  if (!isPublicIp(ip)) return parts.join(', ');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GEO_TIMEOUT_MS);
    try {
      const r = await fetch('https://ipwho.is/' + encodeURIComponent(ip), { signal: controller.signal });
      const j = await r.json();
      if (j && j.success !== false) {
        const p = [j.city, j.region, j.country].filter(Boolean);
        if (p.length) return p.join(', ');
      }
    } finally { clearTimeout(timer); }
  } catch (e) { /* best effort only */ }
  return parts.join(', ');
}

// VPN / proxy detection (best effort). ip-api.com flags known proxies and
// hosting/datacentre IPs, which is how most VPNs appear. A failure or a
// timeout means "not detected" — the search is never blocked by this.
async function detectVpn(ip) {
  if (!isPublicIp(ip)) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GEO_TIMEOUT_MS);
    try {
      const r = await fetch('http://ip-api.com/json/' + encodeURIComponent(ip) + '?fields=status,proxy,hosting', { signal: controller.signal });
      const j = await r.json();
      if (j && j.status === 'success') return !!(j.proxy || j.hosting);
    } finally { clearTimeout(timer); }
  } catch (e) { /* best effort only */ }
  return false;
}

// Build the short Bangla notification text.
// input: { roll, reg } as entered by the visitor (already trimmed).
// student: the matched record, or null when nothing was found.
// visitor: { ip, device, location } — any field may be ''.
function buildMessage(input, student, visitor) {
  const parts = [];
  if (input.roll) parts.push('রোল ' + input.roll);
  if (input.reg) parts.push('রেজি ' + input.reg);
  const head = '🔍 খোঁজ: ' + (parts.join(', ') || '—');
  let body;
  if (!student) {
    body = head + '\n❌ কোনো ফলাফল পাওয়া যায়নি';
  } else {
    const gpa = (student.gpa === null || student.gpa === undefined || student.gpa === '')
      ? '—'
      : Number(student.gpa).toFixed(2);
    body = head +
      '\n✅ ' + student.name + ' | ' + student.subject +
      '\nরোল: ' + student.roll + ' | রেজি: ' + student.reg +
      '\nফলাফল: ' + student.result + ' | GPA: ' + gpa;
  }
  if (visitor) {
    const lines = [];
    if (visitor.ip) lines.push('🌐 IP: ' + visitor.ip);
    if (visitor.device) lines.push('📱 ডিভাইস: ' + visitor.device);
    if (visitor.location) lines.push('📍 লোকেশন: ' + visitor.location);
    if (visitor.vpn) lines.push('⚠️ VPN চালু আছে');
    if (lines.length) body += '\n' + lines.join('\n');
  }
  return body;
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

  // Site switched off by the admin — refuse every search.
  if (!siteEnabled()) {
    return res.status(503).json({ found: false, error: 'site_off' });
  }

  // If both are given, search by Roll.
  let student = null;
  let searchedBy = null;
  if (roll) {
    student = byRoll.get(roll) || null;
    searchedBy = 'roll';
  } else if (reg) {
    student = byReg.get(reg) || null;
    searchedBy = 'reg';
  }

  // Visitor info for the Telegram alert (best effort; getLocation and
  // detectVpn have their own short timeouts and never block the search
  // itself for long).
  const ip = getClientIp(req);
  const device = parseDevice(req && req.headers && req.headers['user-agent']);
  const [location, vpn] = await Promise.all([getLocation(req, ip), detectVpn(ip)]);

  // Notify the owner (best effort, short timeout). A Telegram failure
  // never changes the search response. The alert carries the FULL record.
  await notifyTelegram(buildMessage({ roll, reg }, student, { ip, device, location, vpn }));

  if (!student) {
    return res.status(200).json({ found: false, searchedBy, vpn });
  }
  // The browser only gets the searched identifier + credits per paper.
  return res.status(200).json({ found: true, student: buildPublicStudent(student, searchedBy), searchedBy, vpn });
};

// Exported for tests only; Vercel calls the module itself as the handler.
module.exports.buildMessage = buildMessage;
module.exports.getClientIp = getClientIp;
module.exports.parseDevice = parseDevice;
module.exports.getLocation = getLocation;
module.exports.detectVpn = detectVpn;
module.exports.buildPublicStudent = buildPublicStudent;
module.exports.siteEnabled = siteEnabled;
