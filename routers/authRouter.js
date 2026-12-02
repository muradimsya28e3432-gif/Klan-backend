const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // sorğu limiti
const { z } = require('zod'); // yoxlama
const { validate } = require('../middleware/validate'); // validasiya middleware
const { protect } = require('../middleware/auth'); // token yoxlaması
const { register, login, verifyTwoFactor, me, logout, verifyEmail } = require('../controllers/authController'); // controller-lər

const router = express.Router(); // router

const authLimiter = rateLimit({ // brute-force-a qarşı: 15 dəqiqədə 20 cəhd (IP üzrə; hesab üzrə kilid controller-dədir)
  windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false,
  message: { success: false, message: 'Çox cəhd etdiniz, bir az sonra yenidən yoxlayın' },
});
const registerLimiter = rateLimit({ // YENİ: saatda 5 qeydiyyat (bot qarşısı)
  windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false,
  message: { success: false, message: 'Çox qeydiyyat cəhdi, sonra yenidən yoxlayın' },
});

const username = z.string().trim().min(3, 'Ad ən az 3 simvol').max(20, 'Ad ən çox 20 simvol').regex(/^[\p{L}0-9_]+$/u, 'Yalnız hərf, rəqəm və _'); // ad qaydası
const password = z.string().min(8, 'Şifrə ən az 8 simvol').max(72, 'Şifrə ən çox 72 simvol'); // şifrə qaydası (bcrypt limiti 72)

router.post('/register', registerLimiter, authLimiter, validate({ body: z.object({ username, password }).strict() }), register); // qeydiyyat
router.post('/login', authLimiter, validate({ body: z.object({ username, password }).strict() }), login); // giriş (2FA aktivdirsə: { twoFactorRequired, tempToken })
router.post('/2fa/verify', authLimiter, validate({ body: z.object({ // YENİ: girişin 2-ci addımı
  tempToken: z.string().min(10).max(1000),
  code: z.string().trim().min(6).max(12), // 6 rəqəmli kod və ya ehtiyat kod (ABCD-EFGH)
}).strict() }), verifyTwoFactor);
router.post('/verify-email', authLimiter, validate({ body: z.object({ token: z.string().trim().min(20).max(200) }).strict() }), verifyEmail); // YENİ: məktubdakı link
router.get('/me', protect, me); // mənim məlumatım
router.post('/logout', protect, logout); // YENİ: bu cihazdan çıx

module.exports = router; // xaricə verir