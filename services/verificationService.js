// E-poçt və telefon təsdiqi.
// E-poçt: SMTP (nodemailer) — config.env-də SMTP_HOST yoxdursa söndürülüdür (503).
// SMS: SMS_PROVIDER=twilio və açarlar yoxdursa söndürülüdür (503).
const crypto = require('crypto'); // token
const env = require('../config/env'); // SMTP / SMS parametrləri
const User = require('../models/User'); // istifadəçi
const ApiError = require('../utils/ApiError'); // xəta sinfi

const EMAIL_TTL_MS = 24 * 3600 * 1000; // e-poçt linki 24 saat
const SMS_TTL_MS = 10 * 60 * 1000; // SMS kodu 10 dəqiqə
const RESEND_MS = 60 * 1000; // təkrar göndərmə ən tez 1 dəqiqədən sonra
const MAX_SMS_TRIES = 5;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+[1-9]\d{7,14}$/; // E.164: +994501234567
const lazyNotify = () => require('./notificationService');

let transporter = null;
function mailer() { // nodemailer yalnız lazım olanda yüklənir (quraşdırılmayıbsa server yenə işləyir)
  if (!env.SMTP.host) throw new ApiError(503, 'E-poçt təsdiqi hələ qurulmayıb');
  if (!transporter) {
    let nodemailer;
    try { nodemailer = require('nodemailer'); } catch (e) { throw new ApiError(503, 'E-poçt modulu quraşdırılmayıb (npm install nodemailer)'); }
    transporter = nodemailer.createTransport({ host: env.SMTP.host, port: env.SMTP.port, secure: env.SMTP.secure, auth: env.SMTP.user ? { user: env.SMTP.user, pass: env.SMTP.pass } : undefined });
  }
  return transporter;
}

const smsEnabled = () => env.SMS_PROVIDER === 'twilio' && !!env.TWILIO_ACCOUNT_SID && !!env.TWILIO_AUTH_TOKEN && !!env.TWILIO_FROM;

async function sendSms(to, text) {
  if (!smsEnabled()) throw new ApiError(503, 'SMS təsdiqi hələ qurulmayıb');
  const auth = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64');
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env.TWILIO_ACCOUNT_SID)}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: to, From: env.TWILIO_FROM, Body: text }).toString(),
  });
  if (!res.ok) { console.error('❌ SMS xətası:', res.status); throw new ApiError(502, 'SMS göndərilmədi'); }
}

function status(user) { // frontend üçün
  return {
    email: user.email || null, emailVerified: !!user.emailVerified,
    phone: user.phone ? `${user.phone.slice(0, 4)}****${user.phone.slice(-3)}` : null, phoneVerified: !!user.phoneVerified,
    emailAvailable: !!env.SMTP.host, smsAvailable: smsEnabled(),
  };
}

async function startEmail(userId, email) { // e-poçtu yaz və təsdiq linki göndər
  const addr = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(addr) || addr.length > 120) throw new ApiError(400, 'E-poçt ünvanı yanlışdır');
  mailer(); // qurulmayıbsa dərhal 503
  const u = await User.findById(userId).select('+emailSentAt email emailVerified');
  if (u.email === addr && u.emailVerified) throw new ApiError(409, 'Bu e-poçt artıq təsdiqlənib');
  if (u.emailSentAt && Date.now() - u.emailSentAt.getTime() < RESEND_MS) throw new ApiError(429, 'Bir dəqiqə gözləyib yenidən cəhd edin');
  if (await User.exists({ _id: { $ne: userId }, email: addr })) throw new ApiError(409, 'Bu e-poçt başqa hesaba bağlıdır');
  const token = crypto.randomBytes(32).toString('base64url');
  try {
    await User.updateOne({ _id: userId }, { $set: { email: addr, emailVerified: false, emailTokenHash: sha(token), emailTokenExpires: new Date(Date.now() + EMAIL_TTL_MS), emailSentAt: new Date() } });
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, 'Bu e-poçt başqa hesaba bağlıdır');
    throw e;
  }
  const link = `${env.CLIENT_URL}/verify-email?token=${token}`;
  await mailer().sendMail({
    from: env.MAIL_FROM, to: addr, subject: `${env.APP_NAME}: e-poçtunuzu təsdiqləyin`,
    text: `Salam! E-poçtunuzu təsdiqləmək üçün linkə keçin (24 saat etibarlıdır):\n${link}\n\nBu sorğunu siz göndərməmisinizsə, məktubu nəzərə almayın.`,
    html: `<p>Salam!</p><p>E-poçtunuzu təsdiqləmək üçün <a href="${link}">bu linkə</a> keçin (24 saat etibarlıdır).</p><p>Bu sorğunu siz göndərməmisinizsə, məktubu nəzərə almayın.</p>`,
  }).catch((e) => { console.error('❌ SMTP xətası:', e.message); throw new ApiError(502, 'Məktub göndərilmədi'); });
  return { sent: true, email: addr };
}

async function confirmEmail(token) { // linkdən gələn token (giriş tələb olunmur)
  const h = sha(String(token || ''));
  const u = await User.findOneAndUpdate(
    { emailTokenHash: h, emailTokenExpires: { $gt: new Date() } },
    { $set: { emailVerified: true }, $unset: { emailTokenHash: 1, emailTokenExpires: 1 } },
    { new: true },
  ).select('email emailVerified');
  if (!u) throw new ApiError(400, 'Link yanlışdır və ya vaxtı bitib');
  lazyNotify().notify(u._id, { category: 'security', type: 'email_verified', title: 'E-poçtunuz təsdiqləndi' }).catch(() => {});
  return { email: u.email, emailVerified: true };
}

async function startPhone(userId, phone) { // nömrəni yaz və SMS kodu göndər
  const num = String(phone || '').replace(/[\s()-]/g, '');
  if (!PHONE_RE.test(num)) throw new ApiError(400, 'Nömrə beynəlxalq formatda olmalıdır (məs: +994501234567)');
  if (!smsEnabled()) throw new ApiError(503, 'SMS təsdiqi hələ qurulmayıb');
  const u = await User.findById(userId).select('+phoneSentAt phone phoneVerified');
  if (u.phone === num && u.phoneVerified) throw new ApiError(409, 'Bu nömrə artıq təsdiqlənib');
  if (u.phoneSentAt && Date.now() - u.phoneSentAt.getTime() < RESEND_MS) throw new ApiError(429, 'Bir dəqiqə gözləyib yenidən cəhd edin');
  if (await User.exists({ _id: { $ne: userId }, phone: num })) throw new ApiError(409, 'Bu nömrə başqa hesaba bağlıdır');
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  try {
    await User.updateOne({ _id: userId }, { $set: { phone: num, phoneVerified: false, phoneCodeHash: sha(`${userId}:${code}`), phoneCodeExpires: new Date(Date.now() + SMS_TTL_MS), phoneCodeTries: 0, phoneSentAt: new Date() } });
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, 'Bu nömrə başqa hesaba bağlıdır');
    throw e;
  }
  await sendSms(num, `${env.APP_NAME} təsdiq kodu: ${code}. Kodu heç kimə deməyin.`);
  return { sent: true };
}

async function confirmPhone(userId, code) {
  const u = await User.findOneAndUpdate( // cəhd sayı atomik artır (təxmin etməyə qarşı)
    { _id: userId, phoneCodeExpires: { $gt: new Date() }, phoneCodeTries: { $lt: MAX_SMS_TRIES } },
    { $inc: { phoneCodeTries: 1 } },
    { new: true },
  ).select('+phoneCodeHash phone');
  if (!u) throw new ApiError(400, 'Kodun vaxtı bitib və ya cəhd limiti dolub, yeni kod istəyin');
  if (u.phoneCodeHash !== sha(`${userId}:${String(code || '').trim()}`)) throw new ApiError(400, 'Kod yanlışdır');
  await User.updateOne({ _id: userId }, { $set: { phoneVerified: true }, $unset: { phoneCodeHash: 1, phoneCodeExpires: 1, phoneCodeTries: 1 } });
  lazyNotify().notify(userId, { category: 'security', type: 'phone_verified', title: 'Telefon nömrəniz təsdiqləndi' }).catch(() => {});
  return { phoneVerified: true };
}

const isVerified = (user) => !!(user && (user.emailVerified || user.phoneVerified));

module.exports = { status, startEmail, confirmEmail, startPhone, confirmPhone, isVerified, smsEnabled };