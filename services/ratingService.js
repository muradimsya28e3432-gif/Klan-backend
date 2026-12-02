// Elo reytinqi: fərdi döyüşlər (User.rating), klan qarşılaşmaları (Clan.rating), komandalar (ChatGroup.rating)
// YENİ: K əmsalı admin paneldən dəyişdirilir (configService "rating.k"), hər dəyişiklik tarixçəyə yazılır
const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // klan
const ChatGroup = require('../models/ChatGroup'); // komanda (qrup)
const config = require('./configService'); // K əmsalı
const ledger = require('./ledgerService'); // tarixçə

const BASE = 1000; // başlanğıc reytinq
const K = 32; // standart (cari dəyər: config.get('rating.k'))

const expected = (ra, rb) => 1 / (1 + 10 ** ((rb - ra) / 400)); // A-nın gözlənilən nəticəsi

function calc(ra, rb, winner, k = config.get('rating.k')) { // [A dəyişikliyi, B dəyişikliyi]
  const score = winner === 'A' ? 1 : winner === 'B' ? 0 : 0.5;
  const d = Math.round(k * (score - expected(ra, rb)));
  return [d, d === 0 ? 0 : -d];
}

async function apply(Model, ownerType, aId, bId, winner, ref) {
  if (!aId || !bId) return { deltaA: 0, deltaB: 0 };
  await Model.updateMany({ _id: { $in: [aId, bId] }, rating: { $exists: false } }, { $set: { rating: BASE } }); // köhnə sənədlər: $inc boş sahəni 0-dan saymasın
  const docs = await Model.find({ _id: { $in: [aId, bId] } }).select('rating').lean();
  const get = (id) => { const d = docs.find((x) => String(x._id) === String(id)); return d && Number.isFinite(d.rating) ? d.rating : BASE; };
  const [deltaA, deltaB] = calc(get(aId), get(bId), winner);
  if (deltaA !== 0) {
    await Promise.all([
      Model.updateOne({ _id: aId }, { $inc: { rating: deltaA } }),
      Model.updateOne({ _id: bId }, { $inc: { rating: deltaB } }),
    ]);
    ledger.log(aId, ownerType, 'rating', deltaA, 'battle', ref);
    ledger.log(bId, ownerType, 'rating', deltaB, 'battle', ref);
  }
  return { deltaA, deltaB };
}

const applyUsers = (aId, bId, winner, ref) => apply(User, 'user', aId, bId, winner, ref);
const applyClans = (aId, bId, winner, ref) => apply(Clan, 'clan', aId, bId, winner, ref);
const applyTeams = (aId, bId, winner, ref) => apply(ChatGroup, 'team', aId, bId, winner, ref);

module.exports = { BASE, K, expected, calc, applyUsers, applyClans, applyTeams };