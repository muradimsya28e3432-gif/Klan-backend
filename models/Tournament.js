const mongoose = require('mongoose'); // mongoose

const { ObjectId } = mongoose.Schema.Types;

const participantSchema = new mongoose.Schema({ // iştirakçı (oyunçu və ya klan)
  ref: { type: ObjectId, required: true }, // User / Clan ID
  name: { type: String, required: true, maxlength: 30 },
  rating: { type: Number, default: 1000 },
  seed: { type: Number, default: null },
}, { _id: false });

const matchSchema = new mongoose.Schema({ // turnir cədvəlindəki bir xana
  round: { type: Number, required: true },
  slot: { type: Number, required: true },
  a: { type: Number, default: null },
  b: { type: Number, default: null },
  duel: { type: ObjectId, ref: 'Duel', default: null },
  winner: { type: Number, default: null },
}, { _id: false });

const placeSchema = new mongoose.Schema({ ref: ObjectId, name: String }, { _id: false });

const tournamentSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 3, maxlength: 40 },
    kind: { type: String, enum: ['user', 'clan'], required: true },
    size: { type: Number, enum: [4, 8, 16, 32], required: true },
    status: { type: String, enum: ['registration', 'running', 'finished', 'cancelled'], default: 'registration', index: true },
    period: { type: String, enum: ['once', 'daily', 'weekly', 'monthly', 'season'], default: 'once', index: true }, // YENİ: təkrarlanma növü
    schedule: { type: ObjectId, ref: 'TournamentSchedule', default: null }, // YENİ: avtomatik yaradan cədvəl
    season: { type: Number, default: null }, // YENİ: mövsümi turnirin mövsümü
    matchMinutes: { type: Number, default: 30, min: 5, max: 1440 },
    startsAt: { type: Date, default: null },
    prizeXp: { type: Number, default: 300, min: 0, max: 10000 },
    // ---------- YENİ: sabit pul mükafatı (mərc deyil: əvvəlcədən açıqlanır, platforma hesabından ayrılır) ----------
    prizePool: { type: Number, default: 0, min: 0, validate: { validator: Number.isInteger, message: 'Mükafat fondu tam ədəd (qəpik) olmalıdır' } },
    prizeSplit: { type: [Number], default: undefined }, // faizlə: [1-ci yer, 2-ci yer, 3-cü yer (iki yarımfinalçı bölüşür)]
    prizeReserved: { type: Boolean, default: false }, // fond platforma balansından ayrılıb
    prizeSettled: { type: Boolean, default: false }, // fond paylanıb və ya geri qaytarılıb
    minLevel: { type: Number, default: 1, min: 1, max: 100 },
    participants: { type: [participantSchema], default: [] },
    participantCount: { type: Number, default: 0, min: 0 },
    matches: { type: [matchSchema], default: [] },
    rounds: { type: Number, default: 0 },
    currentRound: { type: Number, default: 0 },
    winner: { type: placeSchema, default: null },
    runnerUp: { type: placeSchema, default: null },
    createdBy: { type: ObjectId, ref: 'User', required: true },
    startedAt: { type: Date },
    finishedAt: { type: Date },
  },
  { timestamps: true },
);

tournamentSchema.index({ status: 1, startsAt: 1 });
tournamentSchema.index({ 'participants.ref': 1 });

module.exports = mongoose.model('Tournament', tournamentSchema);