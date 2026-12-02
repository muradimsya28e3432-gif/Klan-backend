const jwt = require('jsonwebtoken'); // JWT yoxlamaq üçün
const env = require('../config/env'); // gizli açar
const User = require('../models/User'); // istifadəçi modeli
const ApiError = require('../utils/ApiError'); // xəta sinfi
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

async function authenticateToken(token) { // tokeni yoxlayıb istifadəçini qaytarır (həm HTTP, həm socket üçün)
  if (!token || typeof token !== 'string') throw new ApiError(401, 'Giriş tələb olunur');
  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] }); // yalnız HS256 (alqoritm hücumuna qarşı)
  } catch (e) {
    throw new ApiError(401, 'Token etibarsızdır və ya vaxtı bitib');
  }
  const user = await User.findById(payload.sub); // həmişə təzə məlumat
  if (!user) throw new ApiError(401, 'İstifadəçi tapılmadı');
  if ((payload.tv || 0) !== (user.tokenVersion || 0)) throw new ApiError(401, 'Sessiya bitib, yenidən daxil olun'); // YENİ: şifrə dəyişib / bütün cihazlardan çıxılıb
  if (user.isBanned) throw new ApiError(403, 'Hesabınız bloklanıb');
  return user;
}

const protect = asyncHandler(async (req, res, next) => { // qorunan marşrutlar üçün
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer') throw new ApiError(401, 'Giriş tələb olunur');
  req.user = await authenticateToken(token);
  next();
});

module.exports = { protect, authenticateToken };