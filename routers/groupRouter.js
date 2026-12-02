const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token yoxlaması
const c = require('../controllers/groupController'); // controller

const router = express.Router(); // router
router.use(protect); // giriş tələb olunur

const sendLimiter = rateLimit({ windowMs: 10 * 1000, limit: 6, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } }); // 10 san-də 6 mesaj
const createLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Saatda ən çox 5 qrup yarada bilərsiniz' } }); // qrup spamına qarşı
const writeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sorğu' } }); // üzv idarəsi

const idParams = z.object({ id: objectId }); // qrup ID
const memberParams = z.object({ id: objectId, userId: objectId }); // qrup + üzv ID
const groupName = z.string().trim().min(2).max(30).regex(/^[\p{L}0-9_ ]+$/u, 'Yalnız hərf, rəqəm, _ və boşluq'); // qrup adı
const urlOrEmpty = z.string().trim().max(300).refine((v) => v === '' || /^https:\/\/\S+$/i.test(v), 'Yalnız https:// ünvanı olmalıdır'); // şəkil

router.get('/', c.list); // qruplarım
router.post('/', createLimiter, validate({ body: z.object({ name: groupName, memberIds: z.array(objectId).max(49).optional() }).strict() }), c.create); // qrup yarat

router.get('/:id', validate({ params: idParams }), c.getOne); // qrup + üzvlər
router.patch('/:id', writeLimiter, validate({ params: idParams, body: z.object({ name: groupName.optional(), avatarUrl: urlOrEmpty.optional() }).strict().refine((o) => Object.keys(o).length > 0, 'Heç nə dəyişdirilməyib') }), c.update); // ad / şəkil
router.delete('/:id', writeLimiter, validate({ params: idParams }), c.remove); // qrupu sil (sahib)

router.post('/:id/members', writeLimiter, validate({ params: idParams, body: z.object({ userIds: z.array(objectId).min(1).max(49) }).strict() }), c.addMembers); // üzv əlavə et
router.delete('/:id/members/:userId', writeLimiter, validate({ params: memberParams }), c.removeMember); // üzvü çıxar
router.patch('/:id/members/:userId/role', writeLimiter, validate({ params: memberParams, body: z.object({ role: z.enum(['admin', 'member']) }).strict() }), c.setRole); // rol (sahib)
router.post('/:id/leave', writeLimiter, validate({ params: idParams }), c.leave); // qrupdan çıx

router.get('/:id/messages', validate({ params: idParams, query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), before: z.string().datetime().optional() }) }), c.history); // mesajlar ("before" = ISO tarix, köhnə mesajlar üçün)
router.post('/:id/messages', sendLimiter, validate({ params: idParams, body: z.object({ text: z.string().min(1).max(300) }).strict() }), c.send); // mesaj göndər

module.exports = router; // xaricə verir