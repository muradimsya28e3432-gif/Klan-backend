const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token yoxlaması
const c = require('../controllers/clanController'); // controller-lər

const router = express.Router(); // router
router.use(protect); // giriş tələb olunur

const paging = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) }); // səhifələmə
const idParams = z.object({ id: objectId }); // ID parametri
const userParams = z.object({ userId: objectId }); // üzv ID
const annParams = z.object({ annId: objectId }); // elan ID
const codeParams = z.object({ code: z.string().trim().min(6).max(12).regex(/^[A-Za-z0-9]+$/) }); // dəvət kodu
const urlOrEmpty = z.string().trim().max(300).refine((v) => v === '' || /^https:\/\/\S+$/i.test(v), 'Yalnız https:// ünvanı olmalıdır'); // loqo/üz qabığı

const codeLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox cəhd etdiniz, bir az gözləyin' } }); // kod təxminetməyə qarşı
const writeLimiter = rateLimit({ windowMs: 10 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } }); // elan spamına qarşı

const settingsBody = z.object({
  name: z.string().trim().min(3).max(24).regex(/^[\p{L}0-9_ ]+$/u, 'Yalnız hərf, rəqəm, _ və boşluq').optional(), // YENİ: klan adını dəyiş
  description: z.string().trim().max(200).optional(),
  rules: z.string().trim().max(1000).optional(),
  logoUrl: urlOrEmpty.optional(),
  coverUrl: urlOrEmpty.optional(),
  joinPolicy: z.enum(['open', 'request', 'closed']).optional(),
  minLevel: z.number().int().min(1).max(100).optional(),
}).strict().refine((o) => Object.keys(o).length > 0, 'Heç nə dəyişdirilməyib');

// ⚠️ Sabit marşrutlar ("/me...", "/leave", "/join-by-code", "/invite/...", "/requests/...") MÜTLƏQ "/:id"-dən əvvəl olmalıdır
router.get('/', validate({ query: paging }), c.list); // klanlar siyahısı
router.post('/', validate({ body: z.object({ name: z.string().trim().min(3).max(24).regex(/^[\p{L}0-9_ ]+$/u, 'Yalnız hərf, rəqəm, _ və boşluq') }).strict() }), c.create); // yarat
router.post('/leave', c.leave); // klandan çıx
router.post('/join-by-code', codeLimiter, validate({ body: z.object({ code: z.string().trim().min(6).max(12).regex(/^[A-Za-z0-9]+$/) }).strict() }), c.joinByCode); // kodla qoşul
router.get('/invite/:code', codeLimiter, validate({ params: codeParams }), c.previewInvite); // YENİ: dəvət linkindən klan önizləməsi

// Mənim klanım
router.get('/me', c.myClan); // mənim klanımın tam profili
router.patch('/me/settings', validate({ body: settingsBody }), c.updateSettings); // parametrlər (lider)
router.post('/me/invite', validate({ body: z.object({ expiresInDays: z.number().int().min(1).max(30).nullable().optional() }).strict() }), c.createInvite); // dəvət kodu yarat
router.delete('/me/invite', c.revokeInvite); // dəvət kodunu ləğv et
router.post('/me/transfer', validate({ body: z.object({ userId: objectId }).strict() }), c.transferLeadership); // liderliyi ötür
router.patch('/me/members/:userId/role', validate({ params: userParams, body: z.object({ role: z.enum(['deputy', 'officer', 'member']) }).strict() }), c.setRole); // rol təyin et
router.post('/me/members/:userId/kick', validate({ params: userParams }), c.kick); // üzvü çıxar
router.get('/me/announcements', c.listAnnouncements); // elanlar
router.post('/me/announcements', writeLimiter, validate({ body: z.object({ title: z.string().trim().max(80).optional(), text: z.string().trim().min(1).max(1000), pinned: z.boolean().optional() }).strict() }), c.createAnnouncement); // elan yaz
router.delete('/me/announcements/:annId', validate({ params: annParams }), c.deleteAnnouncement); // elanı sil
router.post('/me/announcements/:annId/pin', validate({ params: annParams, body: z.object({ pinned: z.boolean() }).strict() }), c.pinAnnouncement); // sanc

// Müraciətlər
router.get('/requests/incoming', c.incomingRequests); // gələn istəklər
router.get('/requests/mine', c.myRequests); // mənim göndərdiyim istəklər
router.delete('/requests/:id', validate({ params: idParams }), c.cancelRequest); // YENİ: öz istəyimi geri götür
router.post('/requests/:id/accept', validate({ params: idParams }), c.acceptRequest); // qəbul et
router.post('/requests/:id/reject', validate({ params: idParams }), c.rejectRequest); // rədd et

// Konkret klan
router.get('/:id', validate({ params: idParams }), c.getOne); // qısa məlumat
router.get('/:id/profile', validate({ params: idParams }), c.getProfile); // tam profil
router.get('/:id/members', validate({ params: idParams }), c.members); // üzvlər + göstəricilər
router.get('/:id/history', validate({ params: idParams, query: paging.extend({ type: z.enum(['duel', 'tournament', 'season', 'event']).optional() }) }), c.history); // tarixçə (Döyüşlər / Turnirlər / Tarixçə)
router.get('/:id/battles', validate({ params: idParams, query: paging.extend({ status: z.enum(['active', 'pending', 'finished']).default('active') }) }), c.battles); // YENİ: Döyüşlər bölməsi
router.get('/:id/tournaments', validate({ params: idParams, query: paging.extend({ status: z.enum(['active', 'finished']).default('active') }) }), c.tournaments); // YENİ: Turnirlər bölməsi
router.post('/:id/join', validate({ params: idParams }), c.join); // qoşul / istək göndər

module.exports = router; // xaricə verir