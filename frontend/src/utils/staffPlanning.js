export const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];

export function getISOWeekInfo(dateInput = new Date()) {
  const source = dateInput instanceof Date ? dateInput : new Date();
  const date = new Date(Date.UTC(source.getFullYear(), source.getMonth(), source.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const isoYear = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNumber = Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
  return { weekNumber, year: isoYear };
}

export function addIsoWeeks(weekNumber, year, delta) {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const dayNum = jan4.getUTCDay() || 7;
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - (dayNum - 1) + (weekNumber - 1 + delta) * 7);
  return getISOWeekInfo(new Date(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate()));
}

export function formatHours(value) {
  if (value == null || Number.isNaN(Number(value))) return '0h';
  const total = Math.round(Number(value) * 60);
  const sign = total < 0 ? '-' : '';
  const abs = Math.abs(total);
  const whole = Math.floor(abs / 60);
  const mins = abs % 60;
  if (mins === 0) return `${sign}${whole}h`;
  return `${sign}${whole}h${String(mins).padStart(2, '0')}`;
}

export function formatRecupBalance(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return '0h';
  return `${n > 0 ? '+' : ''}${formatHours(n)}`;
}

function minutesFromHours(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return 0;
  return Math.round(n * 60);
}

/** 00.26 = 26 minutes (heures.minutes), pas 0,26 h décimales. */
export function parseClockHours(raw) {
  const s = String(raw ?? '').trim().replace(',', '.');
  if (!s || s === '+' || s === '-') return NaN;
  const sign = s.startsWith('-') ? -1 : 1;
  const body = s.replace(/^[+-]/, '').trim().toLowerCase();
  const hm = body.match(/^(\d{1,3})[h:](\d{1,2})$/);
  if (hm) {
    const minutes = Number(hm[2]);
    if (minutes > 59) return NaN;
    return sign * ((Number(hm[1]) * 60 + minutes) / 60);
  }
  const dotted = body.match(/^(\d{1,3})(?:\.(\d{1,2}))?$/);
  if (!dotted) return NaN;
  const hoursPart = Number(dotted[1]);
  const minStr = dotted[2];
  if (minStr == null) return sign * hoursPart;
  const minutes = Number(minStr);
  if (minutes > 59) return NaN;
  return sign * ((hoursPart * 60 + minutes) / 60);
}

export function formatClockHours(hours) {
  const total = minutesFromHours(hours);
  if (!Number.isFinite(total)) return '00.00';
  const sign = total < 0 ? '-' : '';
  const abs = Math.abs(total);
  const whole = Math.floor(abs / 60);
  const mins = abs % 60;
  return `${sign}${String(whole).padStart(2, '0')}.${String(mins).padStart(2, '0')}`;
}

export function cpHoursForContract(contractedHours) {
  const weekly = Number(contractedHours);
  const base = Number.isFinite(weekly) && weekly > 0 ? weekly : 35;
  return Math.round((base / 6) * 10000) / 10000;
}

export function formatShortDate(iso) {
  if (!iso) return '';
  const parts = String(iso).split('-');
  if (parts.length < 3) return '';
  return `${Number(parts[2])}/${Number(parts[1])}`;
}

export function normalizeRecapPersonName(name) {
  return String(name || '')
    .split(' - ')[0]
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

const EMPTY_EXPENSE_LINE = {
  meal: '0,00 €',
  km: '0 km',
  advance: '0,00 €',
  overpayment: '0,00 €',
  primes: '0,00 €',
  total: '0,00 €'
};

export function lookupRecapExpense(employee, expensesById = {}, expensesByName = {}) {
  if (!employee) return EMPTY_EXPENSE_LINE;
  const byId = expensesById[String(employee.employeeId || '')];
  if (byId) return byId;
  const byName = expensesByName[normalizeRecapPersonName(employee.employeeName)];
  return byName || EMPTY_EXPENSE_LINE;
}

export function buildExpenseLineHtml(expense = EMPTY_EXPENSE_LINE) {
  const row = { ...EMPTY_EXPENSE_LINE, ...(expense || {}) };
  return `<div class="expense-line">
      <h2>Frais</h2>
      <table>
        <thead>
          <tr>
            <th>Frais Repas</th>
            <th>Total KM</th>
            <th>Acompte</th>
            <th>Trop Perçu</th>
            <th>Primes</th>
            <th>Total Général</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>${row.meal}</td>
            <td>${row.km}</td>
            <td>${row.advance}</td>
            <td>${row.overpayment}</td>
            <td>${row.primes}</td>
            <td><b>${row.total}</b></td>
          </tr>
        </tbody>
      </table>
    </div>`;
}

export function rowPaidHours(row) {
  const fromDays = (row?.days || []).reduce((sum, day) => (
    sum
    + minutesFromHours(day.paidHours)
    + minutesFromHours(holidayCreditHours(day, row?.contractedHours))
  ), 0);
  if (fromDays > 0) return fromDays / 60;
  return Number(row?.weeklyPaidHours) || 0;
}

export function rowCpHours(row) {
  const perDay = cpHoursForContract(row?.contractedHours);
  const fromDays = (row?.days || []).reduce((sum, day) => {
    const isCp = day && day.kind === 'code' && String(day.code || '').toUpperCase() === 'CP';
    if (!isCp) return sum;
    const stored = Number(day?.cpHours) || 0;
    return sum + minutesFromHours(stored > 0 ? stored : perDay);
  }, 0);
  if (fromDays > 0) return fromDays / 60;
  return Number(row?.weeklyCpHours) || 0;
}

function isHolidayBlankOrRest(day) {
  if (!day?.isHoliday || day.day === 'Dimanche') return false;
  if (day.kind === 'shifts' || day.kind === 'hours') return false;
  const code = String(day.code || '').trim().toUpperCase();
  if (day.kind === 'code' && code && code !== 'REPOS') return false;
  return true;
}

export function holidayCreditHours(day, contractedHours) {
  if (!isHolidayBlankOrRest(day)) return 0;
  if ((Number(day.paidHours) || 0) > 0) return 0;
  return cpHoursForContract(contractedHours);
}

export function holidayMajorationHours(day) {
  if (!day?.isHoliday || day.day === 'Dimanche') return 0;
  if (day.kind !== 'shifts' && day.kind !== 'hours') return 0;
  const paid = Number(day.paidHours) || 0;
  return paid > 0 ? paid : 0;
}

export function dayDisplayHours(day, contractedHours) {
  const paid = Number(day?.paidHours) || 0;
  if (paid > 0) return paid;
  const credit = holidayCreditHours(day, contractedHours);
  if (credit > 0) return credit;
  const cp = Number(day?.cpHours) || 0;
  if (cp > 0) return cp;
  if (day && day.kind === 'code' && String(day.code || '').toUpperCase() === 'CP') {
    return cpHoursForContract(contractedHours);
  }
  return 0;
}

export function rowRecupHours(row) {
  return Number(row?.recupHours) || 0;
}

export function rowAccountantHours(row) {
  return (
    (minutesFromHours(rowPaidHours(row)) - minutesFromHours(rowRecupHours(row))) / 60
  );
}

export function rowWeekHours(row, useAccountant = false) {
  const baseMins = minutesFromHours(useAccountant ? rowAccountantHours(row) : rowPaidHours(row));
  return (baseMins + minutesFromHours(rowCpHours(row))) / 60;
}

export function overtimeFromPaid(paidHours, settings) {
  const from25 = settings?.ot25FromHour ?? 36;
  const to25 = settings?.ot25ToHour ?? 43;
  const paid = Number(paidHours) || 0;
  let ot25 = 0;
  let ot50 = 0;
  if (paid > to25) {
    ot50 = paid - to25;
    ot25 = to25 - (from25 - 1);
  } else if (paid >= from25) {
    ot25 = paid - (from25 - 1);
  }
  return {
    ot25: minutesFromHours(ot25) / 60,
    ot50: minutesFromHours(ot50) / 60
  };
}

export function hoursMatchContract(row, useAccountant = false) {
  const paidMins = Math.round(Number(rowWeekHours(row, useAccountant)) * 60);
  const contractedMins = Math.round(Number(row.contractedHours) * 60);
  if (!Number.isFinite(paidMins) || !Number.isFinite(contractedMins) || contractedMins <= 0) return false;
  return Math.abs(paidMins - contractedMins) <= 1;
}

export function suggestedRecupHours(row) {
  const weekMins = minutesFromHours(rowWeekHours(row, false));
  const contractMins = minutesFromHours(row.contractedHours);
  if (!Number.isFinite(weekMins) || !Number.isFinite(contractMins) || contractMins <= 0) return 0;
  return (weekMins - contractMins) / 60;
}

export function formatCounterAdjustment(value) {
  const n = Number(value) || 0;
  if (n > 0) return `+${formatHours(n)} au compteur`;
  if (n < 0) return `${formatHours(n)} du compteur`;
  return '';
}

export function planningWords(settings) {
  return (settings?.words || []).filter((word) => (
    word && String(word.code).toUpperCase() !== 'FERIE' && word.category !== 'ferie'
  ));
}

export function formatDayRange(dates = []) {
  if (!dates.length) return '';
  const first = dates[0]?.date;
  const last = dates[dates.length - 1]?.date;
  if (!first || !last) return '';
  const fmt = (iso) => {
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  };
  return `${fmt(first)} au ${fmt(last)}`;
}

const TRAINING_MENTION = {
  examen: "Période d'examen",
  insitu: 'In Situ Learning'
};

export function trainingMention(day) {
  const kind = day?.trainingKind;
  if (kind === 'examen' || kind === 'insitu') return TRAINING_MENTION[kind];
  const code = String(day?.code || '').trim().toUpperCase();
  if (code === 'EXAMEN') return TRAINING_MENTION.examen;
  if (code === 'INSITU') return TRAINING_MENTION.insitu;
  return '';
}

export function cellLabel(day) {
  const mention = trainingMention(day);
  if (!day || day.kind === 'empty') return mention;
  if (day.kind === 'code') {
    const code = String(day.code || '');
    const upper = code.toUpperCase();
    if (mention && (upper.startsWith('CFA') || upper === 'EXAMEN' || upper === 'INSITU' || upper === 'REPOS')) {
      return mention;
    }
    return mention && code ? `${code}\n${mention}` : (code || mention);
  }
  if (day.kind === 'hours') {
    const base = formatHours(day.volumeHours);
    return mention ? `${base}\n${mention}` : base;
  }
  if (day.kind === 'shifts') {
    const base = (day.shifts || [])
      .map((shift) => `${String(shift.startTime).replace(':', 'h')}–${String(shift.endTime).replace(':', 'h')}`)
      .join('\n');
    return mention ? `${base}\n${mention}` : base;
  }
  return mention;
}

export function formatClockShort(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const [h = '0', m = '00'] = raw.split(':');
  const hour = String(Number.parseInt(h, 10) || 0);
  const minute = String(m || '00').padStart(2, '0');
  return minute === '00' ? `${hour}h` : `${hour}h${minute}`;
}

export function dayCommentText(day) {
  return String(day?.comment || '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatPlanningImperative(items) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (!list.length) return '';
  if (list.some((item) => item.kind === 'rest')) return 'Repos demandé';
  return list
    .filter((item) => item.kind === 'unavailable')
    .map((item) => `Indispo ${formatClockShort(item.startTime)}–${formatClockShort(item.endTime)}`)
    .join(' · ');
}

export function formatPlanningImperativeTitle(items) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (!list.length) return '';
  return list.map((item) => {
    const base = item.kind === 'rest'
      ? 'Contrainte : journée complète en repos'
      : `Ne pas proposer ${formatClockShort(item.startTime)}–${formatClockShort(item.endTime)}`;
    return item.comment ? `${base} — ${item.comment}` : base;
  }).join(' · ');
}

function alertClassForDay(day) {
  if (!day?.alerts?.length) return '';
  const minor = day.alerts.some((alert) => alert.type === 'minor_max_day');
  return minor ? ' sp-cell-alert sp-cell-alert-minor' : ' sp-cell-alert';
}

function trainingClass(day) {
  const kind = day?.trainingKind;
  const code = String(day?.code || '').toUpperCase();
  if (kind === 'examen' || code === 'EXAMEN') return ' sp-cell-examen';
  if (kind === 'insitu' || code === 'INSITU') return ' sp-cell-insitu';
  return '';
}

export function cellClass(day) {
  const holiday = day?.isHoliday ? ' sp-cell-holiday-day' : '';
  const training = trainingClass(day);
  if (!day || !day.kind || day.kind === 'empty') return `sp-cell-empty${training}${holiday}`;
  if (day.kind === 'code') {
    const code = String(day.code || '').toUpperCase();
    let base = 'sp-cell-code';
    if (code === 'REPOS') base = 'sp-cell-code sp-cell-repos';
    else if (code.startsWith('CFA')) base = 'sp-cell-code sp-cell-cfa';
    else if (code === 'MAL') base = 'sp-cell-code sp-cell-mal';
    else if (code === 'CP') base = 'sp-cell-code sp-cell-cp';
    else if (code === 'ABS') base = 'sp-cell-code sp-cell-abs';
    return `${base}${training}${alertClassForDay(day)}${holiday}`;
  }
  return `sp-cell-${day.kind}${training}${alertClassForDay(day)}${holiday}`;
}

export function collectRowAlerts(rows) {
  const items = [];
  (rows || []).forEach((row) => {
    (row.days || []).forEach((day) => {
      (day.alerts || []).forEach((alert) => {
        items.push({
          employeeName: row.employeeName,
          day: day.day,
          date: day.date,
          type: alert.type,
          message: alert.message
        });
      });
    });
  });
  return items;
}

export function isRestDay(day) {
  return day && day.kind === 'code' && String(day.code || '').toUpperCase() === 'REPOS';
}

export function isOffDay(day) {
  const code = String(day?.code || '').toUpperCase();
  return day?.kind === 'code' && (code === 'REPOS' || code === 'CP' || code === 'MAL' || code === 'ABS');
}

function timeToMinutes(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function shiftSpanMinutes(shift) {
  const start = timeToMinutes(shift?.startTime || shift?.start);
  const end = timeToMinutes(shift?.endTime || shift?.end);
  if (start == null || end == null) return 0;
  let span = end - start;
  if (span <= 0) span += 24 * 60;
  return span;
}

function breakThresholdMinutes(settings) {
  const hours = Number(settings?.breakThresholdHours);
  return Math.round((Number.isFinite(hours) ? hours : 5) * 60);
}

function isWorkDayForPause(day) {
  if (!day) return false;
  if (day.kind === 'shifts') return Array.isArray(day.shifts) && day.shifts.length > 0;
  if (day.kind === 'hours') return (Number(day.volumeHours) || Number(day.paidHours) || 0) > 0;
  return false;
}

function dayRequiresUnpaidBreak(day, settings) {
  if (Number(day?.deductedBreakMinutes) > 0) return true;
  const threshold = breakThresholdMinutes(settings);
  if (day?.kind === 'shifts') {
    return (day.shifts || []).some((shift) => shiftSpanMinutes(shift) > threshold);
  }
  if (day?.kind === 'hours') {
    return Math.round((Number(day.volumeHours) || Number(day.paidHours) || 0) * 60) > threshold;
  }
  return false;
}

export function pauseLineForDay(day, settings) {
  if (!isWorkDayForPause(day)) return '';
  return dayRequiresUnpaidBreak(day, settings)
    ? 'Pause : de ______ à ______'
    : 'sans pause';
}

export function computePlanningHints(prevDays = [], currentDays = []) {
  const prevRestWeekdays = new Set((prevDays || []).filter(isRestDay).map((day) => day.day));
  const seventhDates = new Set();
  const currentDates = new Set((currentDays || []).map((day) => day.date).filter(Boolean));
  let streak = 0;
  [...(prevDays || []), ...(currentDays || [])].forEach((day) => {
    if (isOffDay(day)) {
      streak = 0;
      return;
    }
    streak += 1;
    if (streak >= 7 && day?.date && currentDates.has(day.date)) {
      seventhDates.add(day.date);
    }
  });
  return { prevRestWeekdays, seventhDates };
}

export function buildShopPrintHtml({ weekNumber, dates = [], rows = [], holidayDates = [], title = 'Planning', settings = null, closingTime = null }) {
  const holidays = new Set(holidayDates || []);
  const range = formatDayRange(dates);
  const head = DAYS.map((day, index) => {
    const iso = dates[index]?.date;
    const holiday = iso && holidays.has(iso);
    return `<th>${day} ${formatShortDate(iso) || ''}${holiday ? '<br><small>Férié</small>' : ''}</th>`;
  }).join('');
  const body = (rows || []).map((row) => {
    if (row._group) {
      return `<tr class="sp-print-group"><th colspan="9">${row.groupLabel || row.label || ''}</th></tr>`;
    }
    if (row._staffing) {
      const staffing = categoryDayStaffing(row.rows, { closeClock: closingTime });
      const cells = staffing.days.map((item) => (
        `<td class="staffing ${item.covered ? 'staffing-ok' : 'staffing-bad'}">${formatStaffingCell(item.count, item.hours)}</td>`
      )).join('');
      return `<tr class="staffing-row"><th>Effectif / heures</th>${cells}<td class="staffing">${formatHours(staffing.weekHours)}</td></tr>`;
    }
    const cells = DAYS.map((dayName) => {
      const day = (row.days || []).find((item) => item.day === dayName);
      const label = (cellLabel(day) || '—').replace(/\n/g, '<br>');
      const pauseText = pauseLineForDay(day, settings);
      const pause = pauseText
        ? `<div class="pause${pauseText === 'sans pause' ? ' pause-none' : ''}">${pauseText}</div>`
        : '';
      const shown = dayDisplayHours(day, row.contractedHours);
      const majoration = holidayMajorationHours(day);
      const hoursText = shown > 0 ? `<div class="hrs">${formatHours(shown)}</div>` : '';
      const holidayText = majoration > 0
        ? `<div class="hrs">majoré +${formatHours(majoration)}</div>`
        : (day?.isHoliday ? '<div class="hrs">Férié</div>' : '');
      const comment = dayCommentText(day);
      const commentHtml = comment ? `<div class="day-comment">${escapeHtml(comment)}</div>` : '';
      const minorOver = (day?.alerts || []).some((alert) => alert.type === 'minor_max_day');
      const tdClass = minorOver ? ' class="minor-over"' : '';
      const minorMark = minorOver ? '<div class="minor">Mineur &gt; 8h</div>' : '';
      return `<td${tdClass}>${label}${hoursText}${holidayText}${minorMark}${commentHtml}${pause}</td>`;
    }).join('');
    const weekHours = rowWeekHours(row, true);
    const recup = rowRecupHours(row);
    const poste = rowPaidHours(row);
    const extra = recup
      ? `<div class="hrs">Poste ${formatHours(poste)}</div><div class="hrs">${formatCounterAdjustment(recup)}</div>`
      : '';
    return `<tr><th>${row.employeeName || ''}</th>${cells}<td>${formatHours(weekHours)}${extra}</td></tr>`;
  }).join('');
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"><title>${title} semaine ${weekNumber}</title>
<style>
  @page { size: A4 landscape; margin: 8mm; }
  body { font-family: Arial, sans-serif; color: #111; margin: 0; }
  h1 { font-size: 16px; margin: 0 0 4px; }
  p { font-size: 11px; margin: 0 0 8px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 10px; }
  th, td { border: 1px solid #333; padding: 4px 3px; text-align: center; vertical-align: top; }
  th { background: #f0f0f0; }
  td { height: auto; min-height: 64px; }
  .sp-print-group th { text-align: left; background: #d9d9d9; height: auto; font-size: 11px; }
  .pause { margin-top: 8px; border-top: 1px dashed #666; padding-top: 3px; font-size: 9px; white-space: nowrap; }
  .pause-none { border-top: none; font-style: italic; }
  .hrs { font-size: 9px; color: #333; }
  .day-comment { margin-top: 3px; font-size: 10px; font-weight: 700; }
  .minor-over { box-shadow: inset 0 0 0 2px #dc2626; }
  .minor { margin-top: 3px; font-size: 9px; font-weight: 700; color: #b91c1c; }
  .staffing-row th, .staffing-row td { background: #eef2ff; font-weight: 700; height: auto; }
  .staffing { font-size: 10px; white-space: nowrap; }
  .staffing-ok { background: #bbf7d0; color: #14532d; }
  .staffing-bad { background: #fecaca; color: #991b1b; }
</style></head><body>
<h1>${title} semaine ${weekNumber} — ${range}</h1>
<table>
<thead><tr><th>Salarié</th>${head}<th>Semaine</th></tr></thead>
<tbody>${body}</tbody>
</table>
</body></html>`;
}

export const CATEGORY_GROUPS = [
  { id: 'preparation', label: 'Préparateurs' },
  { id: 'boulanger', label: 'Boulangers' },
  { id: 'vente', label: 'Vendeurs' }
];

export function groupRowsByCategory(rows = [], employeeOrder = []) {
  const orderMap = new Map((employeeOrder || []).map((id, index) => [String(id), index]));
  const buckets = { preparation: [], boulanger: [], vente: [] };
  (rows || []).forEach((row) => {
    const cat = buckets[row.employeeCategory] ? row.employeeCategory : 'vente';
    buckets[cat].push(row);
  });
  const sortBucket = (list) => list.sort((a, b) => {
    const ia = orderMap.has(String(a.employeeId)) ? orderMap.get(String(a.employeeId)) : 10000;
    const ib = orderMap.has(String(b.employeeId)) ? orderMap.get(String(b.employeeId)) : 10000;
    if (ia !== ib) return ia - ib;
    return String(a.employeeName || '').localeCompare(String(b.employeeName || ''), 'fr');
  });
  return CATEGORY_GROUPS.map((group) => ({
    ...group,
    rows: sortBucket(buckets[group.id] || [])
  })).filter((group) => group.rows.length);
}

export const SHOP_OPEN_CLOCK = '06:00';
export const SHOP_CLOSE_CLOCK = '20:30';
const SHOP_OPEN_MINUTES = 6 * 60;
const SHOP_CLOSE_MINUTES = 20 * 60 + 30;

export function clockToMinutes(value) {
  const raw = String(value || '').trim().toLowerCase().replace('h', ':');
  if (!raw) return null;
  const [h, m = '0'] = raw.split(':');
  const hours = Number.parseInt(h, 10);
  const mins = Number.parseInt(m, 10);
  if (!Number.isFinite(hours) || hours < 0) return null;
  return hours * 60 + (Number.isFinite(mins) ? mins : 0);
}

export function isCfaDay(day) {
  if (!day) return false;
  if (day.trainingKind === 'insitu') return false;
  if (day.isCfa) return true;
  return String(day.code || '').trim().toUpperCase().startsWith('CFA');
}

export function isShopStaffedDay(day) {
  if (!day || isCfaDay(day)) return false;
  if (day.kind === 'empty' || day.kind === 'code') return false;
  const paid = Number(day.paidHours) || 0;
  return paid > 0 && (day.kind === 'shifts' || day.kind === 'hours');
}

export function dayShiftCoverage(day, closeMinutes = SHOP_CLOSE_MINUTES) {
  const shifts = Array.isArray(day?.shifts) ? day.shifts : [];
  let opens = false;
  let closes = false;
  for (const shift of shifts) {
    if (clockToMinutes(shift.startTime) === SHOP_OPEN_MINUTES) opens = true;
    if (clockToMinutes(shift.endTime) === closeMinutes) closes = true;
  }
  return { opens, closes };
}

export function isShopCoverageOk(openCount, closeCount) {
  return (Number(openCount) || 0) >= 1 && (Number(closeCount) || 0) >= 2;
}

export function resolveCloseClock(closeClock) {
  const minutes = clockToMinutes(closeClock);
  if (minutes == null) return SHOP_CLOSE_CLOCK;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export function staffingCoverageTitle(item = {}, closeClock = SHOP_CLOSE_CLOCK) {
  const open = Number(item.openCount) || 0;
  const close = Number(item.closeCount) || 0;
  const status = item.covered ? 'Couverture OK' : 'Couverture incomplète';
  const closeLabel = resolveCloseClock(closeClock).replace(':', 'h');
  return `${status} — ouverture ${SHOP_OPEN_CLOCK.replace(':', 'h')} : ${open} · fermeture ${closeLabel} : ${close}`;
}

export function categoryDayStaffing(rows = [], options = {}) {
  const closeClock = resolveCloseClock(options.closeClock || options.closingTime);
  const closeMinutes = clockToMinutes(closeClock);
  const days = DAYS.map((dayName) => {
    let count = 0;
    let minutes = 0;
    let openCount = 0;
    let closeCount = 0;
    for (const row of rows || []) {
      const day = (row.days || []).find((item) => item.day === dayName);
      if (!isShopStaffedDay(day)) continue;
      count += 1;
      minutes += Math.round((Number(day.paidHours) || 0) * 60);
      const coverage = dayShiftCoverage(day, closeMinutes);
      if (coverage.opens) openCount += 1;
      if (coverage.closes) closeCount += 1;
    }
    return {
      day: dayName,
      count,
      hours: minutes / 60,
      openCount,
      closeCount,
      covered: isShopCoverageOk(openCount, closeCount)
    };
  });
  const weekMinutes = days.reduce((sum, item) => sum + Math.round(item.hours * 60), 0);
  return { days, weekHours: weekMinutes / 60 };
}

export function formatStaffingCell(count, hours) {
  return `${Number(count) || 0} / ${formatHours(hours)}`;
}

export function flattenGroupedPlanningRows(groups = []) {
  return (groups || []).flatMap((group) => {
    const items = [
      { _group: true, groupLabel: group.label },
      ...(group.rows || [])
    ];
    if (group.id === 'vente' && (group.rows || []).length) {
      items.push({ _staffing: true, groupId: 'vente', rows: group.rows });
    }
    return items;
  });
}

function recapDayCpHours(day, contractedHours) {
  if (String(day?.code || '').trim().toUpperCase() !== 'CP') return 0;
  const stored = Number(day?.cpHours) || 0;
  return stored > 0 ? stored : cpHoursForContract(contractedHours);
}

function recapDayPremiumHours(day) {
  const paid = Number(day?.paidHours) || 0;
  if (paid <= 0) return 0;
  return day.day === 'Dimanche' || day.isHoliday || Number(day.holidayHours) > 0 ? paid : 0;
}

export function recapWeeksFromDays(days = [], settings, contractedHours) {
  const map = new Map();
  (days || []).forEach((day) => {
    if (!day?.date) return;
    const [yearPart, monthPart, dayPart] = String(day.date).split('-').map(Number);
    if (!yearPart || !monthPart || !dayPart) return;
    const info = getISOWeekInfo(new Date(Date.UTC(yearPart, monthPart - 1, dayPart)));
    const key = `${info.year}-W${String(info.weekNumber).padStart(2, '0')}`;
    if (!map.has(key)) {
      map.set(key, {
        weekNumber: info.weekNumber,
        year: info.year,
        startDate: day.date,
        endDate: day.date,
        paidHours: 0,
        cpHours: 0,
        premiumHours: 0,
        nightHours: 0,
        sickDays: 0
      });
    }
    const week = map.get(key);
    if (day.date < week.startDate) week.startDate = day.date;
    if (day.date > week.endDate) week.endDate = day.date;
    week.paidHours += Number(day.paidHours) || 0;
    week.cpHours += recapDayCpHours(day, contractedHours);
    week.premiumHours += recapDayPremiumHours(day);
    week.nightHours += Number(day.nightHours) || 0;
    week.sickDays += Number(day.sickDays) || 0;
  });
  return Array.from(map.values())
    .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)))
    .map((week) => {
      const overtime = overtimeFromPaid(week.paidHours, settings);
      const worked = minutesFromHours(week.paidHours);
      const cp = minutesFromHours(week.cpHours);
      return {
        ...week,
        paidHours: (worked + cp) / 60,
        cpHours: cp / 60,
        premiumHours: minutesFromHours(week.premiumHours) / 60,
        nightHours: minutesFromHours(week.nightHours) / 60,
        ot25: overtime.ot25,
        ot50: overtime.ot50
      };
    });
}

export function todayIsoParis(dateInput = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(dateInput);
}

export function isIsoDayFinished(isoDate, today = todayIsoParis()) {
  return !!isoDate && String(isoDate) < String(today);
}

export function isFullWeekWithCode(days, code) {
  const needle = String(code || '').toUpperCase();
  if (!needle) return false;
  const list = days || [];
  if (!list.length) return false;
  let hasCode = false;
  for (const day of list) {
    const value = String(day?.code || '').toUpperCase();
    if (day?.kind === 'code' && value === needle) {
      hasCode = true;
      continue;
    }
    if (day?.kind === 'code' && value === 'REPOS') continue;
    if (!day?.kind || day.kind === 'empty') continue;
    return false;
  }
  return hasCode;
}

export function formatTestModeSendNote(settings, rows = []) {
  if (!settings?.testMode) return '';
  const ids = new Set((settings.testEmployeeIds || []).map(String));
  const names = (rows || [])
    .filter((row) => ids.has(String(row.employeeId)))
    .map((row) => row.employeeName)
    .filter(Boolean);
  if (!names.length) {
    return '\n\nMODE TEST : aucun salarié coché — personne ne recevra le mail ni la notification.';
  }
  return `\n\nMODE TEST : mail et notification uniquement pour ${names.join(', ')}.`;
}

export function isChangeNotified(ack) {
  return !!(ack && ack.stale && ack.changeNotifiedAt);
}

export function listPlanningSendExclusions(rows = [], acknowledgements = []) {
  const acked = [];
  const notified = [];
  const cp = [];
  const mal = [];
  (rows || []).filter((row) => !row._group).forEach((row) => {
    const ack = (acknowledgements || []).find((item) => String(item.employeeId) === String(row.employeeId));
    if (ack && !ack.stale) {
      acked.push(row.employeeName);
      return;
    }
    if (isChangeNotified(ack)) {
      notified.push(row.employeeName);
      return;
    }
    if (isFullWeekWithCode(row.days, 'CP')) {
      cp.push(row.employeeName);
      return;
    }
    if (isFullWeekWithCode(row.days, 'MAL')) {
      mal.push(row.employeeName);
    }
  });
  return { acked, notified, cp, mal };
}

export function formatPlanningSendConfirm(exclusions) {
  const groups = [
    exclusions.acked?.length ? `Déjà pris connaissance : ${exclusions.acked.join(', ')}` : '',
    exclusions.notified?.length ? `Notification déjà envoyée : ${exclusions.notified.join(', ')}` : '',
    exclusions.cp?.length ? `Congés toute la semaine : ${exclusions.cp.join(', ')}` : '',
    exclusions.mal?.length ? `Maladie toute la semaine : ${exclusions.mal.join(', ')}` : ''
  ].filter(Boolean);
  if (!groups.length) {
    return 'Envoyer le planning validé à tous les salariés listés sur cette semaine ?';
  }
  return `Le message ne sera pas envoyé à :\n\n${groups.join('\n')}\n\nTous les autres salariés listés sur le planning le recevront. Continuer ?`;
}

export function listUnsignedActualEmployees(rows = [], signatures = []) {
  const signedIds = new Set((signatures || []).map((item) => String(item.employeeId)));
  return (rows || []).filter((row) => !row._group && !signedIds.has(String(row.employeeId)));
}

export function formatActualReminderConfirm(signedNames = []) {
  if (!signedNames.length) {
    return 'Envoyer une relance de signature aux salariés qui n’ont pas encore signé leur planning réel ?';
  }
  return `Le message ne sera pas envoyé à ceux qui ont déjà signé :\n\n${signedNames.join(', ')}\n\nLes autres recevront une relance. Continuer ?`;
}

export function isIsoWeekFinished(dates = [], today = todayIsoParis()) {
  const last = dates[dates.length - 1]?.date;
  return !!last && String(last) < String(today);
}

export function openPrintHtml(html) {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const popup = window.open(url, '_blank');
  if (!popup) {
    URL.revokeObjectURL(url);
    return false;
  }
  const tryPrint = () => {
    try {
      popup.focus();
      popup.print();
    } catch (error) {
      console.error(error);
    }
  };
  popup.addEventListener('load', tryPrint);
  window.setTimeout(tryPrint, 400);
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}

function sheetClock(shift, key) {
  return formatClockShort(shift?.[key] || '');
}

function sumSheetHours(weeks, pick) {
  return (weeks || []).reduce((sum, week) => sum + minutesFromHours(pick(week)), 0) / 60;
}

function presenceWeekHtml(week, contractedHours) {
  const rows = (week.days || []).map((day) => {
    const first = (day.shifts || [])[0] || {};
    const second = (day.shifts || [])[1] || {};
    const code = day.kind === 'code' ? (day.code || '') : '';
    const shown = dayDisplayHours(day, contractedHours);
    return `<tr class="${day.inMonth ? '' : 'out'}">
      <td>${day.day || ''}${day.inMonth ? '' : ' *'}</td>
      <td>${formatShortDate(day.date)}</td>
      <td>${sheetClock(first, 'startTime')}</td>
      <td>${sheetClock(first, 'endTime')}</td>
      <td>${sheetClock(second, 'startTime')}</td>
      <td>${sheetClock(second, 'endTime')}</td>
      <td>${code}</td>
      <td>${formatHours(shown)}</td>
    </tr>`;
  }).join('');
  const counterParts = [];
  if (Number(week.counterTaken) > 0) counterParts.push(`pris ${formatHours(week.counterTaken)}`);
  if (Number(week.counterAdded) > 0) counterParts.push(`mis ${formatHours(week.counterAdded)}`);
  const counterLabel = counterParts.length ? counterParts.join(', ') : '0h';
  const absenceLabel = week.mondayInMonth ? formatHours(week.absenceHours) : '—';
  return `<h2>Semaine ${week.weekNumber}</h2>
    <table class="sheet">
      <thead><tr><th>Jour</th><th>Date</th><th>Début 1</th><th>Fin 1</th><th>Début 2</th><th>Fin 2</th><th>Code</th><th>Heures</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="week-sum">Réalisé ${formatHours(week.realisedHours)} · Compteur ${counterLabel} · Payé ${formatHours(week.paidHours)} · Absences ${absenceLabel} · Nuit ${formatHours(week.nightHours)} · Dimanche ${formatHours(week.sundayHours)} · J. férié ${formatHours(week.holidayHours)} · HS 25% ${formatHours(week.ot25)} · HS 50% ${formatHours(week.ot50)}</p>`;
}

function presenceSheetHtml(employee) {
  const weeks = employee.sheetWeeks || [];
  const realised = sumSheetHours(weeks, (week) => week.realisedHours);
  const taken = sumSheetHours(weeks, (week) => week.counterTaken);
  const added = sumSheetHours(weeks, (week) => week.counterAdded);
  const paid = sumSheetHours(weeks, (week) => week.paidHours);
  const sunday = sumSheetHours(weeks, (week) => week.sundayHours);
  const holiday = sumSheetHours(weeks, (week) => week.holidayHours);
  const night = sumSheetHours(weeks, (week) => week.nightHours);
  const ot25 = sumSheetHours(weeks, (week) => week.ot25);
  const ot50 = sumSheetHours(weeks, (week) => week.ot50);
  const absences = sumSheetHours(weeks, (week) => week.absenceHours);
  const sickDays = weeks.reduce((sum, week) => sum + (Number(week.sickDays) || 0), 0);
  const blocks = weeks.map((week) => presenceWeekHtml(week, employee.contractedHours)).join('');
  return {
    meta: `Contrat ${formatHours(employee.contractedHours)} · Réalisé ${formatHours(realised)} · Mis au compteur ${formatHours(added)} · Pris du compteur ${formatHours(taken)} · Payé ${formatHours(paid)} · Dimanche ${formatHours(sunday)} · J. férié ${formatHours(holiday)} · Nuit ${formatHours(night)} · HS 25% ${formatHours(ot25)} · HS 50% ${formatHours(ot50)} · Absences ${formatHours(absences)} · Maladie ${sickDays} j`,
    body: blocks || '<p>Aucune heure ce mois</p>'
  };
}

function legacyRecapHtml(employee, settings) {
  const dayRows = (employee.days || []).map((day) => {
    const label = (cellLabel(day) || '—').replace(/\n/g, '<br>');
    const shown = dayDisplayHours(day, employee.contractedHours) || day.paidHours;
    const premiumMark = recapDayPremiumHours(day) > 0 ? ' majoré' : '';
    return `<tr><td>${formatShortDate(day.date)} ${day.day || ''}</td><td>${label}</td><td>${formatHours(shown)}${premiumMark}</td></tr>`;
  }).join('');
  const weeks = (employee.weeks && employee.weeks.length)
    ? employee.weeks
    : recapWeeksFromDays(employee.days, settings, employee.contractedHours);
  const weekRows = weeks.map((week) => {
    const period = week.startDate === week.endDate
      ? formatShortDate(week.startDate)
      : `${formatShortDate(week.startDate)} – ${formatShortDate(week.endDate)}`;
    const counterHours = Number(week.counterHours) || 0;
    const paidLabel = counterHours > 0
      ? `${formatHours(week.paidHours)} (dont ${formatHours(counterHours)} de compteur)`
      : formatHours(week.paidHours);
    return `<tr>
      <td>S${week.weekNumber}</td>
      <td>${period}</td>
      <td>${paidLabel}</td>
      <td>${formatHours(week.premiumHours)}</td>
      <td>${formatHours(week.nightHours)}</td>
      <td>${formatHours(week.ot25)}</td>
      <td>${formatHours(week.ot50)}</td>
      <td>${week.sickDays || 0} j</td>
    </tr>`;
  }).join('');
  const weekTable = weeks.length
    ? `<h2>Récapitulatif par semaine</h2>
    <table class="week-recap">
      <thead><tr><th>Semaine</th><th>Période</th><th>Payé</th><th>Majoré</th><th>Nuit</th><th>HS 25%</th><th>HS 50%</th><th>Maladie</th></tr></thead>
      <tbody>${weekRows}</tbody>
    </table>`
    : '';
  const premiumTotal = Number(employee.premiumHours) || 0;
  const premiumMeta = premiumTotal > 0 ? ` · Majoré ${formatHours(premiumTotal)}` : '';
  const summedMinutes = (pick) => weeks.reduce((sum, week) => sum + minutesFromHours(pick(week)), 0);
  const ot25Total = weeks.length ? summedMinutes((week) => week.ot25) / 60 : employee.ot25;
  const ot50Total = weeks.length ? summedMinutes((week) => week.ot50) / 60 : employee.ot50;
  return {
    meta: `Contrat ${formatHours(employee.contractedHours)} · Payé ${formatHours(employee.paidHours)}${premiumMeta} · Nuit ${formatHours(employee.nightHours)} · HS 25% ${formatHours(ot25Total)} · HS 50% ${formatHours(ot50Total)} · Maladie ${employee.sickDays || 0} j`,
    body: `${weekTable}
      <h2>Détail par jour</h2>
      <table>
        <thead><tr><th>Jour</th><th>Horaire</th><th>Heures</th></tr></thead>
        <tbody>${dayRows || '<tr><td colspan="3">Aucune heure ce mois</td></tr>'}</tbody>
      </table>`
  };
}

export function buildMonthRecapPages({
  monthLabel,
  year,
  month,
  employees = [],
  settings,
  expensesById = {},
  expensesByName = {}
}) {
  const pages = (employees || []).map((employee) => {
    const sheet = (employee.sheetWeeks || []).length
      ? presenceSheetHtml(employee)
      : legacyRecapHtml(employee, settings);
    const expense = lookupRecapExpense(employee, expensesById, expensesByName);
    return `<section class="page">
      <h1>${employee.employeeName || ''}</h1>
      <p class="recap-meta">${monthLabel} · ${sheet.meta}</p>
      ${sheet.body}
      <div class="signs">
        <div><div>Signature du salarié</div><div class="sign-box"></div></div>
        <div><div>Visa du responsable</div><div class="sign-box"></div></div>
      </div>
      ${buildExpenseLineHtml(expense)}
    </section>`;
  }).join('');
  const styles = `
  .month-recap-print .page { page-break-after: always; display: flex; flex-direction: column; min-height: 258mm; }
  .month-recap-print .page:last-child { page-break-after: auto; }
  .month-recap-print h1 { font-size: 18px; margin: 0 0 8px; }
  .month-recap-print h2 { font-size: 13px; margin: 10px 0 4px; }
  .month-recap-print .recap-meta { font-size: 12px; font-weight: 700; line-height: 1.4; margin: 0 0 8px; }
  .month-recap-print .hint, .month-recap-print .legend { font-size: 11px; margin: 0 0 8px; }
  .month-recap-print p { font-size: 11px; margin: 0 0 8px; }
  .month-recap-print table { width: 100%; border-collapse: collapse; font-size: 11px; }
  .month-recap-print th, .month-recap-print td { border: 1px solid #333; padding: 2px 4px; text-align: center; }
  .month-recap-print th { background: #f0f0f0; }
  .month-recap-print tr.out td { color: #777; background: #f4f4f4; }
  .month-recap-print .week-sum { margin: 3px 0 8px; }
  .month-recap-print .week-recap { margin-bottom: 4px; }
  .month-recap-print .signs { display: flex; gap: 32px; margin-top: 14px; page-break-inside: avoid; }
  .month-recap-print .sign-box { width: 220px; height: 42px; border-bottom: 1px solid #333; margin-top: 6px; }
  .month-recap-print .expense-line { margin-top: auto; padding-top: 12px; page-break-inside: avoid; }
  .month-recap-print .expense-line h2 { margin-top: 0; }
  .month-recap-print .recap-title { page-break-before: always; font-size: 22px; margin: 0 0 8px; }`;
  return { monthLabel, year, month, pages, styles };
}

export function buildMonthRecapHtml(data) {
  const { monthLabel, year, month, pages, styles } = buildMonthRecapPages(data);
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"><title>Récapitulatif ${monthLabel || `${month}/${year}`}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  body { font-family: Arial, sans-serif; color: #111; margin: 0; }
  ${styles}
</style></head><body><div class="month-recap-print">${pages}</div></body></html>`;
}

export function buildMonthRecapPrintFragment(data) {
  const { monthLabel, pages, styles } = buildMonthRecapPages(data);
  const nightStart = formatClockShort(data?.nightStart || '20:00');
  const nightEnd = formatClockShort(data?.nightEnd || '06:00');
  return {
    styles,
    html: `<div class="month-recap-print"><h2 class="recap-title">Feuille de présence — ${monthLabel || ''}</h2><p class="hint">Les jours marqués * sont hors du mois : ils sont affichés pour lire la semaine, et ne comptent pas dans les totaux. Les absences et les heures supplémentaires d’une semaine sont rattachées au mois du lundi. Nuit comptée de ${nightStart} à ${nightEnd}. Un dimanche férié est compté en dimanche.</p><p class="legend">Codes : REPOS repos · CFA, CFA7, CFA8 formation · CP congé payé · MAL maladie · ABS absence</p>${pages}</div>`
  };
}
