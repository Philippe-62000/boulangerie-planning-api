const assert = require('assert');
const hours = require('../services/staffPlanningHours');

assert.strictEqual(hours.formatHours(39), '39h');
assert.strictEqual(hours.formatHours(39 + 1 / 60), '39h01');
assert.strictEqual(hours.formatHours(5 + 10 / 60), '5h10');
assert.strictEqual(hours.formatHours(8.5), '8h30');
assert.strictEqual(hours.formatHours((310 + 540 + 510 + 310 + 481) / 60), '35h51');

const settings = hours.defaultSettings();
const days = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'].map((day, i) => ({
  day,
  date: `2026-09-2${i}`
}));
const cells = {
  Lundi: { kind: 'shifts', shifts: [{ startTime: '08:00', endTime: '13:40' }] },
  Mardi: { kind: 'code', code: 'REPOS' },
  Mercredi: { kind: 'shifts', shifts: [{ startTime: '11:00', endTime: '20:30' }] },
  Jeudi: { kind: 'shifts', shifts: [{ startTime: '09:00', endTime: '18:00' }] },
  Vendredi: { kind: 'shifts', shifts: [{ startTime: '09:00', endTime: '14:40' }] },
  Samedi: { kind: 'shifts', shifts: [{ startTime: '11:59', endTime: '20:30' }] },
  Dimanche: { kind: 'code', code: 'REPOS' }
};
const computed = days.map((meta) => hours.computeDay(cells[meta.day], meta, settings, 39));
const sum = hours.summarizeDays(computed, 39, settings);
assert.strictEqual(hours.formatHours(sum.weeklyPaidHours), '35h51');

const leftoverCp = computed.map((day) => (
  day.day === 'Lundi' ? { ...day, cpHours: 3.15 } : day
));
const sumClean = hours.summarizeDays(leftoverCp, 39, settings);
assert.strictEqual(hours.formatHours(sumClean.weeklyPaidHours), '35h51');
assert.strictEqual(sumClean.weeklyCpHours, 0);

const noon = days.map((meta) => hours.computeDay(
  meta.day === 'Samedi'
    ? { kind: 'shifts', shifts: [{ startTime: '12:00', endTime: '20:30' }] }
    : cells[meta.day],
  meta,
  settings,
  39
));
assert.strictEqual(hours.formatHours(hours.summarizeDays(noon, 39, settings).weeklyPaidHours), '35h50');

assert.strictEqual(hours.formatClockHours(26 / 60), '00.26');
assert.strictEqual(hours.formatClockHours(0.43), '00.26');
assert.strictEqual(hours.formatClockHours(1.5), '01.30');
assert.strictEqual(hours.parseClockHours('00.26'), 26 / 60);
assert.strictEqual(hours.parseClockHours('0.26'), 26 / 60);
assert.strictEqual(hours.parseClockHours('00,26'), 26 / 60);
assert.strictEqual(hours.parseClockHours('1.30'), 1.5);
assert.strictEqual(hours.parseClockHours('01.30'), 1.5);
assert.strictEqual(hours.parseClockHours('0h26'), 26 / 60);
assert.strictEqual(hours.parseClockHours('-00.26'), -26 / 60);
assert.ok(Number.isNaN(hours.parseClockHours('00.99')));

const paidWeek = 35 + 26 / 60;
assert.strictEqual(hours.formatHours(paidWeek), '35h26');
assert.strictEqual(
  hours.formatHours(hours.hoursFromMinutes(
    hours.minutesFromHours(paidWeek) - hours.minutesFromHours(hours.parseClockHours('00.26'))
  )),
  '35h'
);
assert.strictEqual(
  hours.formatHours(hours.parseClockHours('00.26')),
  '0h26'
);

const restSettings = hours.defaultSettings();
const sunday2030 = hours.computeDay(
  { kind: 'shifts', shifts: [{ startTime: '11:00', endTime: '20:30' }] },
  { day: 'Dimanche', date: '2026-10-04' },
  restSettings,
  35
);
const monday0600 = hours.computeDay(
  { kind: 'shifts', shifts: [{ startTime: '06:00', endTime: '14:00' }] },
  { day: 'Lundi', date: '2026-10-05' },
  restSettings,
  35
);
const monday0800 = hours.computeDay(
  { kind: 'shifts', shifts: [{ startTime: '08:00', endTime: '14:00' }] },
  { day: 'Lundi', date: '2026-10-05' },
  restSettings,
  35
);
const acrossShort = hours.summarizeDays(
  [monday0600],
  35,
  restSettings,
  [],
  { previousDay: sunday2030 }
);
assert.strictEqual(
  acrossShort.days[0].alerts.filter((alert) => alert.type === 'min_rest').length,
  1,
  '20h30 -> 06h00 doit alerter (9h30 < 11h)'
);
assert.ok(acrossShort.days[0].alerts.find((alert) => alert.type === 'min_rest').message.includes('9h30'));

const acrossOk = hours.summarizeDays(
  [monday0800],
  35,
  restSettings,
  [],
  { previousDay: sunday2030 }
);
assert.strictEqual(
  acrossOk.days[0].alerts.filter((alert) => alert.type === 'min_rest').length,
  0,
  '20h30 -> 08h00 ne doit pas alerter (11h30)'
);

const sundayWarned = hours.summarizeDays(
  [sunday2030],
  35,
  restSettings,
  [],
  { nextDay: monday0600 }
);
assert.strictEqual(
  sundayWarned.days[0].alerts.filter((alert) => alert.type === 'min_rest').length,
  1,
  'dimanche 20h30 doit alerter si le lundi suivant commence à 06h'
);

const saturday2030 = hours.computeDay(
  { kind: 'shifts', shifts: [{ startTime: '12:00', endTime: '20:30' }] },
  { day: 'Samedi', date: '2026-10-03' },
  restSettings,
  35
);
const sunday0600 = hours.computeDay(
  { kind: 'shifts', shifts: [{ startTime: '06:00', endTime: '12:00' }] },
  { day: 'Dimanche', date: '2026-10-04' },
  restSettings,
  35
);
const intraWeek = hours.summarizeDays([saturday2030, sunday0600], 35, restSettings);
assert.strictEqual(
  intraWeek.days[1].alerts.filter((alert) => alert.type === 'min_rest').length,
  1,
  'samedi 20h30 -> dimanche 06h00 reste alerte dans la même semaine'
);

const week43 = hours.weekDates(43, 2026);
assert.strictEqual(week43[0].date, '2026-10-19');
const fullCfa = new Set(week43.filter((d) => ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi'].includes(d.day)).map((d) => d.date));
const cfaSettings = hours.defaultSettings();
assert.strictEqual(hours.isFullWeekCfa(week43, fullCfa), true);
assert.strictEqual(hours.resolveCfaCode(cfaSettings, week43, fullCfa), 'CFA7');
const partialCfa = new Set(['2026-10-20', '2026-10-21']);
assert.strictEqual(hours.isFullWeekCfa(week43, partialCfa), false);
assert.strictEqual(hours.resolveCfaCode(cfaSettings, week43, partialCfa), 'CFA8');
const fullWeekDays = week43.map((meta) => hours.computeDay(
  fullCfa.has(meta.date) ? { kind: 'code', code: 'CFA7' } : { kind: 'code', code: 'REPOS' },
  meta,
  cfaSettings,
  35
));
assert.strictEqual(hours.formatHours(hours.summarizeDays(fullWeekDays, 35, cfaSettings).weeklyPaidHours), '35h');

assert.strictEqual(hours.isMinorEmployee({ age: 17 }), true);
assert.strictEqual(hours.isMinorEmployee({ age: 18 }), false);
assert.strictEqual(hours.isMinorEmployee({ age: 30, birthDate: '2008-10-06' }, '2026-10-05'), true);
assert.strictEqual(hours.isMinorEmployee({ age: 17, birthDate: '2008-10-05' }, '2026-10-05'), false);

const longMinorDay = hours.computeDay(
  { kind: 'shifts', shifts: [{ startTime: '08:00', endTime: '17:00' }] },
  { day: 'Lundi', date: '2026-10-05' },
  restSettings,
  35
);
assert.ok(longMinorDay.paidHours > 8);
const minorOver = hours.summarizeDays([longMinorDay], 35, restSettings, [], {}, { isMinor: true });
assert.strictEqual(
  minorOver.days[0].alerts.filter((alert) => alert.type === 'minor_max_day').length,
  1,
  'un mineur au-delà de 8h doit alerter'
);
assert.ok(minorOver.days[0].alerts.find((alert) => alert.type === 'minor_max_day').message.includes('maximum 8h'));
assert.strictEqual(
  minorOver.days[0].alerts.filter((alert) => alert.type === 'max_day').length,
  0,
  'l’alerte mineur remplace le seuil adulte'
);

const adultNine = hours.summarizeDays([longMinorDay], 35, restSettings, [], {}, { isMinor: false });
assert.strictEqual(
  adultNine.days[0].alerts.filter((alert) => alert.type === 'minor_max_day').length,
  0,
  'un majeur sous 10h ne doit pas alerter 8h'
);

const exactEight = hours.computeDay(
  { kind: 'shifts', shifts: [{ startTime: '08:00', endTime: '16:30' }] },
  { day: 'Mardi', date: '2026-10-06' },
  restSettings,
  35
);
assert.strictEqual(hours.formatHours(exactEight.paidHours), '8h');
const minorExact = hours.summarizeDays([exactEight], 35, restSettings, [], {}, { isMinor: true });
assert.strictEqual(
  minorExact.days[0].alerts.filter((alert) => alert.type === 'minor_max_day').length,
  0,
  'pile 8h reste autorisé pour un mineur'
);

const cfaEight = hours.computeDay(
  { kind: 'code', code: 'CFA8' },
  { day: 'Mercredi', date: '2026-10-07' },
  restSettings,
  35
);
const minorCfa = hours.summarizeDays([cfaEight], 35, restSettings, [], {}, { isMinor: true });
assert.strictEqual(
  minorCfa.days[0].alerts.filter((alert) => alert.type === 'minor_max_day').length,
  0,
  'CFA8 (8h) ne doit pas alerter'
);

const volumeNine = hours.computeDay(
  { kind: 'hours', volumeHours: 9 },
  { day: 'Jeudi', date: '2026-10-08' },
  restSettings,
  35
);
const minorVolume = hours.summarizeDays([volumeNine], 35, restSettings, [], {}, { isMinor: true });
assert.strictEqual(
  minorVolume.days[0].alerts.filter((alert) => alert.type === 'minor_max_day').length,
  1,
  '9h en volume doit alerter pour un mineur'
);

const cpWeekDays = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'].map((day, index) => ({
  day,
  date: `2026-11-${23 + index}`,
  kind: 'code',
  code: day === 'Dimanche' ? 'REPOS' : 'CP',
  paidHours: 0,
  cpHours: day === 'Dimanche' ? 0 : hours.cpHoursForContract(35)
}));
const cpWeeks = hours.recapWeeksFromDays(cpWeekDays, settings, 35);
assert.strictEqual(cpWeeks.length, 1);
assert.strictEqual(hours.formatHours(cpWeeks[0].cpHours), '35h');
assert.strictEqual(cpWeeks[0].paidHours, 0);
assert.strictEqual(cpWeeks[0].premiumHours, 0);
assert.strictEqual(cpWeeks[0].ot25, 0);

const sundayWorked = hours.computeDay(
  { kind: 'shifts', shifts: [{ startTime: '08:00', endTime: '12:00' }] },
  { day: 'Dimanche', date: '2026-11-29' },
  settings,
  35
);
const holidayWorked = hours.withHolidayHours([
  hours.computeDay(
    { kind: 'shifts', shifts: [{ startTime: '09:00', endTime: '13:00' }] },
    { day: 'Mercredi', date: '2026-11-11' },
    settings,
    35
  )
], ['2026-11-11'])[0];
assert.strictEqual(hours.formatHours(hours.dayPremiumHours(sundayWorked)), '4h');
assert.strictEqual(hours.formatHours(hours.dayPremiumHours(holidayWorked)), '4h');
const premiumWeek = hours.recapWeeksFromDays([sundayWorked, holidayWorked], settings, 35);
assert.strictEqual(hours.formatHours(premiumWeek[0].premiumHours), '4h');
assert.strictEqual(hours.formatHours(premiumWeek[0].paidHours), '4h');

assert.strictEqual(settings.nightStart, '20:00');
assert.strictEqual(hours.dayNightHours({
  kind: 'shifts',
  shifts: [{ startTime: '12:00', endTime: '20:30' }]
}, settings), 0.5);
assert.strictEqual(hours.dayNightHours({
  kind: 'shifts',
  shifts: [{ startTime: '12:00', endTime: '20:30' }]
}, { nightStart: '21:00', nightEnd: '06:00' }), 0);

const withNote = hours.computeDay(
  { kind: 'shifts', shifts: [{ startTime: '06:00', endTime: '13:00' }], comment: '  Vente  ' },
  { day: 'Lundi', date: '2026-12-14' },
  settings,
  35
);
assert.strictEqual(withNote.comment, 'Vente');
assert.strictEqual(hours.formatHours(withNote.paidHours), '6h30');
const kept = hours.summarizeDays([withNote], 35, settings);
assert.strictEqual(kept.days[0].comment, 'Vente');
const longNote = hours.computeDay(
  { kind: 'code', code: 'REPOS', comment: 'Prépa'.repeat(20) },
  { day: 'Mardi', date: '2026-12-15' },
  settings,
  35
);
assert.strictEqual(longNote.comment.length, 40);
const cleared = hours.summarizeDays([
  { ...withNote, kind: 'empty', shifts: [], comment: '' }
], 35, settings);
assert.strictEqual(cleared.days[0].comment, '');

const holidayWeek = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'].map((day, index) => ({
  day,
  date: `2026-05-${11 + index}`,
  kind: day === 'Mardi' ? 'code' : 'empty',
  code: day === 'Mardi' ? 'REPOS' : ''
}));
const holiday35 = hours.summarizeDays(holidayWeek, 35, settings, ['2026-05-12', '2026-05-14', '2026-05-17']);
const jeudi35 = holiday35.days.find((day) => day.day === 'Jeudi');
const mardi35 = holiday35.days.find((day) => day.day === 'Mardi');
const dimanche35 = holiday35.days.find((day) => day.day === 'Dimanche');
assert.strictEqual(hours.formatHours(jeudi35.paidHours), '5h50');
assert.strictEqual(hours.formatHours(jeudi35.holidayHours), '5h50');
assert.strictEqual(hours.formatHours(mardi35.paidHours), '5h50');
assert.strictEqual(dimanche35.paidHours, 0);
const holiday39 = hours.summarizeDays(holidayWeek, 39, settings, ['2026-05-14']);
assert.strictEqual(hours.formatHours(holiday39.days.find((day) => day.day === 'Jeudi').paidHours), '6h30');
const workedHoliday = hours.summarizeDays([
  {
    day: 'Jeudi',
    date: '2026-05-14',
    kind: 'shifts',
    shifts: [{ startTime: '08:00', endTime: '14:30' }]
  }
], 35, settings, ['2026-05-14']);
assert.strictEqual(hours.formatHours(workedHoliday.days[0].paidHours), '6h');
assert.strictEqual(hours.formatHours(workedHoliday.days[0].holidayHours), '6h');
assert.strictEqual(hours.formatHours(workedHoliday.weeklyPaidHours), '6h');
const cpHoliday = hours.summarizeDays([
  { day: 'Jeudi', date: '2026-05-14', kind: 'code', code: 'CP' }
], 35, settings, ['2026-05-14']);
assert.strictEqual(cpHoliday.days[0].paidHours, 0);
assert.strictEqual(hours.formatHours(cpHoliday.days[0].cpHours), '5h50');
assert.strictEqual(cpHoliday.days[0].holidayHours, 0);

console.log('staff planning hours tests OK');
