// İki addımlı doğrulama (2FA): Google Authenticator / Authy kimi TOTP tətbiqləri + birdəfəlik ehtiyat kodlar
const crypto = require('crypto'); // hash
const bcrypt = require('bcryptjs'); // şifrə yoxlaması (söndürmək üçün)
const env = require('../config/env'); // tətbiq adı
const User = require('../models/User'); // istifadəçi
const totp = require('../utils/totp'); // RFC 6238
const card = require('../utils/card'); // AES-256-GCM (açar şifrəli saxlanılır)
const ApiError = require('../utils/ApiError'); // xəta sinfi

const BACKUP_COUNT = 10;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const normCode = (s) => String(s || '').replace(/[\s-]/g, '').toUpperCase();
const lazyNotify = () => require('./notificationService');

function genBackupCodes() { // "ABCD-EFGH" formatında 10 kod
  const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: BACKUP_COUNT }, () => {
    const b = crypto.randomBytes(8);
    const s = [...b].map((x) => ALPHA[x % ALPHA.length]).join('');
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
}

async function setup(userId) { // 1-ci addım: açar yarat (hələ aktiv deyil)
  const u = await User.findById(userId).select('username twoFactorEnabled');
  if (!u) throw new ApiError(404, 'İstifadəçi tapılmadı');
  if (u.twoFactorEnabled) throw new ApiError(409, '2FA artıq aktivdir');
  const secret = totp.generateSecret();
  await User.updateOne({ _id: u._id }, { $set: { twoFactorPending: card.encrypt(secret) } });
  return { secret, otpauthUrl: totp.otpauthUrl(u.username, secret, env.APP_NAME) }; // frontend QR kod çəkir
}

async function enable(userId, code) { // 2-ci addım: tətbiqdəki kodu təsdiqlə → aktiv + ehtiyat kodlar (yalnız bir dəfə göstərilir)
  const u = await User.findById(userId).select('+twoFactorPending twoFactorEnabled');
  if (!u) throw new ApiError(404, 'İstifadəçi tapılmadı');
  if (u.twoFactorEnabled) throw new ApiError(409, '2FA artıq aktivdir');
  if (!u.twoFactorPending) throw new ApiError(400, 'Əvvəl quraşdırmanı başladın');
  const secret = card.decrypt(u.twoFactorPending);
  const step = totp.verify(secret, normCode(code), { window: 1 });
  if (step === null) throw new ApiError(400, 'Kod yanlışdır');
  const backup = genBackupCodes();
  await User.updateOne({ _id: u._id }, {
    $set: { twoFactorEnabled: true, twoFactorSecret: u.twoFactorPending, twoFactorBackup: backup.map((c) => sha(normCode(c))), twoFactorLastStep: step },
    $unset: { twoFactorPending: 1 },
  });
  lazyNotify().notify(u._id, { category: 'security', type: '2fa_enabled', title: 'İki addımlı doğrulama aktiv edildi' }).catch(() => {});
  return { enabled: true, backupCodes: backup };
}

async function verifyCode(userId, code) { // girişdə: TOTP kodu (təkrar istifadə olunmur) və ya ehtiyat kod (bir dəfəlik)
  const u = await User.findById(userId).select('+twoFactorSecret +twoFactorBackup +twoFactorLastStep twoFactorEnabled');
  if (!u || !u.twoFactorEnabled || !u.twoFactorSecret) return { ok: false };
  const c = normCode(code);
  if (/^\d{6}$/.test(c)) {
    const step = totp.verify(card.decrypt(u.twoFactorSecret), c, { window: 1, minStep: u.twoFactorLastStep || -1 });
    if (step === null) return { ok: false };
    const r = await User.updateOne({ _id: u._id, $or: [{ twoFactorLastStep: { $lt: step } }, { twoFactorLastStep: { $exists: false } }] }, { $set: { twoFactorLastStep: step } });
    return { ok: r.modifiedCount === 1, method: 'totp' }; // eyni kod ikinci dəfə keçmir
  }
  const h = sha(c);
  const r = await User.updateOne({ _id: u._id, twoFactorBackup: h }, { $pull: { twoFactorBackup: h } }); // atomik: kod silinir
  if (r.modifiedCount !== 1) return { ok: false };
  const left = Math.max(0, (u.twoFactorBackup || []).length - 1);
  lazyNotify().notify(u._id, { category: 'security', type: '2fa_backup_used', title: 'Ehtiyat kodla giriş edildi', body: `Qalan ehtiyat kod: ${left}` }).catch(() => {});
  return { ok: true, method: 'backup', backupLeft: left };
}

async function assertPasswordAndCode(userId, password, code) {
  const u = await User.findById(userId).select('+passwordHash twoFactorEnabled');
  if (!u) throw new ApiError(404, 'İstifadəçi tapılmadı');
  if (!u.twoFactorEnabled) throw new ApiError(409, '2FA aktiv deyil');
  if (!(await bcrypt.compare(String(password || ''), u.passwordHash))) throw new ApiError(400, 'Şifrə yanlışdır');
  if (!(await verifyCode(userId, code)).ok) throw new ApiError(400, 'Kod yanlışdır');
  return u;
}

async function disable(userId, password, code) { // söndürmək: şifrə + kod
  await assertPasswordAndCode(userId, password, code);
  await User.updateOne({ _id: userId }, { $set: { twoFactorEnabled: false }, $unset: { twoFactorSecret: 1, twoFactorBackup: 1, twoFactorPending: 1, twoFactorLastStep: 1 } });
  lazyNotify().notify(userId, { category: 'security', type: '2fa_disabled', title: 'İki addımlı doğrulama söndürüldü', body: 'Siz etməmisinizsə dərhal şifrənizi dəyişin.' }).catch(() => {});
  return { enabled: false };
}

async function regenerateBackup(userId, password, code) { // yeni ehtiyat kodlar (köhnələr etibarsız olur)
  await assertPasswordAndCode(userId, password, code);
  const backup = genBackupCodes();
  await User.updateOne({ _id: userId }, { $set: { twoFactorBackup: backup.map((c) => sha(normCode(c))) } });
  return { backupCodes: backup };
}

async function status(userId) {
  const u = await User.findById(userId).select('twoFactorEnabled +twoFactorBackup').lean();
  return { enabled: !!(u && u.twoFactorEnabled), backupCodesLeft: u && u.twoFactorBackup ? u.twoFactorBackup.length : 0 };
}

module.exports = { setup, enable, verifyCode, disable, regenerateBackup, status };