const mongoose = require('mongoose'); // mongoose

const chatReadSchema = new mongoose.Schema( // qrup / klan çatında "son oxuduğum an"
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // kim
    key: { type: String, required: true, maxlength: 80 }, // "group:<id>" və ya "clan:<id>"
    lastReadAt: { type: Date, required: true }, // bu andan sonrakı mesajlar oxunmamış sayılır
  },
  { timestamps: true },
);

chatReadSchema.index({ user: 1, key: 1 }, { unique: true }); // hər çat üçün bir qeyd

module.exports = mongoose.model('ChatRead', chatReadSchema); // modeli verir