const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const { getGlobal, getPrivate, conversations, send, unread, markRead, reportMessage, deleteMessage } = require('../controllers/chatController');

const router = express.Router();
router.use(protect);

const sendLimiter = rateLimit({ windowMs: 10 * 1000, limit: 6, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } });
const readLimiter = rateLimit({ windowMs: 10 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } });
const reportLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Saatda ən çox 10 şikayət göndərə bilərsiniz' } });
const historyQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.string().datetime().optional(), // köhnə mesajlar üçün (ISO tarix)
});

const readBody = z.object({ scope: z.enum(['private', 'group', 'clan']), id: objectId.optional() }).strict()
  .refine((b) => b.scope === 'clan' || !!b.id, { message: 'id tələb olunur', path: ['id'] });

// YENİ (PDF §8, §10): şəxsi çatda istifadəçi seçilməyibsə mesaj ümumi çata DÜŞMƏMƏLİDİR.
// scope göndərilirsə: private → "to" mütləqdir; global → "to" olmamalıdır. scope yoxdursa köhnə davranış (to varsa şəxsi).
const sendBody = z.object({
  text: z.string().min(1).max(300),
  to: objectId.optional(),
  scope: z.enum(['global', 'private']).optional(),
}).strict()
  .refine((b) => b.scope !== 'private' || !!b.to, { message: 'Şəxsi mesaj üçün əvvəlcə istifadəçi seçin', path: ['to'] })
  .refine((b) => b.scope !== 'global' || !b.to, { message: 'Ümumi çat mesajında alıcı olmamalıdır', path: ['to'] });

router.get('/global', validate({ query: historyQuery }), getGlobal);
router.get('/conversations', validate({ query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }) }), conversations); // söhbətlər siyahısı
router.get('/private/:userId', validate({ params: z.object({ userId: objectId }), query: historyQuery }), getPrivate);
router.post('/', sendLimiter, validate({ body: sendBody }), send);

router.get('/unread', unread);
router.post('/read', readLimiter, validate({ body: readBody }), markRead);
router.post('/messages/:id/report', reportLimiter, validate({
  params: z.object({ id: objectId }),
  body: z.object({ reason: z.enum(['spam', 'abuse', 'harassment', 'inappropriate', 'other']), note: z.string().trim().max(300).optional() }).strict(),
}), reportMessage);
router.delete('/messages/:id', readLimiter, validate({ params: z.object({ id: objectId }) }), deleteMessage); // öz mesajını sil (moderator: istənilən)

module.exports = router;