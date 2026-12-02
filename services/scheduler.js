// Fon taymeri: vaxtı bitən döyüşləri bitirir, çağırışları bağlayır, turnirləri başladır/irəlilədir, mağaza keşini yeniləyir
const Duel = require('../models/Duel'); // döyüşlər
const duelService = require('./duelService'); // bitirmə
const battleService = require('./battleService'); // çağırışlar
const tournamentService = require('./tournamentService'); // turnirlər
const shopService = require('./shopService'); // mağaza keşi

let timer = null;
let busy = false; // əvvəlki addım bitməyibsə yenisi başlamasın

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
    await step('yarımçıq hesablaşmalar', async () => { // server hesablaşma zamanı çökübsə davam et (idempotentdir)
      const stuck = await Duel.find({ status: 'settling', updatedAt: { $lte: new Date(now.getTime() - 60000) } }).select('_id').limit(20).lean();
      for (const d of stuck) await duelService.finishDuel(d._id).catch((e) => console.error('⚠️ Hesablaşma bərpası:', e.message));
    });
    await step('turnirlər', () => tournamentService.tick());
    await step('mağaza keşi', () => shopService.refreshCache());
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