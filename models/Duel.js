const mongoose = require('mongoose'); // mongoose

// Bütün döyüş növləri üçün vahid model:
//  city  – şəhərlərarası duel (admin yaradır, eyni anda 1 aktiv)
//  user  – fərdi döyüş (oyunçu vs oyunçu, çağırış → qəbul)
//  clan  – klan qarşılaşması (klan vs klan, lider/köməkçi çağırır)
//  team  – komanda döyüşü (qrup vs qrup, qrup sahibi/admini çağırır)
// Turnir matçları da user/clan növündədir (tournament sahəsi doludur).
const duelSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['city', 'user', 'clan', 'team'], default: 'city', index: true }, // növ (köhnə sənədlərdə yoxdur = city)
    nameA: { type: String, required: true, trim: true, maxlength: 30 }, // A tərəfin adı
    nameB: { type: String, required: true, trim: true, maxlength: 30 }, // B tərəfin adı
    refA: { type: mongoose.Schema.Types.ObjectId, default: null }, // A tərəf: User / Clan / ChatGroup ID (city-də null)
    refB: { type: mongoose.Schema.Types.ObjectId, default: null }, // B tərəf
    scoreA: { type: Number, default: 0, min: 0 }, // A xalı (qəpik)
    scoreB: { type: Number, default: 0, min: 0 }, // B xalı (qəpik)
    status: { type: String, enum: ['pending', 'active', 'settling', 'finished', 'cancelled'], default: 'active', index: true }, // vəziyyət
    winner: { type: String, enum: ['A', 'B', 'draw', null], default: null }, // qalib
    commission: { type: Number, default: 0, min: 0 }, // platforma komissiyası (qəpik)
    revenueBooked: { type: Boolean, default: false }, // gəlir yazılıb? (ikiqat yazılmanın qarşısı)
    resultsBooked: { type: Boolean, default: false }, // YENİ: reytinq/XP/klan nəticəsi yazılıb?
    voided: { type: Boolean, default: false }, // YENİ: ləğv edilib (bütün hədiyyələr qaytarılır)
    ratingDeltaA: { type: Number, default: null }, // YENİ: A tərəfin reytinq dəyişikliyi
    ratingDeltaB: { type: Number, default: null }, // YENİ: B tərəfin reytinq dəyişikliyi
    durationMin: { type: Number, min: 1, max: 1440 }, // YENİ: döyüş müddəti (dəqiqə)
    startedAt: { type: Date }, // YENİ: başlama
    endsAt: { type: Date, default: null }, // YENİ: avtomatik bitmə (city-də null = admin bitirir)
    expiresAt: { type: Date }, // YENİ: çağırışın qüvvədən düşmə vaxtı (pending)
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // YENİ: çağıran
    tournament: { type: mongoose.Schema.Types.ObjectId, ref: 'Tournament', default: null }, // YENİ: turnir matçıdırsa
    round: { type: Number }, // YENİ: turnir raundu
    slot: { type: Number }, // YENİ: raunddakı yer
    finishedAt: { type: Date }, // bitmə vaxtı
  },
  { timestamps: true },
);

duelSchema.index({ status: 1, endsAt: 1 }); // taymer: vaxtı bitən döyüşlər
duelSchema.index({ status: 1, expiresAt: 1 }); // vaxtı bitən çağırışlar
duelSchema.index({ kind: 1, status: 1, createdAt: -1 }); // siyahılar
duelSchema.index({ refA: 1, status: 1 }); // iştirakçının döyüşləri
duelSchema.index({ refB: 1, status: 1 });
duelSchema.index({ tournament: 1 }); // turnir matçları

duelSchema.virtual('pool').get(function () { return this.scoreA + this.scoreB; }); // ümumi fond

module.exports = mongoose.model('Duel', duelSchema);