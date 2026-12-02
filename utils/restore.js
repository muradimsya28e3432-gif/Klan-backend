// Bərpa (və bərpa sınağı): backup qovluğunu BAŞQA bazaya yükləyir və sayları manifestlə müqayisə edir.
// İstifadə: node utils/restore.js <backup_qovluğu> --uri="mongodb+srv://.../klanaz_restore_test" [--drop]
// Təhlükəsizlik: --uri işlək bazanın (MONGO_URI) eynisidirsə, --force olmadan işləmir.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const env = require('../config/env');
const mongoose = require('mongoose');

const EJSON = (mongoose.mongo.BSON && mongoose.mongo.BSON.EJSON) || require('bson').EJSON;
const arg = (name) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.split('=').slice(1).join('=') : null; };
const flag = (name) => process.argv.includes(`--${name}`);

(async () => {
  const dir = process.argv[2] && !process.argv[2].startsWith('--') ? path.resolve(process.argv[2]) : null;
  const uri = arg('uri');
  if (!dir || !fs.existsSync(path.join(dir, 'manifest.json'))) { console.error('İstifadə: node utils/restore.js <backup_qovluğu> --uri=<test bazası> [--drop]'); process.exit(1); }
  if (!uri) { console.error('❌ --uri mütləqdir (bərpa sınağını ayrıca test bazasında edin)'); process.exit(1); }
  if (uri === env.MONGO_URI && !flag('force')) { console.error('❌ Bu, işlək bazadır. Həqiqətən buraya yazmaq istəyirsinizsə --force əlavə edin'); process.exit(1); }
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 10000 }).asPromise();
  let ok = true;
  try {
    for (const [name, expected] of Object.entries(manifest.collections)) {
      const col = conn.db.collection(name);
      if (flag('drop')) await col.deleteMany({});
      const rl = readline.createInterface({ input: fs.createReadStream(path.join(dir, `${name}.jsonl`)), crlfDelay: Infinity });
      let batch = [];
      let inserted = 0;
      for await (const line of rl) {
        if (!line.trim()) continue;
        batch.push(EJSON.parse(line, { relaxed: false }));
        if (batch.length >= 1000) { await col.insertMany(batch, { ordered: false }).catch((e) => { if (e.code !== 11000) throw e; }); inserted += batch.length; batch = []; }
      }
      if (batch.length) { await col.insertMany(batch, { ordered: false }).catch((e) => { if (e.code !== 11000) throw e; }); inserted += batch.length; }
      const actual = await col.countDocuments();
      const match = actual >= expected;
      if (!match) ok = false;
      console.log(`${match ? '✅' : '❌'} ${name}: gözlənilən ${expected}, bazada ${actual} (yazılan ${inserted})`);
    }
    console.log(ok ? '🎉 Bərpa sınağı uğurludur' : '⚠️ Bəzi kolleksiyalarda say uyğun gəlmir');
    if (!ok) process.exitCode = 1;
  } catch (e) {
    console.error('❌ Bərpa xətası:', e.message);
    process.exitCode = 1;
  } finally {
    await conn.close();
  }
})();