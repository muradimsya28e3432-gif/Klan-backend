// Elo reytinqi: fərdi döyüşlər (User.rating) və klan qarşılaşmaları (Clan.rating)
const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // klan
const ChatGroup = require('../models/ChatGroup'); // komanda (qrup)

const BASE = 1000; // başlanğıc reytinq
const K = 32; // dəyişmə sürəti

const expected = (ra, rb) => 1 / (1 + 10 ** ((rb - ra) / 400)); // A-nın gözlənilən nəticəsi

function calc(ra, rb, winner) { // [A dəyişikliyi, B dəyişikliyi]
  const score = winner === 'A' ? 1 : winner === 'B' ? 0 : 0.5;
  const d = Math.round(K * (score - expected(ra, rb)));
  return [d, d === 0 ? 0 : -d];
}

async function apply(Model, aId, bId, winner) {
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
  }
  return { deltaA, deltaB };
}

const applyUsers = (aId, bId, winner) => apply(User, aId, bId, winner);
const applyClans = (aId, bId, winner) => apply(Clan, aId, bId, winner);
const applyTeams = (aId, bId, winner) => apply(ChatGroup, aId, bId, winner);

module.exports = { BASE, K, expected, calc, applyUsers, applyClans, applyTeams };