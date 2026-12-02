const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const { CITIES } = require('../utils/cities'); // YENİ: şəhər siyahısı
const {
  getMyProfile, updateMyProfile, getSettings, updateSettings, changePassword, logoutAll,
  getProfile, getByPublicId, search, toggleFollow, myFollowers, myFollowing, userFollowers, userFollowing, myGifts,
  userFriends, userAchievements,
} = require('../controllers/userController');

const router = express.Router();
router.use(protect);

const followLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } });
const passwordLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox cəhd etdiniz, bir az gözləyin' } });
const idParams = z.object({ id: objectId });
const AUDIENCE = z.enum(['everyone', 'friends', 'nobody']);

const searchQuery = z.object({
  q: z.string().trim().max(30).default('').refine((v) => v.length === 0 || v.length >= 2, 'Ən az 2 simvol'), // ad, U.../K... ID və ya daxili ID
  type: z.enum(['all', 'users', 'clans']).default('all'),
  limit: z.coerce.number().int().min(1).max(30).default(20),
});

const urlOrEmpty = z.string().trim().max(300).refine((v) => v === '' || /^https:\/\/\S+$/i.test(v), 'Yalnız https:// ünvanı olmalıdır');
const profileBody = z.object({
  bio: z.string().trim().max(200).optional(),
  avatarUrl: urlOrEmpty.optional(),
  city: z.string().trim().max(30).optional(), // boş = sil, əks halda siyahıdan (GET /api/users/cities)
  country: z.string().trim().regex(/^([A-Za-z]{2})?$/, 'Ölkə ISO kodu olmalıdır (məs: AZ)').optional(), // YENİ: boş = sil
}).strict().refine((o) => Object.keys(o).length > 0, 'Heç nə dəyişdirilməyib');

const settingsBody = z.object({ // YENİ: məxfilik parametrləri
  privateMessages: AUDIENCE.optional(),
  battleChallenges: AUDIENCE.optional(),
  userGifts: AUDIENCE.optional(),
  showInSearch: z.boolean().optional(),
  showGiftCollection: z.boolean().optional(),
  showLocation: z.boolean().optional(), // YENİ: ölkə və şəhər görünsün
  showFriends: AUDIENCE.optional(), // YENİ: dost siyahısını kim görsün
  showAchievements: z.boolean().optional(), // YENİ: nailiyyətlər görünsün
}).strict().refine((o) => Object.keys(o).length > 0, 'Heç nə dəyişdirilməyib');

const password = z.string().min(8, 'Şifrə ən az 8 simvol').max(72, 'Şifrə ən çox 72 simvol');

// ⚠️ "/me...", "/search", "/cities", "/id/..." marşrutları MÜTLƏQ "/:id"-dən əvvəl olmalıdır
router.get('/me', getMyProfile);
router.patch('/me', validate({ body: profileBody }), updateMyProfile);
router.get('/me/settings', getSettings); // YENİ
router.patch('/me/settings', validate({ body: settingsBody }), updateSettings); // YENİ
router.post('/me/password', passwordLimiter, validate({ body: z.object({ currentPassword: z.string().min(1).max(72), newPassword: password }).strict() }), changePassword); // YENİ
router.post('/me/logout-all', logoutAll); // YENİ: bütün cihazlardan çıx
router.get('/me/followers', myFollowers);
router.get('/me/following', myFollowing);
router.get('/me/gifts', myGifts);

router.get('/cities', (req, res) => res.json({ success: true, data: CITIES })); // YENİ: şəhər seçimi üçün
router.get('/search', validate({ query: searchQuery }), search);
router.get('/id/:code', validate({ params: z.object({ code: z.string().trim().min(7).max(8).regex(/^[A-Za-z0-9]+$/) }) }), getByPublicId); // YENİ: U.../K... ID ilə

router.get('/:id', validate({ params: idParams }), getProfile);
router.get('/:id/followers', validate({ params: idParams }), userFollowers);
router.get('/:id/following', validate({ params: idParams }), userFollowing);
router.get('/:id/friends', validate({ params: idParams }), userFriends); // YENİ: dost siyahısı (məxfilik nəzərə alınır)
router.get('/:id/achievements', validate({ params: idParams }), userAchievements); // YENİ: nailiyyət və medallar
router.post('/:id/follow', followLimiter, validate({ params: idParams }), toggleFollow);

module.exports = router;