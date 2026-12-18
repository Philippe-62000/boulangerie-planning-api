const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];

function parseMinutes(value) {
  if (value == null || value === '') return null;
  const s = String(value).trim().toLowerCase().replace('h', ':');
  const match = s.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function minutesFromHours(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return 0;
  return Math.round(n * 60);
}

/** 00.26 = 26 minutes (heures.minutes), pas 0,26 h décimales. */
function parseClockHours(raw) {
  const s = String(raw ?? '').trim().replace(',', '.');
  if (!s || s === '+' || s === '-') return NaN;
  const sign = s.startsWith('-') ? -1 : 1;
  const body = s.replace(/^[+-]/, '').trim().toLowerCase();
  const hm = body.match(/^(\d{1,3})[h:](\d{1,2})$/);
  if (hm) {
    const minutes = Number(hm[2]);
    if (minutes > 59) return NaN;
    return sign * hoursFromMinutes(Number(hm[1]) * 60 + minutes);
  }
  const dotted = body.match(/^(\d{1,3})(?:\.(\d{1,2}))?$/);
  if (!dotted) return NaN;
  const hoursPart = Number(dotted[1]);
  const minStr = dotted[2];
  if (minStr == null) return sign * hoursPart;
  const minutes = Number(minStr);
  if (minutes > 59) return NaN;
  return sign * hoursFromMinutes(hoursPart * 60 + minutes);
}

function formatClockHours(hours) {
  const total = minutesFromHours(hours);
  if (!Number.isFinite(total)) return '00.00';
  const sign = total < 0 ? '-' : '';
  const abs = Math.abs(total);
  const whole = Math.floor(abs / 60);
  const mins = abs % 60;
  return `${sign}${String(whole).padStart(2, '0')}.${String(mins).padStart(2, '0')}`;
}

function hoursFromMinutes(minutes) {
  return (Number(minutes) || 0) / 60;
}

function formatHours(hours) {
  if (hours == null || Number.isNaN(Number(hours))) return '0h';
  const total = minutesFromHours(hours);
  const sign = total < 0 ? '-' : '';
  const abs = Math.abs(total);
  const whole = Math.floor(abs / 60);
  const mins = abs % 60;
  if (mins === 0) return `${sign}${whole}h`;
  return `${sign}${whole}h${String(mins).padStart(2, '0')}`;
}

function cpHoursForContract(contractedHours) {
  const weekly = Number(contractedHours);
  const base = Number.isFinite(weekly) && weekly > 0 ? weekly : 35;
  return Math.round((base / 6) * 10000) / 10000;
}

function getISOWeekInfo(dateInput) {
  const source = dateInput instanceof Date ? dateInput : new Date();
  const date = new Date(Date.UTC(source.getFullYear(), source.getMonth(), source.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const isoYear = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNumber = Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
  return { weekNumber, year: isoYear };
}

function getMondayOfISOWeek(weekNumber, year) {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const dayNum = jan4.getUTCDay() || 7;
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - (dayNum - 1) + (weekNumber - 1) * 7);
  monday.setUTCHours(0, 0, 0, 0);
  return monday;
}

function addIsoWeeks(weekNumber, year, delta) {
  const monday = getMondayOfISOWeek(weekNumber, year);
  monday.setUTCDate(monday.getUTCDate() + delta * 7);
  return getISOWeekInfo(new Date(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate()));
}

function toIsoDate(utcDate) {
  return utcDate.toISOString().slice(0, 10);
}

function weekDates(weekNumber, year) {
  const monday = getMondayOfISOWeek(weekNumber, year);
  return DAYS.map((day, index) => {
    const date = new Date(monday);
    date.setUTCDate(monday.getUTCDate() + index);
    return { day, date: toIsoDate(date) };
  });
}

function shiftDurationMinutes(startTime, endTime) {
  const start = parseMinutes(startTime);
  const end = parseMinutes(endTime);
  if (start == null || end == null) return 0;
  if (end <= start) return 24 * 60 - start + end;
  return end - start;
}

function minutesInNight(startTime, endTime, nightStart, nightEnd) {
  const start = parseMinutes(startTime);
  const end = parseMinutes(endTime);
  const ns = parseMinutes(nightStart);
  const ne = parseMinutes(nightEnd);
  if (start == null || end == null || ns == null || ne == null) return 0;

  const workRanges = end <= start
    ? [[start, 1440], [0, end]]
    : [[start, end]];
  const nightRanges = ns === ne
    ? [[0, 1440]]
    : (ns > ne ? [[ns, 1440], [0, ne]] : [[ns, ne]]);

  let total = 0;
  for (const [a, b] of workRanges) {
    for (const [c, d] of nightRanges) {
      const lo = Math.max(a, c);
      const hi = Math.min(b, d);
      if (hi > lo) total += hi - lo;
    }
  }
  return total;
}

function normalizeShifts(shifts) {
  return (shifts || [])
    .map((shift) => ({
      startTime: shift.startTime || shift.start || '',
      endTime: shift.endTime || shift.end || ''
    }))
    .filter((shift) => parseMinutes(shift.startTime) != null && parseMinutes(shift.endTime) != null)
    .sort((a, b) => parseMinutes(a.startTime) - parseMinutes(b.startTime))
    .slice(0, 2);
}

function dayNightHours(day, settings) {
  if (!day || day.kind !== 'shifts') return 0;
  const nightStart = settings?.nightStart || '20:00';
  const nightEnd = settings?.nightEnd || '06:00';
  const minutes = normalizeShifts(day.shifts).reduce((sum, shift) => (
    sum + minutesInNight(shift.startTime, shift.endTime, nightStart, nightEnd)
  ), 0);
  return hoursFromMinutes(minutes);
}

function computeShifts(shifts, settings) {
  const cleaned = normalizeShifts(shifts);
  const breakThreshold = Math.round((settings.breakThresholdHours ?? 5) * 60);
  const breakMinutes = settings.breakMinutes ?? 30;
  const maxDayHours = settings.maxDayHours ?? 10;
  const maxSplitGapHours = settings.maxSplitGapHours ?? 3;
  const alerts = [];

  if (!cleaned.length) {
    return {
      paidHours: 0,
      nightHours: 0,
      deductedBreakMinutes: 0,
      alerts
    };
  }

  const durations = cleaned.map((shift) => shiftDurationMinutes(shift.startTime, shift.endTime));
  let paidMinutes = durations.reduce((sum, value) => sum + value, 0);
  let deducted = 0;

  if (cleaned.length === 1) {
    if (durations[0] > breakThreshold) {
      deducted = breakMinutes;
      paidMinutes -= breakMinutes;
    }
  } else {
    const endFirst = parseMinutes(cleaned[0].endTime);
    let startSecond = parseMinutes(cleaned[1].startTime);
    if (startSecond <= endFirst) startSecond += 24 * 60;
    const gap = startSecond - endFirst;
    if (gap > maxSplitGapHours * 60) {
      alerts.push({
        type: 'split_gap',
        message: `Coupure de ${formatHours(gap / 60)} (max ${formatHours(maxSplitGapHours)})`
      });
    }
    durations.forEach((duration) => {
      if (duration > breakThreshold) {
        deducted += breakMinutes;
        paidMinutes -= breakMinutes;
      }
    });
  }

  const paidHours = Math.max(0, paidMinutes / 60);
  const nightHours = cleaned.reduce((sum, shift) => (
    sum + minutesInNight(shift.startTime, shift.endTime, settings.nightStart, settings.nightEnd) / 60
  ), 0);

  if (paidHours >= maxDayHours) {
    alerts.push({
      type: 'max_day',
      message: `Journée de ${formatHours(paidHours)} (seuil ${formatHours(maxDayHours)})`
    });
  }

  return {
    paidHours: hoursFromMinutes(Math.max(0, paidMinutes)),
    nightHours: hoursFromMinutes(Math.round(nightHours * 60)),
    deductedBreakMinutes: deducted,
    alerts
  };
}

function sanitizeDayComment(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

function emptyDay(day, date) {
  return {
    day,
    date,
    kind: 'empty',
    code: '',
    shifts: [],
    volumeHours: 0,
    paidHours: 0,
    nightHours: 0,
    sickDays: 0,
    sickHours: 0,
    cpHours: 0,
    absenceHours: 0,
    holidayHours: 0,
    deductedBreakMinutes: 0,
    isHoliday: false,
    comment: '',
    alerts: []
  };
}

function normalizedCode(code) {
  return String(code || '').trim().toUpperCase();
}

function isCfaCode(code) {
  return normalizedCode(code).startsWith('CFA');
}

const CFA_WEEKDAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi'];

function isFullWeekCfa(dates, cfaDates) {
  const weekdays = (dates || []).filter((item) => CFA_WEEKDAYS.includes(item.day) && item.date);
  if (weekdays.length < 5) return false;
  if (!cfaDates || typeof cfaDates.has !== 'function') return false;
  return weekdays.every((item) => cfaDates.has(item.date));
}

function ensureCfaWords(words) {
  const list = Array.isArray(words) ? words.filter(Boolean) : [];
  const codes = new Set(list.map((word) => normalizedCode(word.code)));
  const extra = [];
  if (!codes.has('CFA7')) {
    extra.push({
      code: 'CFA7',
      hours: 7,
      category: 'formation',
      countsInTotal: true,
      countsAsSick: false
    });
  }
  return extra.length ? list.concat(extra) : list;
}

function resolveCfaCode(settings, dates, cfaDates) {
  const safe = settings || {};
  if (isFullWeekCfa(dates, cfaDates)) {
    if (findWord(safe, 'CFA7')) return 'CFA7';
    if (findWord(safe, 'CFA')) return 'CFA';
  }
  const fallback = safe.defaultCfaCode || 'CFA8';
  return findWord(safe, fallback) ? fallback : 'CFA';
}

function isRestCode(code) {
  return normalizedCode(code) === 'REPOS';
}

function isOffCode(code) {
  const value = normalizedCode(code);
  return value === 'REPOS' || value === 'CP' || value === 'MAL' || value === 'ABS';
}

function isFullWeekWithCode(days, code) {
  const needle = normalizedCode(code);
  if (!needle) return false;
  const list = days || [];
  if (!list.length) return false;
  let hasCode = false;
  for (const raw of list) {
    const day = plainDay(raw);
    const value = normalizedCode(day.code);
    if (day.kind === 'code' && value === needle) {
      hasCode = true;
      continue;
    }
    if (day.kind === 'code' && value === 'REPOS') continue;
    if (!day.kind || day.kind === 'empty') continue;
    return false;
  }
  return hasCode;
}

function findWord(settings, code) {
  if (!code) return null;
  const needle = normalizedCode(code);
  return (settings.words || []).find((word) => normalizedCode(word.code) === needle) || null;
}

function computeDay(input, dayMeta, settings, contractedHours) {
  const base = emptyDay(dayMeta.day, dayMeta.date);
  base.comment = sanitizeDayComment(input?.comment);
  const kind = input?.kind || 'empty';

  if (kind === 'code') {
    const word = findWord(settings, input.code);
    if (!word) {
      return {
        ...base,
        kind: 'code',
        code: input.code || '',
        alerts: [{ type: 'unknown_code', message: `Mot inconnu : ${input.code || ''}` }]
      };
    }
    const category = word.category || 'autre';
    const isCp = category === 'cp' || normalizedCode(word.code) === 'CP';
    const hours = isCp
      ? cpHoursForContract(contractedHours)
      : (Number(word.hours) || 0);
    const countsInTotal = word.countsInTotal === true;
    return {
      ...base,
      kind: 'code',
      code: word.code,
      paidHours: countsInTotal ? hours : 0,
      sickDays: word.countsAsSick ? 1 : 0,
      sickHours: word.countsAsSick ? hours : 0,
      cpHours: isCp ? hours : 0,
      absenceHours: category === 'absence' ? hours : 0,
      holidayHours: 0
    };
  }

  if (kind === 'hours') {
    const volumeHours = Math.max(0, Number(input.volumeHours) || 0);
    const maxDayHours = settings.maxDayHours ?? 10;
    return {
      ...base,
      kind: 'hours',
      volumeHours,
      paidHours: volumeHours,
      alerts: volumeHours >= maxDayHours
        ? [{ type: 'max_day', message: `Journée de ${formatHours(volumeHours)} (seuil ${formatHours(maxDayHours)})` }]
        : []
    };
  }

  if (kind === 'shifts') {
    const shifts = normalizeShifts(input.shifts);
    const computed = computeShifts(shifts, settings);
    return {
      ...base,
      kind: shifts.length ? 'shifts' : 'empty',
      shifts,
      paidHours: computed.paidHours,
      nightHours: computed.nightHours,
      deductedBreakMinutes: computed.deductedBreakMinutes,
      alerts: computed.alerts
    };
  }

  return base;
}

function dayEndInfo(day) {
  if (day.kind !== 'shifts' || !day.shifts?.length) return null;
  const last = normalizeShifts(day.shifts).slice(-1)[0];
  if (!last) return null;
  const start = parseMinutes(last.startTime);
  const end = parseMinutes(last.endTime);
  if (start == null || end == null) return null;
  return { end, overnight: end <= start };
}

function dayStartMinutes(day) {
  if (day.kind !== 'shifts' || !day.shifts?.length) return null;
  const first = normalizeShifts(day.shifts)[0];
  return first ? parseMinutes(first.startTime) : null;
}

function restHoursBetween(prevDay, nextDay) {
  const prev = dayEndInfo(prevDay);
  const nextStart = dayStartMinutes(nextDay);
  if (!prev || nextStart == null) return null;
  if (prev.overnight) return (nextStart - prev.end) / 60;
  return ((24 * 60) - prev.end + nextStart) / 60;
}

function plainDay(day) {
  if (!day) return day;
  if (typeof day.toObject === 'function') return day.toObject();
  if (day._doc) return { ...day._doc };
  return { ...day };
}

function minRestAlert(rest, minRest, message) {
  return {
    type: 'min_rest',
    message: message || `Repos ${formatHours(rest)} avant la prise de poste (mini ${formatHours(minRest)})`
  };
}

function applyShortRest(target, prevDay, nextDay, minRest, message) {
  const rest = restHoursBetween(prevDay, nextDay);
  if (rest == null || rest + 1e-6 >= minRest) return target;
  return {
    ...target,
    alerts: [...(target.alerts || []), minRestAlert(rest, minRest, message)]
  };
}

const MINOR_MAX_DAY_HOURS = 8;

function isoDateParts(isoDate) {
  const [year, month, day] = String(isoDate || '').split('-').map(Number);
  if (!year || !month || !day) return null;
  return { year, month, day };
}

function ageOnIsoDate(birthDate, isoDate) {
  if (!birthDate) return null;
  const birth = new Date(birthDate);
  if (Number.isNaN(birth.getTime())) return null;
  const on = isoDateParts(isoDate);
  const onYear = on ? on.year : new Date().getFullYear();
  const onMonth = on ? on.month : (new Date().getMonth() + 1);
  const onDay = on ? on.day : new Date().getDate();
  const birthYear = birth.getUTCFullYear();
  const birthMonth = birth.getUTCMonth() + 1;
  const birthDay = birth.getUTCDate();
  let age = onYear - birthYear;
  if (onMonth < birthMonth || (onMonth === birthMonth && onDay < birthDay)) age -= 1;
  return age;
}

function isMinorEmployee(employee, isoDate) {
  if (!employee) return false;
  const fromBirth = ageOnIsoDate(employee.birthDate, isoDate);
  if (fromBirth != null) return fromBirth < 18;
  return Number(employee.age) < 18;
}

function applyMinorDayAlerts(days, isMinor) {
  if (!isMinor) {
    return (days || []).map((raw) => {
      const day = plainDay(raw);
      const alerts = (day.alerts || []).filter((alert) => alert.type !== 'minor_max_day');
      return alerts.length === (day.alerts || []).length ? day : { ...day, alerts };
    });
  }
  return (days || []).map((raw) => {
    const day = plainDay(raw);
    const paid = Number(day.paidHours) || 0;
    const alerts = (day.alerts || []).filter((alert) => alert.type !== 'minor_max_day');
    if (paid > MINOR_MAX_DAY_HOURS + 1e-6) {
      return {
        ...day,
        alerts: [
          ...alerts.filter((alert) => alert.type !== 'max_day'),
          {
            type: 'minor_max_day',
            message: `Mineur : journée de ${formatHours(paid)} (maximum 8h)`
          }
        ]
      };
    }
    return alerts.length === (day.alerts || []).length ? day : { ...day, alerts };
  });
}

function applyRestAlerts(days, settings, adjacent = {}) {
  const minRest = settings.minRestHours ?? 11;
  const next = days.map((day) => {
    const plain = plainDay(day);
    return {
      ...plain,
      alerts: (plain.alerts || []).filter((alert) => alert.type !== 'min_rest')
    };
  });

  if (adjacent.previousDay && next.length) {
    next[0] = applyShortRest(
      next[0],
      plainDay(adjacent.previousDay),
      next[0],
      minRest
    );
  }

  for (let i = 1; i < next.length; i += 1) {
    next[i] = applyShortRest(next[i], next[i - 1], next[i], minRest);
  }

  if (adjacent.nextDay && next.length) {
    const last = next.length - 1;
    const rest = restHoursBetween(next[last], plainDay(adjacent.nextDay));
    if (rest != null && rest + 1e-6 < minRest) {
      next[last] = {
        ...next[last],
        alerts: [
          ...(next[last].alerts || []),
          minRestAlert(
            rest,
            minRest,
            `Repos ${formatHours(rest)} avant la prise de poste du lundi suivant (mini ${formatHours(minRest)})`
          )
        ]
      };
    }
  }
  return next;
}

function overtimeFromPaid(paidHours, settings) {
  const from25 = settings.ot25FromHour ?? 36;
  const to25 = settings.ot25ToHour ?? 43;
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
    ot25: hoursFromMinutes(minutesFromHours(ot25)),
    ot50: hoursFromMinutes(minutesFromHours(ot50))
  };
}

function dayCpHours(day, contractedHours) {
  if (normalizedCode(day?.code) !== 'CP') return 0;
  const stored = Number(day?.cpHours) || 0;
  return stored > 0 ? stored : cpHoursForContract(contractedHours);
}

function dayPremiumHours(day) {
  const paid = Number(day?.paidHours) || 0;
  if (paid <= 0) return 0;
  if (day.day === 'Dimanche' || day.isHoliday || Number(day.holidayHours) > 0) return paid;
  return 0;
}

function recapWeeksFromDays(days, settings, contractedHours) {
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
    week.cpHours += dayCpHours(day, contractedHours);
    week.premiumHours += dayPremiumHours(day);
    week.nightHours += Number(day.nightHours) || 0;
    week.sickDays += Number(day.sickDays) || 0;
  });
  return Array.from(map.values())
    .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)))
    .map((week) => {
      const overtime = overtimeFromPaid(week.paidHours, settings || {});
      return {
        ...week,
        paidHours: hoursFromMinutes(minutesFromHours(week.paidHours)),
        cpHours: hoursFromMinutes(minutesFromHours(week.cpHours)),
        premiumHours: hoursFromMinutes(minutesFromHours(week.premiumHours)),
        nightHours: hoursFromMinutes(minutesFromHours(week.nightHours)),
        ot25: overtime.ot25,
        ot50: overtime.ot50
      };
    });
}

function isHolidayBlankOrRest(day) {
  if (!day || day.day === 'Dimanche') return false;
  if (day.kind === 'shifts' || day.kind === 'hours') return false;
  const code = normalizedCode(day.code);
  if (day.kind === 'code' && code && code !== 'REPOS') return false;
  return true;
}

function withHolidayHours(days, holidayDates = [], contractedHours) {
  const set = new Set(holidayDates || []);
  const credit = cpHoursForContract(contractedHours);
  return (days || []).map((raw) => {
    const day = plainDay(raw);
    const isHoliday = !!day.date && set.has(day.date);
    if (!isHoliday || day.day === 'Dimanche') {
      return { ...day, isHoliday, holidayHours: 0 };
    }
    const paid = Number(day.paidHours) || 0;
    if (isHolidayBlankOrRest(day)) {
      return {
        ...day,
        isHoliday: true,
        paidHours: credit,
        holidayHours: credit
      };
    }
    if ((day.kind === 'shifts' || day.kind === 'hours') && paid > 0) {
      return { ...day, isHoliday: true, holidayHours: paid };
    }
    return { ...day, isHoliday: true, holidayHours: 0 };
  });
}

function refreshDayComputation(day, settings, contractedHours) {
  const plain = plainDay(day) || {};
  const meta = { day: plain.day, date: plain.date };
  const comment = plain.comment || '';
  if (plain.kind === 'shifts') {
    return computeDay({ kind: 'shifts', shifts: plain.shifts, comment }, meta, settings, contractedHours);
  }
  if (plain.kind === 'code') {
    return computeDay({ kind: 'code', code: plain.code, comment }, meta, settings, contractedHours);
  }
  if (plain.kind === 'hours') {
    return computeDay({ kind: 'hours', volumeHours: plain.volumeHours, comment }, meta, settings, contractedHours);
  }
  return computeDay({ kind: 'empty', comment }, meta, settings, contractedHours);
}

function withCpHours(days, settings, contractedHours) {
  const hoursPerDay = cpHoursForContract(contractedHours);
  return (days || []).map((raw) => {
    const day = plainDay(raw);
    if (normalizedCode(day.code) !== 'CP') {
      return Number(day.cpHours) ? { ...day, cpHours: 0 } : day;
    }
    if (Number(day.cpHours) === hoursPerDay) return day;
    return { ...day, cpHours: hoursPerDay };
  });
}

function summarizeDays(days, contractedHours, settings, holidayDates = [], adjacent = {}, flags = {}) {
  const refreshed = (days || []).map((day) => refreshDayComputation(day, settings, contractedHours));
  const withRest = applyRestAlerts(
    withHolidayHours(withCpHours(refreshed, settings, contractedHours), holidayDates, contractedHours),
    settings,
    adjacent
  );
  const withMinor = applyMinorDayAlerts(withRest, flags.isMinor);
  const weeklyPaidHours = hoursFromMinutes(withMinor.reduce((sum, day) => sum + minutesFromHours(day.paidHours), 0));
  const weeklyNightHours = hoursFromMinutes(withMinor.reduce((sum, day) => sum + minutesFromHours(day.nightHours), 0));
  const weeklySickDays = withMinor.reduce((sum, day) => sum + (day.sickDays || 0), 0);
  const weeklySickHours = hoursFromMinutes(withMinor.reduce((sum, day) => sum + minutesFromHours(day.sickHours), 0));
  const weeklyCpHours = hoursFromMinutes(withMinor.reduce((sum, day) => (
    normalizedCode(day.code) === 'CP' ? sum + minutesFromHours(day.cpHours) : sum
  ), 0));
  const weeklyAbsenceHours = hoursFromMinutes(withMinor.reduce((sum, day) => sum + minutesFromHours(day.absenceHours), 0));
  const weeklyHolidayHours = hoursFromMinutes(withMinor.reduce((sum, day) => sum + minutesFromHours(day.holidayHours), 0));
  const overtime = overtimeFromPaid(weeklyPaidHours, settings);
  const alertCount = withMinor.reduce((sum, day) => sum + (day.alerts?.length || 0), 0);

  return {
    days: withMinor,
    weeklyPaidHours,
    weeklyNightHours,
    weeklySickDays,
    weeklySickHours,
    weeklyCpHours,
    weeklyAbsenceHours,
    weeklyHolidayHours,
    weeklyOt25: overtime.ot25,
    weeklyOt50: overtime.ot50,
    contractedHours: Number(contractedHours) || 0,
    alertCount
  };
}

function defaultWords() {
  return [
    { code: 'REPOS', hours: 0, category: 'repos', countsInTotal: false, countsAsSick: false },
    { code: 'CFA', hours: 7, category: 'formation', countsInTotal: true, countsAsSick: false },
    { code: 'CFA7', hours: 7, category: 'formation', countsInTotal: true, countsAsSick: false },
    { code: 'CFA8', hours: 8, category: 'formation', countsInTotal: true, countsAsSick: false },
    { code: 'CP', hours: 0, category: 'cp', countsInTotal: false, countsAsSick: false },
    { code: 'MAL', hours: 0, category: 'maladie', countsInTotal: false, countsAsSick: true },
    { code: 'ABS', hours: 0, category: 'absence', countsInTotal: false, countsAsSick: false }
  ];
}

function defaultSettings() {
  return {
    sundayOpen: false,
    breakThresholdHours: 5,
    breakMinutes: 30,
    maxDayHours: 10,
    minRestHours: 11,
    maxSplitGapHours: 3,
    nightStart: '20:00',
    nightEnd: '06:00',
    ot25FromHour: 36,
    ot25ToHour: 43,
    ot50FromHour: 44,
    defaultCfaCode: 'CFA8',
    words: defaultWords()
  };
}

module.exports = {
  DAYS,
  parseMinutes,
  parseClockHours,
  formatClockHours,
  formatHours,
  minutesFromHours,
  hoursFromMinutes,
  getISOWeekInfo,
  getMondayOfISOWeek,
  addIsoWeeks,
  weekDates,
  normalizeShifts,
  computeDay,
  sanitizeDayComment,
  cpHoursForContract,
  emptyDay,
  plainDay,
  normalizedCode,
  isCfaCode,
  isFullWeekCfa,
  ensureCfaWords,
  resolveCfaCode,
  isRestCode,
  isOffCode,
  isFullWeekWithCode,
  findWord,
  applyRestAlerts,
  applyMinorDayAlerts,
  isMinorEmployee,
  MINOR_MAX_DAY_HOURS,
  withHolidayHours,
  summarizeDays,
  overtimeFromPaid,
  dayCpHours,
  dayPremiumHours,
  dayNightHours,
  recapWeeksFromDays,
  defaultSettings,
  defaultWords
};
