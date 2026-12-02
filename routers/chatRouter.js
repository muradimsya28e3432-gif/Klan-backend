const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token yoxlaması
const { getGlobal, getPrivate, send, unread, markRead, reportMessage } = require('../controllers/chatController'); // controller-lər

const router = express.Router(); // router
router.use(protect); // giriş tələb olunur

const sendLimiter = rateLimit({ windowMs: 10 * 1000, limit: 6, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } }); // 10 san-də 6 mesaj
const readLimiter = rateLimit({ windowMs: 10 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } }); // oxundu siqnalı
const reportLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Saatda ən çox 10 şikayət göndərə bilərsiniz' } }); // şikayət spamına qarşı
const limitQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }); // limit

const readBody = z.object({ scope: z.enum(['private', 'group', 'clan']), id: objectId.optional() }).strict()
  .refine((b) => b.scope === 'clan' || !!b.id, { message: 'id tələb olunur', path: ['id'] }); // klandan başqa id lazımdır

router.get('/global', validate({ query: limitQuery }), getGlobal); // ümumi çat
router.get('/private/:userId', validate({ params: z.object({ userId: objectId }), query: limitQuery }), getPrivate); // şəxsi çat
router.post('/', sendLimiter, validate({ body: z.object({ text: z.string().min(1).max(300), to: objectId.optional() }).strict() }), send); // mesaj göndər

router.get('/unread', unread); // YENİ: oxunmamış sayğaclar
router.post('/read', readLimiter, validate({ body: readBody }), markRead); // YENİ: çatı oxunmuş say
router.post('/messages/:id/report', reportLimiter, validate({ // YENİ: mesaj şikayəti
  params: z.object({ id: objectId }),
  body: z.object({ reason: z.enum(['spam', 'abuse', 'harassment', 'inappropriate', 'other']), note: z.string().trim().max(300).optional() }).strict(),
}), reportMessage);

module.exports = router; // xaricə verir