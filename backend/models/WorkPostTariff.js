const mongoose = require('mongoose');

const workPostTariffSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, default: 'default' },
  content: { type: String, default: '', maxlength: 20000 }
}, { timestamps: true });

module.exports = mongoose.model('WorkPostTariff', workPostTariffSchema);
