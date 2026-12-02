const mongoose = require('mongoose'); // mongoose

const { ObjectId } = mongoose.Schema.Types;

const participantSchema = new mongoose.Schema({ // iştirakçı (oyunçu və ya klan)
  ref: { type: ObjectId, required: true }, // User / Clan ID
  name: { type: String, required: true, maxlength: 30 },
  rating: { type: Number, default: 1000 }, // püşk zamanı reytinq
  seed: { type: Number, default: null }, // püşk yeri (1 = ən güclü)
}, { _id: false });

const matchSchema = new mongoose.Schema({ // turnir cədvəlindəki bir xana
  round: { type: Number, required: true }, // 1 = ilk raund
  slot: { type: Number, required: true }, // raund daxilində sıra
  a: { type: Number, default: null }, // participants massivindəki indeks
  b: { type: Number, default: null },
  duel: { type: ObjectId, ref: 'Duel', default: null }, // matç döyüşü
  winner: { type: Number, default: null }, // qalibin indeksi
}, { _id: false });

const placeSchema = new mongoose.Schema({ ref: ObjectId, name: String }, { _id: false });

const tournamentSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 3, maxlength: 40 },
    kind: { type: String, enum: ['user', 'clan'], required: true }, // fərdi və ya klan turniri
    size: { type: Number, enum: [4, 8, 16, 32], required: true }, // maksimum iştirakçı
    status: { type: String, enum: ['registration', 'running', 'finished', 'cancelled'], default: 'registration', index: true },
    matchMinutes: { type: Number, default: 30, min: 5, max: 1440 }, // hər matçın müddəti
    startsAt: { type: Date, default: null }, // avtomatik başlama (null = admin başladır)
    prizeXp: { type: Number, default: 300, min: 0, max: 10000 }, // qalibə XP (ikinciyə yarısı)
    minLevel: { type: Number, default: 1, min: 1, max: 100 }, // qeydiyyat şərti (oyunçu / klan səviyyəsi)
    participants: { type: [participantSchema], default: [] },
    participantCount: { type: Number, default: 0, min: 0 },
    matches: { type: [matchSchema], default: [] },
    rounds: { type: Number, default: 0 }, // raund sayı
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