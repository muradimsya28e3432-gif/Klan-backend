const jwt = require('jsonwebtoken'); // token
const env = require('../config/env'); // açar

// tv = tokenVersion: şifrə dəyişəndə və ya "bütün cihazlardan çıx" deyəndə artır, köhnə tokenlər etibarsız olur
const signToken = (user) => jwt.sign({ sub: String(user._id), tv: user.tokenVersion || 0 }, env.JWT_SECRET, { algorithm: 'HS256', expiresIn: env.JWT_EXPIRES_IN });

module.exports = { signToken };