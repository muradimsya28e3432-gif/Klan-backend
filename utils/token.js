const jwt = require('jsonwebtoken'); // token
const env = require('../config/env'); // açar

// tv = tokenVersion: şifrə dəyişəndə və ya "bütün cihazlardan çıx" deyəndə artır, köhnə tokenlər etibarsız olur
// sid = sessiya ID-si (YENİ): cihazlar siyahısı və tək cihazdan çıxış üçün
const signToken = (user, { sid } = {}) => jwt.sign(
  { sub: String(user._id), tv: user.tokenVersion || 0, ...(sid ? { sid } : {}) },
  env.JWT_SECRET,
  { algorithm: 'HS256', expiresIn: env.JWT_EXPIRES_IN },
);

// YENİ: 2FA addımı üçün qısa ömürlü token (yalnız /api/auth/2fa/verify qəbul edir)
const signTwoFactorToken = (user) => jwt.sign({ sub: String(user._id), tv: user.tokenVersion || 0, typ: '2fa' }, env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m' });

const verifyTwoFactorToken = (token) => {
  const p = jwt.verify(String(token || ''), env.JWT_SECRET, { algorithms: ['HS256'] });
  if (p.typ !== '2fa') throw new Error('Yanlış token növü');
  return p;
};

module.exports = { signToken, signTwoFactorToken, verifyTwoFactorToken };