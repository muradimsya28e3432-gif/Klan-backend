const bcrypt = require('bcryptjs'); // şifrə hash-i
const jwt = require('jsonwebtoken'); // token
const env = require('../config/env'); // konfiqurasiya
const User = require('../models/User'); // istifadəçi modeli
const shopService = require('../services/shopService'); // YENİ: geyindirilmiş kosmetika
const ApiError = require('../utils/ApiError'); // xəta sinfi
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 12); // vaxt hücumuna qarşı saxta hash

const signToken = (user) => jwt.sign({ sub: String(user._id) }, env.JWT_SECRET, { algorithm: 'HS256', expiresIn: env.JWT_EXPIRES_IN });

const publicUser = (u) => ({ // giriş edən istifadəçinin öz məlumatı
  id: u._id, username: u.username, bio: u.bio || '', avatarUrl: u.avatarUrl || '', role: u.role, balance: u.balance, clan: u.clan || null,
  level: u.level, xp: u.xp, rating: u.rating ?? 1000, cosmetics: shopService.cosmeticsOf(u), // YENİ
});

const register = asyncHandler(async (req, res) => {
  const { username, password } = req.body;
  const passwordHash = await bcrypt.hash(password, 12);
  let user;
  try {
    user = await User.create({ username, passwordHash });
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, 'Bu istifadəçi adı artıq mövcuddur');
    throw e;
  }
  res.status(201).json({ success: true, data: { token: signToken(user), user: publicUser(user) } });
});

const login = asyncHandler(async (req, res) => {
  const { username, password } = req.body;
  const user = await User.findOne({ usernameLower: username.toLowerCase() }).select('+passwordHash');
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH); // həmişə müqayisə (vaxt hücumuna qarşı)
  if (!user || !ok) throw new ApiError(401, 'İstifadəçi adı və ya şifrə yanlışdır');
  if (user.isBanned) throw new ApiError(403, 'Hesabınız bloklanıb');
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } }); // tam save() yox: köhnə sənədlərdə validasiya problemi olmasın
  res.json({ success: true, data: { token: signToken(user), user: publicUser(user) } });
});

const me = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { user: publicUser(req.user) } });
});

module.exports = { register, login, me, publicUser };