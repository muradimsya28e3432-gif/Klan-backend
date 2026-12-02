// Döyüş formatları və istifadəçiyə göstərilən qaydalar (döyüş ekranında "Qaydalar" bölməsi)
const env = require('../config/env'); // pul modeli və etiraz müddəti

const FORMATS = {
  city: { label: 'Şəhər vs şəhər' },
  '1v1': { label: '1 vs 1' },
  '2v2': { label: '2 vs 2' },
  '5v5': { label: '5 vs 5' },
  clan: { label: 'Klan vs klan' },
  team: { label: 'Komanda vs komanda' },
};

function formatOf(d) { // köhnə sənədlərdə format yoxdur → növdən çıxarılır
  if (d.format) return d.format;
  const kind = d.kind || 'city';
  if (kind === 'city') return 'city';
  if (kind === 'user') return '1v1';
  if (kind === 'clan') return 'clan';
  return d.teamSize ? `${d.teamSize}v${d.teamSize}` : 'team';
}

function participation(d, format) { // kim iştirak edə / dəstəkləyə bilər
  switch (format) {
    case 'city': return `Yalnız profilində "${d.nameA}" və ya "${d.nameB}" şəhəri seçilmiş oyunçular öz şəhərini dəstəkləyə bilər.`;
    case '1v1': return 'İki oyunçu qarşılaşır. İzləyicilər istədikləri tərəfi dəstəkləyə bilər, iştirakçılar yalnız öz tərəfini.';
    case 'clan': return 'Yalnız iki klanın üzvləri iştirak edir və yalnız öz klanına xal qazandırır.';
    case '2v2':
    case '5v5': return `Hər tərəfdə ${d.teamSize || format[0]} nəfərlik sabit heyət oynayır. Yalnız heyətdəki oyunçular öz komandasına xal qazandırır; heyət döyüş başlayandan sonra dəyişmir.`;
    default: return 'Yalnız iki komandanın üzvləri iştirak edir və yalnız öz komandasına xal qazandırır.';
  }
}

function rewards(d) { // mükafat və pul qaydası
  const mode = d.payoutMode || env.BATTLE_PAYOUT_MODE;
  const base = (d.kind || 'city') === 'city'
    ? 'Qalib şəhər reytinqdə qələbə qazanır, qalib tərəfin dəstəkçiləri XP alır.'
    : 'Qalib tərəf reytinq (Elo), XP, nailiyyət və kubok qazanır.';
  if (mode === 'pool') {
    return `${base} Qalib tərəfin dəstəkçiləri ümumi fondu (platforma payı ${env.COMMISSION_PERCENT}% çıxılmaqla) töhfələrinə mütənasib bölüşür; heç-heçədə hamıya qaytarılır.`;
  }
  return `${base} Hədiyyələr dəstəkdir: tərəfə xal qazandırır, dəstəkçilərə pul ödənilmir və döyüş ləğv olunmasa geri qaytarılmır. Pul mükafatı yalnız turnirin əvvəlcədən açıqlanan sabit fondundan verilir.`;
}

function fundOf(d) { // YENİ: "Döyüş fondu" izahı (interfeysdə göstərmək üçün)
  const mode = d.payoutMode || env.BATTLE_PAYOUT_MODE;
  const current = (d.scoreA || 0) + (d.scoreB || 0);
  return {
    current, // qəpik
    source: 'Dəstəkçilərin bu döyüşə göndərdiyi hədiyyələrin cəmi.',
    rule: 'Hər hədiyyə öz qiyməti qədər seçilən tərəfin xalına və fonda əlavə olunur.',
    usage: mode === 'pool'
      ? `Döyüş bitəndə platforma payı (${env.COMMISSION_PERCENT}%) çıxılır, qalan məbləğ qalib tərəfin dəstəkçilərinə töhfələrinə mütənasib paylanır; heç-heçədə hamıya qaytarılır.`
      : 'Fond platforma gəliridir və pula çevrilib dəstəkçilərə paylanmır. Döyüş ləğv olunsa, bütün hədiyyələr göndərənlərə qaytarılır.',
    refundOnVoid: true,
  };
}

function rulesOf(d) { // tam qaydalar
  const format = formatOf(d);
  const tie = d.tournament
    ? 'Bərabərlikdə püşkdə yuxarı yerdə olan (kiçik seed) növbəti raunda keçir.'
    : 'Xallar bərabər olarsa nəticə heç-heçədir.';
  const review = env.DISPUTE_WINDOW_MIN > 0
    ? `Döyüş bitəndən sonra ${env.DISPUTE_WINDOW_MIN} dəqiqə ərzində iştirakçılar nəticəni təsdiqləyə və ya etiraz edə bilər. Etiraz olarsa nəticəni admin yoxlayır; bu müddətdə mükafatlar verilmir.`
    : 'Nəticə döyüş bitən kimi yekunlaşır.';
  return {
    format,
    formatLabel: FORMATS[format] ? FORMATS[format].label : format,
    participation: participation(d, format),
    scoring: 'Hər hədiyyə öz dəyəri qədər (qəpiklə) seçilən tərəfə xal əlavə edir. Xal tablosu canlı yenilənir.',
    winnerRule: d.endsAt
      ? 'Vaxt bitəndə daha çox xal toplayan tərəf qalib gəlir.'
      : 'Admin döyüşü bitirəndə daha çox xal toplayan tərəf qalib gəlir.',
    tieRule: tie,
    rating: (d.kind || 'city') === 'city' ? 'Şəhər duelləri Elo reytinqinə təsir etmir, şəhər reytinqində qələbə/məğlubiyyət kimi yazılır.' : `Nəticə Elo reytinqinə təsir edir (K=${require('../services/configService').get('rating.k')}, başlanğıc 1000).`, // K admin paneldən dəyişir
    rewards: rewards(d),
    review,
    fund: fundOf(d), // YENİ: döyüş fondu — mənbəyi, qaydası, cari məbləği, təyinatı
    durationMin: d.durationMin || null,
  };
}

module.exports = { FORMATS, formatOf, rulesOf };