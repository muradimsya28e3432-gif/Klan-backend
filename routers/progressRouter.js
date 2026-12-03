const express = require('express'); // express
const { z } = require('zod'); // yoxlama
const { validate } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const c = require('../controllers/progressController'); // controller

const router = express.Router();
router.use(protect);

const limit = z.coerce.number().int().min(1).max(100).default(20);

router.get('/me', c.myProgress); // XP, səviyyə, reytinq, yerim
router.get('/achievements', c.achievements); // nailiyyət + mövsüm və turnir medalları
router.get('/season', c.season); // aktiv + son 5 mövsüm (qısa)
router.get('/seasons', validate({ query: z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) }) }), c.seasonArchive); // mövsüm arxivi
router.get('/seasons/:number', validate({ params: z.object({ number: z.coerce.number().int().min(1).max(100000) }) }), c.seasonDetail); // mövsüm səhifəsi
router.get('/leaderboard/users', validate({ query: z.object({ by: z.enum(['season', 'level', 'gifted', 'rating', 'battles', 'streak']).default('season'), limit }) }), c.leaderboardUsers);
router.get('/leaderboard/period', validate({ query: z.object({ // gündəlik / həftəlik / aylıq reytinq (Bakı vaxtı)
  type: z.enum(['user', 'clan', 'team']).default('user'),
  period: z.enum(['day', 'week', 'month']).default('week'),
  kind: z.enum(['xp', 'season', 'rating', 'clanPoints']).optional(), // standart: user → season, clan → clanPoints, team → rating
  limit,
}) }), c.leaderboardPeriod);
router.get('/history', validate({ query: z.object({ kind: z.enum(['xp', 'season', 'rating']).optional(), page: z.coerce.number().int().min(1).default(1), limit }) }), c.pointHistory); // mənim xal tarixçəm
router.get('/clan-history', validate({ query: z.object({ kind: z.enum(['clanPoints', 'rating']).optional(), page: z.coerce.number().int().min(1).default(1), limit }) }), c.clanPointHistory); // klanımın xal tarixçəsi
router.get('/leaderboard/teams', validate({ query: z.object({ by: z.enum(['rating', 'wins']).default('rating'), limit }) }), c.leaderboardTeams); // komandalar
router.get('/leaderboard/cities', validate({ query: z.object({ // şəhərlər. YENİ: period=day|week|month (yalnız wins / points)
  by: z.enum(['wins', 'points', 'players', 'season']).default('wins'),
  period: z.enum(['all', 'day', 'week', 'month']).default('all'),
  limit,
}).refine((q) => q.period === 'all' || ['wins', 'points'].includes(q.by), { message: 'Dövri şəhər cədvəli yalnız wins və ya points üzrədir', path: ['by'] }) }), c.leaderboardCities);
router.get('/leaderboard/clans', validate({ query: z.object({ by: z.enum(['season', 'total', 'rating', 'streak', 'fund']).default('season'), limit }) }), c.leaderboardClans);

module.exports = router;