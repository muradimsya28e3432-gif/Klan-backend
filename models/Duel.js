const mongoose = require('mongoose'); // mongoose

// Bütün döyüş növləri üçün vahid model:
//  city  – şəhərlərarası duel (admin yaradır, eyni anda 1 aktiv; yalnız həmin şəhərin sakinləri dəstəkləyir)
//  user  – fərdi döyüş, 1 vs 1 (oyunçu vs oyunçu, çağırış → qəbul)
//  clan  – klan qarşılaşması (klan vs klan, lider/köməkçi çağırır)
//  team  – komanda döyüşü, 2 vs 2 və ya 5 vs 5 (qrup vs qrup, sabit heyətlə)
// Turnir matçları da user/clan növündədir (tournament sahəsi doludur).
//
// Vəziyyətlər: pending → active → review (etiraz müddəti) → [disputed → admin qərarı] → settling → finished / cancelled
const rosterSchema = new mongoose.Schema({ // komanda döyüşündə oynayan heyət
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  username: { type: String, required: true, maxlength: 20 },
}, { _id: false });

const resolutionSchema = new mongoose.Schema({ // admin qərarı (etiraz olunmuş nəticə)
  action: { type: String, enum: ['uphold', 'override', 'void'] }, // saxla / dəyiş / ləğv et
  winner: { type: String, enum: ['A', 'B', 'draw', null], default: null },
  note: { type: String, maxlength: 300, default: '' },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  at: { type: Date },
}, { _id: false });

const duelSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['city', 'user', 'clan', 'team'], default: 'city', index: true }, // növ (köhnə sənədlərdə yoxdur = city)
    format: { type: String, enum: ['city', '1v1', '2v2', '5v5', 'clan', 'team'], default: null }, // YENİ: göstərilən format (köhnə sənədlərdə növdən çıxarılır)
    teamSize: { type: Number, enum: [2, 5, null], default: null }, // YENİ: komanda döyüşündə hər tərəfdə oyunçu sayı
    rosterA: { type: [rosterSchema], default: undefined }, // YENİ: A komandasının heyəti
    rosterB: { type: [rosterSchema], default: undefined }, // YENİ: B komandasının heyəti
    nameA: { type: String, required: true, trim: true, maxlength: 30 }, // A tərəfin adı
    nameB: { type: String, required: true, trim: true, maxlength: 30 }, // B tərəfin adı
    refA: { type: mongoose.Schema.Types.ObjectId, default: null }, // A tərəf: User / Clan / ChatGroup ID (city-də null)
    refB: { type: mongoose.Schema.Types.ObjectId, default: null }, // B tərəf
    scoreA: { type: Number, default: 0, min: 0 }, // A xalı (qəpik)
    scoreB: { type: Number, default: 0, min: 0 }, // B xalı (qəpik)
    lastScoreAt: { type: Date, default: null }, // YENİ: xal tablosunun son yenilənmə vaxtı
    status: { type: String, enum: ['pending', 'active', 'review', 'disputed', 'settling', 'finished', 'cancelled'], default: 'active', index: true }, // vəziyyət
    winner: { type: String, enum: ['A', 'B', 'draw', null], default: null }, // yekun qalib
    provisionalWinner: { type: String, enum: ['A', 'B', 'draw', null], default: null }, // YENİ: etiraz müddətində göstərilən ilkin nəticə
    settleWinner: { type: String, enum: ['A', 'B', 'draw', null], default: null }, // YENİ: hesablaşmada istifadə olunan qalib (admin dəyişə bilər)
    reviewUntil: { type: Date, default: null }, // YENİ: etiraz müddətinin sonu
    confirmedA: { type: Boolean, default: false }, // YENİ: A tərəfi nəticəni təsdiqlədi
    confirmedB: { type: Boolean, default: false }, // YENİ: B tərəfi nəticəni təsdiqlədi
    disputeCount: { type: Number, default: 0, min: 0 }, // YENİ: açıq etirazların sayı
    resolution: { type: resolutionSchema, default: null }, // YENİ: admin qərarı
    payoutMode: { type: String, enum: ['support', 'pool', null], default: null }, // YENİ: döyüş başlayanda qüvvədə olan pul modeli
    commission: { type: Number, default: 0, min: 0 }, // platforma payı (qəpik)
    revenueBooked: { type: Boolean, default: false }, // gəlir yazılıb? (ikiqat yazılmanın qarşısı)
    resultsBooked: { type: Boolean, default: false }, // reytinq/XP/klan nəticəsi yazılıb?
    voided: { type: Boolean, default: false }, // ləğv edilib (bütün hədiyyələr qaytarılır)
    ratingDeltaA: { type: Number, default: null }, // A tərəfin reytinq dəyişikliyi
    ratingDeltaB: { type: Number, default: null }, // B tərəfin reytinq dəyişikliyi
    durationMin: { type: Number, min: 1, max: 10080 }, // döyüş müddəti (dəqiqə)
    startedAt: { type: Date }, // başlama
    endsAt: { type: Date, default: null }, // avtomatik bitmə (city-də null = admin bitirir)
    endedAt: { type: Date, default: null }, // YENİ: döyüşün faktiki bitmə anı (etiraz müddəti bundan sonra başlayır)
    expiresAt: { type: Date }, // çağırışın qüvvədən düşmə vaxtı (pending)
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // çağıran
    tournament: { type: mongoose.Schema.Types.ObjectId, ref: 'Tournament', default: null }, // turnir matçıdırsa
    round: { type: Number }, // turnir raundu
    slot: { type: Number }, // raunddakı yer
    finishedAt: { type: Date }, // yekunlaşma vaxtı
  },
  { timestamps: true },
);

duelSchema.index({ status: 1, endsAt: 1 }); // taymer: vaxtı bitən döyüşlər
duelSchema.index({ status: 1, expiresAt: 1 }); // vaxtı bitən çağırışlar
duelSchema.index({ status: 1, reviewUntil: 1 }); // YENİ: etiraz müddəti bitənlər
duelSchema.index({ kind: 1, status: 1, createdAt: -1 }); // siyahılar
duelSchema.index({ refA: 1, status: 1 }); // iştirakçının döyüşləri
duelSchema.index({ refB: 1, status: 1 });
duelSchema.index({ refA: 1, refB: 1, finishedAt: -1 }); // YENİ: əvvəlki qarşılaşmalar
duelSchema.index({ 'rosterA.user': 1, status: 1 }); // YENİ: oyunçunun komanda döyüşləri
duelSchema.index({ 'rosterB.user': 1, status: 1 });
duelSchema.index({ tournament: 1 }); // turnir matçları

duelSchema.virtual('pool').get(function () { return this.scoreA + this.scoreB; }); // ümumi fond

module.exports = mongoose.model('Duel', duelSchema);