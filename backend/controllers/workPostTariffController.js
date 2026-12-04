const WorkPostTariff = require('../models/WorkPostTariff');
const { cleanBlock } = require('../utils/workMission');

const MAX_CONTENT = 20000;

function isAdmin(req) {
  return req.user?.role === 'admin';
}

exports.getNote = async (req, res) => {
  try {
    const doc = await WorkPostTariff.findOne({ key: 'default' }).select('content').lean();
    res.json({ success: true, content: doc?.content || '' });
  } catch (error) {
    console.error('work-posts tariffs get', error);
    res.status(500).json({ success: false, error: 'Impossible de charger les tarifs.' });
  }
};

exports.saveNote = async (req, res) => {
  try {
    if (!isAdmin(req)) {
      return res.status(403).json({
        success: false,
        error: 'Seul le site peut modifier les tarifs.'
      });
    }
    const content = cleanBlock(req.body?.content, MAX_CONTENT);
    const doc = await WorkPostTariff.findOneAndUpdate(
      { key: 'default' },
      { $set: { content }, $setOnInsert: { key: 'default' } },
      { new: true, upsert: true, runValidators: true }
    ).lean();
    res.json({ success: true, content: doc?.content || '' });
  } catch (error) {
    console.error('work-posts tariffs save', error);
    res.status(500).json({ success: false, error: 'Impossible d’enregistrer les tarifs.' });
  }
};
