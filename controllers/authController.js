const bcrypt = require('bcryptjs'); // şifrə hash-i
const env = require('../config/env'); // YENİ: giriş limiti
const User = require('../models/User'); // istifadəçi modeli
const shopService = require('../services/shopService'); // geyindirilmiş kosmetika
const idService = require('../services/idService'); // görünən ID
const privacyService = require('../services/privacyService'); // parametrlər
const sessionService = require('../services/sessionService'); // YENİ: cihazlar / sessiyalar
const twoFactorService = require('../services/twoFactorService'); // YENİ: 2FA
const verificationService = require('../services/verificationService'); // YENİ: e-poçt təsdiqi
const abuseService = require('../services/abuseService'); // YENİ: bir IP-dən çox hesab
const notificationService = require('../services/notificationService'); // YENİ: təhlükəsizlik bildirişi
const { permissionsOf, isStaff } = require('../utils/permissions'); // YENİ: admin panel səlahiyyətləri
const { signToken, signTwoFactorToken, verifyTwoFactorToken } = require('../utils/token'); // token (tokenVersion + sessiya)
const ApiError = require('../utils/ApiError'); // xəta sinfi
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 12); // vaxt hücumuna qarşı saxta hash

const publicUser = (u) => ({ // giriş edən istifadəçinin öz məlumatı
  id: u._id, publicId: u.publicId || null, username: u.username, bio: u.bio || '', avatarUrl: u.avatarUrl || '', city: u.city || '', country: u.country || '',
  role: u.role, balance: u.balance, clan: u.clan || null, level: u.level, xp: u.xp, rating: u.rating ?? 1000,
  cosmetics: shopService.cosmeticsOf(u), settings: privacyService.settingsOf(u), notify: notificationService.settingsOf(u),
  security: { emailVerified: !!u.emailVerified, phoneVerified: !!u.phoneVerified, twoFactorEnabled: !!u.twoFactorEnabled }, // YENİ
  mutedUntil: u.mutedUntil && u.mutedUntil > new Date() ? u.mutedUntil : null, // YENİ
  ...(isStaff(u.role) ? { permissions: permissionsOf(u.role) } : {}), // YENİ: admin panelin hansı bölmələri görünsün
});

async function issue(user, req) { // YENİ: sessiya + token
  const { sid } = await sessionService.create(user, req);
  return signToken(user, { sid });
}

const register = asyncHandler(async (req, res) => {
  const { username, password } = req.body;
  const ip = sessionService.clientIp(req);
  await abuseService.checkRegistration(ip); // YENİ: bir şəbəkədən çox hesab (bot) qarşısı
  const passwordHash = await bcrypt.hash(password, 12);
  let user;
  try {
    user = await User.create({ username, passwordHash, registerIp: ip });
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, 'Bu istifadəçi adı artıq mövcuddur');
    throw e;
  }
  user.publicId = await idService.ensureUserPublicId(user._id);
  abuseService.afterRegistration(user, ip).catch(() => {}); // eyni IP-də başqa hesablar varsa moderatora siqnal
  const token = await issue(user, req);
  res.status(201).json({ success: true, data: { token, user: publicUser(user) } });
});

async function registerFailure(user) { // YENİ: səhv şifrə sayğacı və müvəqqəti kilid
  const u = await User.findByIdAndUpdate(user._id, { $inc: { failedLogins: 1 } }, { new: true }).select('+failedLogins');
  if (u && u.failedLogins >= env.LOGIN_MAX_FAILS) {
    const until = new Date(Date.now() + env.LOGIN_LOCK_MIN * 60000);
    await User.updateOne({ _id: user._id }, { $set: { lockUntil: until, failedLogins: 0 } });
    notificationService.notify(user._id, {
      category: 'security', type: 'login_locked', title: 'Çoxlu uğursuz giriş cəhdi',
      body: `Hesabınız ${env.LOGIN_LOCK_MIN} dəqiqəlik kilidləndi. Siz deyilsinizsə şifrənizi dəyişin.`,
    }).catch(() => {});
  }
}

const login = asyncHandler(async (req, res) => {
  const { username, password } = req.body;
  const user = await User.findOne({ usernameLower: username.toLowerCase() }).select('+passwordHash +lockUntil');
  if (user && user.lockUntil && user.lockUntil > new Date()) { // YENİ: brute-force kilidi
    const min = Math.ceil((user.lockUntil - Date.now()) / 60000);
    throw new ApiError(423, `Çoxlu səhv cəhd: ${min} dəqiqə sonra yenidən yoxlayın`);
  }
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH); // həmişə müqayisə (vaxt hücumuna qarşı)
  if (!user || !ok) {
    if (user) await registerFailure(user);
    throw new ApiError(401, 'İstifadəçi adı və ya şifrə yanlışdır');
  }
  if (user.isBanned) throw new ApiError(403, 'Hesabınız bloklanıb');
  if (user.suspendedUntil && user.suspendedUntil > new Date()) throw new ApiError(403, `Hesabınız ${user.suspendedUntil.toISOString()} tarixinədək dayandırılıb`, { suspendedUntil: user.suspendedUntil });
  await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockUntil: null } });
  if (user.twoFactorEnabled) { // YENİ: ikinci addım tələb olunur
    return res.json({ success: true, data: { twoFactorRequired: true, tempToken: signTwoFactorToken(user) } });
  }
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
  if (!user.publicId) user.publicId = await idService.ensureUserPublicId(user._id); // köhnə hesablar
  const token = await issue(user, req);
  res.json({ success: true, data: { token, user: publicUser(user) } });
});

const verifyTwoFactor = asyncHandler(async (req, res) => { // YENİ: girişin 2-ci addımı (tempToken + tətbiqdəki kod və ya ehtiyat kod)
  let payload;
  try { payload = verifyTwoFactorToken(req.body.tempToken); } catch (e) { throw new ApiError(401, 'Giriş müddəti bitib, yenidən daxil olun'); }
  const user = await User.findById(payload.sub).select('+lockUntil');
  if (!user || user.isBanned || (payload.tv || 0) !== (user.tokenVersion || 0)) throw new ApiError(401, 'Yenidən daxil olun');
  if (user.lockUntil && user.lockUntil > new Date()) throw new ApiError(423, 'Çoxlu səhv cəhd, bir az sonra yenidən yoxlayın');
  const r = await twoFactorService.verifyCode(user._id, req.body.code);
  if (!r.ok) { await registerFailure(user); throw new ApiError(401, 'Kod yanlışdır'); }
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date(), failedLogins: 0 } });
  if (!user.publicId) user.publicId = await idService.ensureUserPublicId(user._id);
  const token = await issue(user, req);
  res.json({ success: true, data: { token, user: publicUser(user), ...(r.method === 'backup' ? { backupCodesLeft: r.backupLeft } : {}) } });
});

const me = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { user: publicUser(req.user) } });
});

const logout = asyncHandler(async (req, res) => { // YENİ: yalnız bu cihazdan çıx
  await sessionService.revokeBySid(req.sid);
  res.json({ success: true, data: { loggedOut: true } });
});

const verifyEmail = asyncHandler(async (req, res) => { // YENİ: məktubdakı link (giriş tələb olunmur)
  res.json({ success: true, data: await verificationService.confirmEmail(req.body.token) });
});

module.exports = { register, login, verifyTwoFactor, me, logout, verifyEmail, publicUser };