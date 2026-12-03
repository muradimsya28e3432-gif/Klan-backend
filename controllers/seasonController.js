const seasonService = require('../services/seasonService'); // mövsüm
const auditService = require('../services/auditService'); // YENİ: audit jurnalı (PDF §9)
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const end = asyncHandler(async (req, res) => { // mövsümü bitir (admin)
  const data = await seasonService.endSeason();
  auditService.log(req, 'season.end', { // YENİ: konsol yox, admin paneldəki audit jurnalına
    targetType: 'season', targetId: data ? data.number : '',
    meta: data ? { number: data.number, winners: (data.winners || []).map((w) => ({ place: w.place, username: w.username, points: w.points })), topClan: data.topClan || null } : {},
  });
  res.json({ success: true, data });
});

const list = asyncHandler(async (req, res) => { // bütün mövsümlər (admin)
  res.json({ success: true, data: await seasonService.listSeasons(50) });
});

module.exports = { end, list };