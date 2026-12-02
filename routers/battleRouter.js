const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const c = require('../controllers/battleController'); // controller

const router = express.Router();
router.use(protect);

const challengeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } }); // çağırış spamına qarşı
const disputeLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Saatda ən çox 10 etiraz göndərə bilərsiniz' } }); // YENİ
const idParams = z.object({ id: objectId });
const duration = z.number().int().min(5).max(180).default(15); // 5-180 dəqiqə
const durationBody = z.object({ durationMin: duration }).strict().default({});
const roster = z.array(objectId).min(2).max(5); // YENİ: heyət (2 və ya 5 oyunçu)
const urlOrEmpty = z.string().trim().max(300).refine((v) => v === '' || /^https:\/\/\S+$/i.test(v), 'Yalnız https:// ünvanı olmalıdır');

// Hədiyyə göndərmək üçün: POST /api/duels/:id/gift (bütün döyüş növləri üçün eynidir)
// ⚠️ Sabit marşrutlar ("/mine", "/incoming", "/challenge/...") "/:id"-dən əvvəl olmalıdır
router.get('/', validate({ query: z.object({
  kind: z.enum(['city', 'user', 'clan', 'team']).optional(),
  status: z.enum(['active', 'review', 'finished']).default('active'), // YENİ: review = nəticəsi təsdiq / admin qərarı gözləyən
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}) }), c.list); // açıq siyahı
router.get('/mine', c.mine); // mənim döyüşlərim
router.get('/incoming', c.incoming); // gələn çağırışlar
router.post('/challenge/user/:userId', challengeLimiter, validate({ params: z.object({ userId: objectId }), body: durationBody }), c.challengeUser); // 1 vs 1
router.post('/challenge/clan/:clanId', challengeLimiter, validate({ params: z.object({ clanId: objectId }), body: durationBody }), c.challengeClan); // klan vs klan
router.post('/challenge/team/:groupId', challengeLimiter, validate({ // YENİ: 2 vs 2 / 5 vs 5 (qrup sahibi/admini, sabit heyət)
  params: z.object({ groupId: objectId }),
  body: z.object({ fromGroupId: objectId, size: z.union([z.literal(2), z.literal(5)]), roster, durationMin: duration }).strict()
    .refine((b) => b.roster.length === b.size, { message: 'Heyətdəki oyunçu sayı formata uyğun olmalıdır', path: ['roster'] }),
}), c.challengeTeam);

router.get('/:id', validate({ params: idParams }), c.detail); // YENİ: döyüş ekranı
router.get('/:id/stats', validate({ params: idParams }), c.stats); // YENİ: dəstəkçilər, ən çox töhfə verənlər
router.get('/:id/head-to-head', validate({ params: idParams, query: z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) }) }), c.headToHead); // YENİ: əvvəlki görüşlər
router.post('/:id/accept', validate({ params: idParams, body: z.object({ roster: roster.optional() }).strict().default({}) }), c.accept); // qəbul (komanda döyüşündə heyət)
router.post('/:id/decline', validate({ params: idParams }), c.decline); // rədd
router.post('/:id/cancel', validate({ params: idParams }), c.cancel); // geri götür
router.post('/:id/confirm', validate({ params: idParams }), c.confirm); // YENİ: nəticəni təsdiqlə
router.post('/:id/dispute', disputeLimiter, validate({ // YENİ: nəticəyə etiraz
  params: idParams,
  body: z.object({
    reason: z.enum(['cheating', 'technical', 'wrong_result', 'rules', 'other']),
    note: z.string().trim().max(500).optional(),
    evidenceUrl: urlOrEmpty.optional(),
  }).strict(),
}), c.dispute);

module.exports = router;