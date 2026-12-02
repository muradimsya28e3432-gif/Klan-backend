// YENİ: hesab təhlükəsizliyi — cihazlar (sessiyalar), iki addımlı doğrulama, e-poçt və telefon təsdiqi
const sessionService = require('../services/sessionService'); // sessiyalar
const twoFactorService = require('../services/twoFactorService'); // 2FA
const verificationService = require('../services/verificationService'); // təsdiq
const User = require('../models/User'); // istifadəçi
const socket = require('../services/socket'); // çıxarılan cihazın canlı bağlantısı
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const overview = asyncHandler(async (req, res) => { // təhlükəsizlik səhifəsi bir sorğuda
  const [sessions, twoFactor, u] = await Promise.all([
    sessionService.list(req.user._id, req.sid),
    twoFactorService.status(req.user._id),
    User.findById(req.user._id).select('email emailVerified phone phoneVerified lastLoginAt').lean(),
  ]);
  res.json({ success: true, data: { sessions, twoFactor, verification: verificationService.status(u), lastLoginAt: u.lastLoginAt || null } });
});

// ---------- Cihazlar ----------
const sessions = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await sessionService.list(req.user._id, req.sid) });
});
const revokeSession = asyncHandler(async (req, res) => { // bir cihazdan çıxış
  const data = await sessionService.revoke(req.user._id, req.params.id);
  res.json({ success: true, data });
});
const revokeOthers = asyncHandler(async (req, res) => { // bu cihazdan başqa hamısı
  const data = await sessionService.revokeOthers(req.user._id, req.sid);
  if (!req.sid) socket.disconnectUser(String(req.user._id)); // köhnə tokenlə (sessiyasız) çağırılıbsa
  res.json({ success: true, data });
});

// ---------- 2FA ----------
const twoFactorStatus = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await twoFactorService.status(req.user._id) });
});
const twoFactorSetup = asyncHandler(async (req, res) => { // QR üçün otpauthUrl + əl ilə yazmaq üçün açar
  res.json({ success: true, data: await twoFactorService.setup(req.user._id) });
});
const twoFactorEnable = asyncHandler(async (req, res) => { // { code } → ehtiyat kodlar (bir dəfə göstərilir)
  res.json({ success: true, data: await twoFactorService.enable(req.user._id, req.body.code) });
});
const twoFactorDisable = asyncHandler(async (req, res) => { // { password, code }
  res.json({ success: true, data: await twoFactorService.disable(req.user._id, req.body.password, req.body.code) });
});
const twoFactorBackup = asyncHandler(async (req, res) => { // { password, code } → yeni ehtiyat kodlar
  res.json({ success: true, data: await twoFactorService.regenerateBackup(req.user._id, req.body.password, req.body.code) });
});

// ---------- E-poçt / telefon təsdiqi ----------
const verificationStatus = asyncHandler(async (req, res) => {
  const u = await User.findById(req.user._id).select('email emailVerified phone phoneVerified').lean();
  res.json({ success: true, data: verificationService.status(u) });
});
const startEmail = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await verificationService.startEmail(req.user._id, req.body.email) });
});
const startPhone = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await verificationService.startPhone(req.user._id, req.body.phone) });
});
const confirmPhone = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await verificationService.confirmPhone(req.user._id, req.body.code) });
});

module.exports = {
  overview, sessions, revokeSession, revokeOthers,
  twoFactorStatus, twoFactorSetup, twoFactorEnable, twoFactorDisable, twoFactorBackup,
  verificationStatus, startEmail, startPhone, confirmPhone,
};