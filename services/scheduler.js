// Fon taymeri (YENİ: müddətli əşyalar, xal qaydaları, hədiyyə kataloqu): vaxtı bitən döyüşləri bitirir (etiraz müddətinə keçirir), etiraz müddəti bitən nəticələri yekunlaşdırır, çağırışları bağlayır, təkrarlanan turnirləri yaradır, turnirləri başladır/irəlilədir, mağaza keşini yeniləyir
const Duel = require('../models/Duel'); // döyüşlər
const duelService = require('./duelService'); // bitirmə
const battleService = require('./battleService'); // çağırışlar
const tournamentService = require('./tournamentService'); // turnirlər
const shopService = require('./shopService'); // mağaza keşi
const scheduleService = require('./scheduleService'); // təkrarlanan turnirlər
const idService = require('./idService'); // köhnə istifadəçilərə görünən ID
const clanService = require('./clanService'); // köhnə klanlara görünən ID
const Clan = require('../models/Clan'); // klan
const configService = require('./configService'); // YENİ: xal qaydaları (çox serverli qurulumda dəyişiklik çatsın)
const giftCatalogService = require('./giftCatalogService'); // YENİ: hədiyyə kataloqu dəyişiklikləri

let timer = null;
let busy = false; // əvvəlki addım bitməyibsə yenisi başlamasın
let lastCatalogAt = 0; // YENİ

const step = async (name, fn) => { try { await fn(); } catch (e) { console.error(`⚠️ Taymer (${name}):`, e.message); } };

async function tick() {
  if (busy) return;
  busy = true;
  try {
    const now = new Date();
    await step('çağırışlar', () => battleService.expirePending());
    await step('vaxtı bitən döyüşlər', async () => {
      const due = await Duel.find({ status: 'active', endsAt: { $ne: null, $lte: now } }).select('_id').sort({ endsAt: 1 }).limit(50).lean();
      for (const d of due) await duelService.finishDuel(d._id).catch((e) => console.error('⚠️ Döyüş bitirmə:', e.message));
    });
    await step('etiraz müddəti bitən nəticələr', () => duelService.finalizeExpiredReviews(50)); // YENİ: etiraz yoxdursa nəticə yekunlaşır
    await step('yarımçıq hesablaşmalar', async () => { // server hesablaşma zamanı çökübsə davam et (idempotentdir)
      const stuck = await Duel.find({ status: 'settling', updatedAt: { $lte: new Date(now.getTime() - 60000) } }).select('_id').limit(20).lean();
      for (const d of stuck) await duelService.finishDuel(d._id).catch((e) => console.error('⚠️ Hesablaşma bərpası:', e.message));
    });
    await step('turnir cədvəlləri', () => scheduleService.tick()); // gündəlik / həftəlik / aylıq / mövsümi
    await step('turnirlər', () => tournamentService.tick());
    await step('istifadəçi ID-ləri', () => idService.backfillUserIds(200));
    await step('klan ID-ləri', async () => { // axtarışda K... ilə tapılsın
      const clans = await Clan.find({ $or: [{ publicId: { $exists: false } }, { publicId: null }] }).select('_id publicId').limit(100);
      for (const c of clans) await clanService.ensurePublicId(c);
    });
    await step('mağaza keşi', () => shopService.refreshCache());
    await step('müddəti bitən əşyalar', () => shopService.expireItems(200)); // YENİ: müddətli əşyalar avtomatik çıxarılır
    await step('xal qaydaları', () => configService.refreshIfStale(60000)); // YENİ
    if (Date.now() - lastCatalogAt > 60000) { // YENİ: dəqiqədə bir
      lastCatalogAt = Date.now();
      await step('hədiyyə kataloqu', () => giftCatalogService.load());
    }
  } finally {
    busy = false;
  }
}

function start(intervalMs) {
  if (timer) return;
  timer = setInterval(tick, intervalMs);
  timer.unref(); // proses bağlanmasına mane olmasın
  tick();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { start, stop, tick };