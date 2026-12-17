const Site = require('../models/Site');

function normalizeClosingTime(value, fallback = '20:30') {
  const raw = String(value || '').trim().toLowerCase().replace('h', ':');
  const match = raw.match(/^(\d{1,2})(?::(\d{1,2}))?$/);
  if (!match) return fallback;
  const hours = Number(match[1]);
  const minutes = Number(match[2] || 0);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours > 23 || minutes > 59) {
    return fallback;
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function sitePayload(site) {
  const plain = site.toObject ? site.toObject() : { ...site };
  plain.closingTime = normalizeClosingTime(plain.closingTime);
  return plain;
}

// Récupérer les informations du site
const getSite = async (req, res) => {
  try {
    let site = await Site.findOne({ isActive: true });
    
    if (!site) {
      // Créer un site par défaut s'il n'existe pas
      console.log('🏪 Création du site par défaut...');
      site = new Site({
        name: 'Boulangerie',
        city: 'Ville'
      });
      await site.save();
      console.log('✅ Site par défaut créé:', site);
    }
    
    res.json(sitePayload(site));
  } catch (error) {
    console.error('❌ Erreur lors de la récupération du site:', error);
    res.status(500).json({
      success: false,
      error: 'Erreur serveur lors de la récupération du site'
    });
  }
};

// Mettre à jour les informations du site
const updateSite = async (req, res) => {
  try {
    const { name, city, closingTime } = req.body;
    const nextClosingTime = normalizeClosingTime(closingTime);
    
    let site = await Site.findOne({ isActive: true });
    
    if (!site) {
      site = new Site({ name, city, closingTime: nextClosingTime });
    } else {
      site.name = name;
      site.city = city;
      site.closingTime = nextClosingTime;
    }
    
    await site.save();
    
    console.log('✅ Site mis à jour:', site);
    
    res.json({
      success: true,
      site: sitePayload(site),
      message: 'Site mis à jour avec succès'
    });
    
  } catch (error) {
    console.error('❌ Erreur lors de la mise à jour du site:', error);
    res.status(500).json({
      success: false,
      error: 'Erreur serveur lors de la mise à jour du site'
    });
  }
};

module.exports = {
  getSite,
  updateSite
};
