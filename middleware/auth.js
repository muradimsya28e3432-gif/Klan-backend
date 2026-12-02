const jwt = require('jsonwebtoken'); // JWT yoxlamaq üçün
const env = require('../config/env'); // gizli açar
const User = require('../models/User'); // istifadəçi modeli
const ApiError = require('../utils/ApiError'); // xəta sinfi
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

// dairəvi asılılığa qarşı lazım olanda yüklənir
const sessions = () => require('../services/sessionService');
const analytics = () => require('../services/analyticsService');

async function authenticateToken(token) { // tokeni yoxlayıb istifadəçini qaytarır (həm HTTP, həm socket üçün)
  if (!token || typeof token !== 'string') throw new ApiError(401, 'Giriş tələb olunur');
  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] }); // yalnız HS256 (alqoritm hücumuna qarşı)
  } catch (e) {
    throw new ApiError(401, 'Token etibarsızdır və ya vaxtı bitib');
  }
  if (payload.typ) throw new ApiError(401, 'Giriş tamamlanmayıb'); // YENİ: 2FA aralıq tokeni ilə API-yə daxil olmaq olmaz
  const user = await User.findById(payload.sub); // həmişə təzə məlumat
  if (!user) throw new ApiError(401, 'İstifadəçi tapılmadı');
  if ((payload.tv || 0) !== (user.tokenVersion || 0)) throw new ApiError(401, 'Sessiya bitib, yenidən daxil olun'); // şifrə dəyişib / bütün cihazlardan çıxılıb
  if (user.isBanned) throw new ApiError(403, 'Hesabınız bloklanıb');
  if (payload.sid && !(await sessions().isActive(payload.sid, user._id))) throw new ApiError(401, 'Bu cihazın sessiyası bağlanıb, yenidən daxil olun'); // YENİ: tək cihazdan çıxış
  if (user.suspendedUntil && user.suspendedUntil > new Date()) { // YENİ: müvəqqəti dayandırma
    throw new ApiError(403, `Hesabınız ${user.suspendedUntil.toISOString()} tarixinədək dayandırılıb`, { suspendedUntil: user.suspendedUntil });
  }
  user.$locals.sid = payload.sid || null; // YENİ: cari sessiya (cihazlar siyahısında "bu cihaz")
  return user;
}

const protect = asyncHandler(async (req, res, next) => { // qorunan marşrutlar üçün
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer') throw new ApiError(401, 'Giriş tələb olunur');
  req.user = await authenticateToken(token);
  req.sid = req.user.$locals.sid; // YENİ
  analytics().track(req.user._id); // YENİ: gündəlik aktivlik (DAU / MAU), gündə bir yazı
  next();
});

module.exports = { protect, authenticateToken };