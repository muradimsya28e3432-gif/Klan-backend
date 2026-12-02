// YENİ: hesab təhlükəsizliyi — /api/security (cihazlar, 2FA, e-poçt / telefon təsdiqi)
const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const c = require('../controllers/securityController'); // controller

const router = express.Router();
router.use(protect);

const codeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox cəhd etdiniz, bir az gözləyin' } });
const sendLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Saatda ən çox 5 kod / məktub göndərmək olar' } });
const code = z.string().trim().min(6).max(12);
const password = z.string().min(1).max(72);

router.get('/', c.overview); // hamısı bir sorğuda

router.get('/sessions', c.sessions); // cihazlarım
router.delete('/sessions/:id', validate({ params: z.object({ id: objectId }) }), c.revokeSession); // bir cihazdan çıx
router.post('/sessions/revoke-others', c.revokeOthers); // digər bütün cihazlardan çıx

router.get('/2fa', c.twoFactorStatus);
router.post('/2fa/setup', codeLimiter, c.twoFactorSetup);
router.post('/2fa/enable', codeLimiter, validate({ body: z.object({ code }).strict() }), c.twoFactorEnable);
router.post('/2fa/disable', codeLimiter, validate({ body: z.object({ password, code }).strict() }), c.twoFactorDisable);
router.post('/2fa/backup-codes', codeLimiter, validate({ body: z.object({ password, code }).strict() }), c.twoFactorBackup);

router.get('/verification', c.verificationStatus);
router.post('/verification/email', sendLimiter, validate({ body: z.object({ email: z.string().trim().email('E-poçt yanlışdır').max(120) }).strict() }), c.startEmail);
router.post('/verification/phone', sendLimiter, validate({ body: z.object({ phone: z.string().trim().min(8).max(20) }).strict() }), c.startPhone);
router.post('/verification/phone/confirm', codeLimiter, validate({ body: z.object({ code: z.string().trim().regex(/^\d{6}$/, '6 rəqəmli kod') }).strict() }), c.confirmPhone);

module.exports = router;