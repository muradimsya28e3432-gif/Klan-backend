const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const c = require('../controllers/battleController'); // controller

const router = express.Router();
router.use(protect);

const challengeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } }); // çağırış spamına qarşı
const idParams = z.object({ id: objectId });
const durationBody = z.object({ durationMin: z.number().int().min(5).max(180).default(15) }).strict().default({}); // 5-180 dəqiqə

// Hədiyyə göndərmək üçün: POST /api/duels/:id/gift (bütün döyüş növləri üçün eynidir)
router.get('/', validate({ query: z.object({
  kind: z.enum(['city', 'user', 'clan', 'team']).optional(),
  status: z.enum(['active', 'finished']).default('active'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}) }), c.list); // açıq siyahı
router.get('/mine', c.mine); // mənim döyüşlərim
router.get('/incoming', c.incoming); // gələn çağırışlar
router.post('/challenge/user/:userId', challengeLimiter, validate({ params: z.object({ userId: objectId }), body: durationBody }), c.challengeUser); // oyunçunu çağır
router.post('/challenge/clan/:clanId', challengeLimiter, validate({ params: z.object({ clanId: objectId }), body: durationBody }), c.challengeClan); // klanı çağır
router.post('/challenge/team/:groupId', challengeLimiter, validate({ // komanda döyüşü: qrup vs qrup (sahib/admin)
  params: z.object({ groupId: objectId }),
  body: z.object({ fromGroupId: objectId, durationMin: z.number().int().min(5).max(180).default(15) }).strict(),
}), c.challengeTeam);
router.post('/:id/accept', validate({ params: idParams }), c.accept); // qəbul
router.post('/:id/decline', validate({ params: idParams }), c.decline); // rədd
router.post('/:id/cancel', validate({ params: idParams }), c.cancel); // geri götür

module.exports = router;