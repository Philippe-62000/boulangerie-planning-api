const ApprenticePlanning = require('../models/ApprenticePlanning');

/** Jours du calendrier où l'apprenti n'est pas en magasin. */
const AWAY_KINDS = new Set(['cfa', 'examen']);
const TRAINING_KINDS = new Set(['cfa', 'examen', 'insitu']);

function siteKeyFromEnv() {
  const appBasePath = process.env.APP_BASE_PATH;
  if (appBasePath === '/lon') return 'lon';
  const corsOrigin = process.env.CORS_ORIGIN || '';
  return corsOrigin.includes('/lon') ? 'lon' : 'plan';
}

/**
 * Type de formation par jour (cfa, insitu, examen), par salarié.
 * Les dates sans type détaillé restent « cfa ».
 */
async function trainingKindByEmployee(dates, siteKey = siteKeyFromEnv()) {
  const dateSet = new Set((dates || []).map((item) => item.date).filter(Boolean));
  const plannings = await ApprenticePlanning.find(
    siteKey ? { $or: [{ siteKey }, { siteKey: { $exists: false } }] } : {}
  ).lean();
  const map = new Map();
  plannings.forEach((planning) => {
    const kinds = new Map();
    if (Array.isArray(planning.trainingEntries) && planning.trainingEntries.length) {
      planning.trainingEntries.forEach((entry) => {
        if (!entry?.date || !dateSet.has(entry.date)) return;
        const kind = TRAINING_KINDS.has(entry.kind) ? entry.kind : 'cfa';
        kinds.set(entry.date, kind);
      });
    } else {
      (planning.trainingDates || []).forEach((date) => {
        if (dateSet.has(date)) kinds.set(date, 'cfa');
      });
    }
    if (kinds.size) map.set(String(planning.employeeId), kinds);
  });
  return map;
}

/**
 * Dates ISO (YYYY-MM-DD) de formation hors magasin, par salarié,
 * d'après le calendrier apprenti (pas les cases « tous les mardis »).
 */
async function cfaDatesByEmployee(dates, siteKey = siteKeyFromEnv()) {
  const kinds = await trainingKindByEmployee(dates, siteKey);
  const map = new Map();
  kinds.forEach((byDate, employeeId) => {
    const away = new Set();
    byDate.forEach((kind, date) => {
      if (AWAY_KINDS.has(kind)) away.add(date);
    });
    if (away.size) map.set(employeeId, away);
  });
  return map;
}

/**
 * Tous les jours du calendrier (CFA, In Situ, période d'examen).
 * Ils prennent le même volume qu'un jour CFA (CFA7 si lun–ven sont tous en formation, sinon CFA8).
 * In Situ reste en magasin pour le solveur : ce n'est pas le jeu « hors magasin ».
 */
async function trainingDatesByEmployee(dates, siteKey = siteKeyFromEnv()) {
  const kinds = await trainingKindByEmployee(dates, siteKey);
  const map = new Map();
  kinds.forEach((byDate, employeeId) => {
    if (byDate.size) map.set(employeeId, new Set(byDate.keys()));
  });
  return map;
}

function weekFormationForEmployee(cfaMap, employeeId, dates) {
  const set = cfaMap.get(String(employeeId));
  const formationDayIndexes = [];
  const trainingDays = [];
  (dates || []).forEach((meta, index) => {
    if (set && meta?.date && set.has(meta.date)) {
      formationDayIndexes.push(index);
      if (meta.day) trainingDays.push(meta.day);
    }
  });
  return { formationDayIndexes, trainingDays };
}

module.exports = {
  AWAY_KINDS,
  siteKeyFromEnv,
  cfaDatesByEmployee,
  trainingDatesByEmployee,
  trainingKindByEmployee,
  weekFormationForEmployee
};
