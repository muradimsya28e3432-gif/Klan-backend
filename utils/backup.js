// Ehtiyat nüsxə: bütün kolleksiyaları backups/<tarix>/ qovluğuna EJSON sətirləri kimi yazır.
// İstifadə: node utils/backup.js            (config.env-dəki MONGO_URI)
//           node utils/backup.js --out=/yol   (başqa qovluq)
// Qeyd: MongoDB Atlas-da avtomatik "Cloud Backup"-ı da aktiv saxlayın — bu skript əlavə (ikinci) nüsxədir.
const fs = require('fs');
const path = require('path');
require('../config/env');
const mongoose = require('mongoose');
const { connectDB, disconnectDB } = require('../config/db');

const EJSON = (mongoose.mongo.BSON && mongoose.mongo.BSON.EJSON) || require('bson').EJSON;
const arg = (name) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.split('=').slice(1).join('=') : null; };

(async () => {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.resolve(arg('out') || path.join(__dirname, '..', 'backups'), stamp);
  try {
    await connectDB();
    fs.mkdirSync(dir, { recursive: true });
    const db = mongoose.connection.db;
    const cols = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.'));
    const manifest = { createdAt: new Date().toISOString(), database: db.databaseName, collections: {} };
    for (const name of cols) {
      const file = path.join(dir, `${name}.jsonl`);
      const out = fs.createWriteStream(file);
      let count = 0;
      for await (const doc of db.collection(name).find({})) {
        out.write(`${EJSON.stringify(doc, { relaxed: false })}\n`);
        count += 1;
      }
      await new Promise((r) => out.end(r));
      manifest.collections[name] = count;
      console.log(`✅ ${name}: ${count}`);
    }
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    console.log(`📦 Ehtiyat nüsxə hazırdır: ${dir}`);
  } catch (e) {
    console.error('❌ Ehtiyat nüsxə xətası:', e.message);
    process.exitCode = 1;
  } finally {
    await disconnectDB().catch(() => {});
  }
})();