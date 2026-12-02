const mongoose = require('mongoose'); // mongoose

const historySchema = new mongoose.Schema( // klanın döyüş / turnir / mövsüm tarixçəsi
  {
    clan: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', required: true }, // klan
    type: { type: String, enum: ['duel', 'tournament', 'season', 'event'], required: true }, // növ
    title: { type: String, required: true, maxlength: 120 }, // başlıq (məs: "Bakı vs Gəncə")
    result: { type: String, enum: ['win', 'loss', 'draw', null], default: null }, // nəticə
    points: { type: Number, default: 0 }, // klanın bu hadisədəki töhfəsi / xalı
    refId: { type: String, maxlength: 64 }, // əlaqəli duel / mövsüm / turnir ID (təkrar yazılmasın deyə)
    data: { type: mongoose.Schema.Types.Mixed, default: {} }, // əlavə məlumat (tərəf, yer və s.)
  },
  { timestamps: true },
);

historySchema.index({ clan: 1, createdAt: -1 }); // tarixçə siyahısı
// eyni hadisə klan üçün iki dəfə yazılmasın (refId olanlar üçün)
historySchema.index({ clan: 1, type: 1, refId: 1 }, { unique: true, partialFilterExpression: { refId: { $type: 'string' } } });

module.exports = mongoose.model('ClanHistory', historySchema); // modeli verir