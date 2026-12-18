const mongoose = require('mongoose');
const Employee = require('../models/Employee');
const RecupHour = require('../models/RecupHour');
const PlanningImperative = require('../models/PlanningImperative');
const StaffPlanningSettings = require('../models/StaffPlanningSettings');
const StaffWeekPlanning = require('../models/StaffWeekPlanning');
const VacationRequest = require('../models/VacationRequest');
const SickLeave = require('../models/SickLeave');
const emailService = require('../services/emailService');
const hours = require('../services/staffPlanningHours');
const frenchHolidays = require('../utils/frenchPublicHolidays');
const { findEmployeeByPersonName } = require('../utils/personName');
const { trainingDatesByEmployee, trainingKindByEmployee } = require('../utils/apprenticeCfaDates');
const { sanitizePlanningNote } = require('../utils/staffPlanningNote');

function settingsPlain(doc) {
  const json = doc.toObject ? doc.toObject() : doc;
  return {
    sundayOpen: json.sundayOpen,
    breakThresholdHours: json.breakThresholdHours,
    breakMinutes: json.breakMinutes,
    maxDayHours: json.maxDayHours,
    minRestHours: json.minRestHours,
    maxSplitGapHours: json.maxSplitGapHours,
    nightStart: json.nightStart,
    nightEnd: json.nightEnd,
    ot25FromHour: json.ot25FromHour,
    ot25ToHour: json.ot25ToHour,
    ot50FromHour: json.ot50FromHour,
    defaultCfaCode: json.defaultCfaCode || 'CFA8',
    employeeOrder: Array.isArray(json.employeeOrder) ? json.employeeOrder.map(String) : [],
    testMode: !!json.testMode,
    testEmployeeIds: Array.isArray(json.testEmployeeIds) ? json.testEmployeeIds.map(String) : [],
    words: hours.ensureCfaWords((json.words || []).filter((word) => (
      word && String(word.code).toUpperCase() !== 'FERIE' && word.category !== 'ferie'
    )))
  };
}

function canNotifyEmployee(settings, employeeId) {
  if (!settings?.testMode) return true;
  const allowed = new Set((settings.testEmployeeIds || []).map(String).filter(Boolean));
  return allowed.has(String(employeeId || ''));
}

function toPlain(doc) {
  if (doc == null) return doc;
  if (typeof doc.toObject === 'function') return doc.toObject();
  if (doc._doc) return { ...doc._doc };
  return { ...doc };
}

/** Espace salarié : le bandeau « planning modifié » n’apparaît qu’après « Envoyer notification ». */
function acknowledgementVisibleToEmployee(ack, notifyAllowed) {
  if (!ack) return null;
  const plain = toPlain(ack);
  const hideModified = !notifyAllowed || (plain.stale && !plain.changeNotifiedAt);
  if (hideModified && plain.stale) {
    return { ...plain, stale: false };
  }
  return plain;
}

function isPublishedForecast(week) {
  return week?.status === 'validated' || week?.status === 'sent';
}

function publishedWeekFilter(weekNumber, year) {
  const filter = {
    $or: [
      { status: { $in: ['validated', 'sent'] } },
      { actualStatus: 'validated' }
    ]
  };
  if (weekNumber && year) {
    filter.weekNumber = weekNumber;
    filter.year = year;
  }
  return filter;
}

function invalidateAcknowledgements(week, employeeIds) {
  const ids = new Set((employeeIds || []).map(String).filter(Boolean));
  if (!week || !ids.size) return false;
  let changed = false;
  week.acknowledgements = (week.acknowledgements || []).map((item) => {
    const plain = toPlain(item);
    if (!ids.has(String(plain.employeeId))) return item;
    const waitingWithoutMail = plain.stale && !plain.changeNotifiedAt;
    if (waitingWithoutMail) return item;
    changed = true;
    return {
      ...plain,
      stale: true,
      staleAt: new Date(),
      changeNotifiedAt: null,
      changeNotifiedTo: ''
    };
  });
  if (changed) week.markModified('acknowledgements');
  return changed;
}

function skipBulkSendReason(row, week) {
  const ack = (week.acknowledgements || []).find((item) => String(item.employeeId) === String(row.employeeId));
  if (ack && !ack.stale) return { reason: 'acked', label: 'Déjà pris connaissance' };
  if (ack && ack.stale && ack.changeNotifiedAt) {
    return { reason: 'notified', label: 'Notification déjà envoyée' };
  }
  if (hours.isFullWeekWithCode(row.days, 'CP')) return { reason: 'cp', label: 'Congés toute la semaine' };
  if (hours.isFullWeekWithCode(row.days, 'MAL')) return { reason: 'mal', label: 'Maladie toute la semaine' };
  return null;
}

function stampChangeNotifications(week, results) {
  if (!week || !Array.isArray(results) || !results.length) return false;
  const byId = new Map(
    (week.acknowledgements || []).map((item) => [String(item.employeeId), item])
  );
  let changed = false;
  results.forEach((result) => {
    if (!result?.ok || !result.employeeId) return;
    const ack = byId.get(String(result.employeeId));
    if (!ack || !ack.stale) return;
    ack.changeNotifiedAt = new Date();
    ack.changeNotifiedTo = result.email || ack.changeNotifiedTo || '';
    changed = true;
  });
  if (changed) week.markModified('acknowledgements');
  return changed;
}

function holidayDatesOf(week) {
  return Array.isArray(week?.holidayDates) ? week.holidayDates.filter(Boolean) : [];
}

function ignoredHolidayDatesOf(week) {
  return Array.isArray(week?.ignoredHolidayDates) ? week.ignoredHolidayDates.filter(Boolean) : [];
}

function applyOfficialHolidays(weekDoc, dates, holidayDates) {
  const isoDates = (dates || []).map((item) => item.date);
  const official = frenchHolidays.holidaysForIsoDates(isoDates);
  const ignored = new Set(ignoredHolidayDatesOf(weekDoc));
  ignored.forEach((date) => holidayDates.delete(date));
  official.forEach((date) => {
    if (!ignored.has(date)) holidayDates.add(date);
  });
}

function isProtectedCfa(day, cfaDates) {
  return !!(cfaDates && day?.date && cfaDates.has(day.date));
}

function isoDateOnly(value) {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  return todayIsoParis(new Date(value));
}

function eachIsoDateInclusive(start, end) {
  const dates = [];
  let current = isoDateOnly(start);
  const last = isoDateOnly(end);
  while (current && last && current <= last) {
    dates.push(current);
    const [year, month, day] = current.split('-').map(Number);
    const next = new Date(Date.UTC(year, month - 1, day + 1));
    current = next.toISOString().slice(0, 10);
  }
  return dates;
}

function weekInfoFromIso(iso) {
  const [year, month, day] = String(iso).split('-').map(Number);
  return hours.getISOWeekInfo(new Date(year, month - 1, day, 12, 0, 0));
}

function matchEmployeeForRequest(employees, request) {
  const email = String(request?.employeeEmail || '').trim().toLowerCase();
  if (email) {
    const byEmail = employees.find((employee) => String(employee.email || '').trim().toLowerCase() === email);
    if (byEmail) return byEmail;
  }
  return findEmployeeByPersonName(employees, request?.employeeName);
}

async function overlayValidatedCpOnWeek(weekDoc, settings, cfaMap, employees, holidayDates, restMaps) {
  const dates = hours.weekDates(weekDoc.weekNumber, weekDoc.year);
  if (!dates.length) return weekDoc;
  const first = dates[0].date;
  const last = dates[dates.length - 1].date;
  let vacations = [];
  try {
    vacations = await VacationRequest.find({
      status: 'validated',
      startDate: { $lte: new Date(`${last}T23:59:59.999Z`) },
      endDate: { $gte: new Date(`${first}T00:00:00.000Z`) }
    }).select('employeeName employeeEmail startDate endDate').lean();
  } catch (error) {
    console.error('staff-planning overlay CP', error);
    return weekDoc;
  }
  if (!vacations.length) return weekDoc;

  const weekDateSet = new Set(dates.map((item) => item.date));
  const datesByEmployeeId = new Map();
  vacations.forEach((vacation) => {
    const employee = matchEmployeeForRequest(employees, vacation);
    if (!employee) return;
    const id = String(employee._id);
    const set = datesByEmployeeId.get(id) || new Set();
    eachIsoDateInclusive(vacation.startDate, vacation.endDate).forEach((iso) => {
      if (weekDateSet.has(iso)) set.add(iso);
    });
    if (set.size) datesByEmployeeId.set(id, set);
  });
  if (!datesByEmployeeId.size) return weekDoc;

  const changedIds = [];
  const applyOnRows = (rows) => (rows || []).map((row) => {
    const cpDates = datesByEmployeeId.get(String(row.employeeId));
    if (!cpDates || !cpDates.size) return row;
    const cfaDates = cfaMap.get(String(row.employeeId));
    const plain = toPlain(row);
    let changed = false;
    let appliedNewCp = false;
    const days = (plain.days || []).map((raw) => {
      const day = hours.plainDay(raw);
      if (!cpDates.has(day.date)) return day;
      if (isProtectedCfa(day, cfaDates)) return day;
      if (hours.isRestCode(day.code)) return day;
      if (!settings.sundayOpen && day.day === 'Dimanche') return day;
      const wasCp = hours.normalizedCode(day.code) === 'CP';
      const next = applyCodeToDay(day, 'CP', settings, plain.contractedHours);
      if (wasCp
        && Math.round((Number(day.cpHours) || 0) * 10000) === Math.round((Number(next.cpHours) || 0) * 10000)) {
        return day;
      }
      if (!wasCp) appliedNewCp = true;
      changed = true;
      return next;
    });
    if (appliedNewCp) changedIds.push(String(row.employeeId));
    return changed ? summarizeRow(
      { ...plain, days },
      settings,
      holidayDates,
      adjacentForEmployee(restMaps, row.employeeId)
    ) : row;
  });

  weekDoc.rows = applyOnRows(weekDoc.rows);
  if (hasActualLayer(weekDoc) && weekDoc.actualStatus !== 'validated') {
    weekDoc.actualRows = applyOnRows(weekDoc.actualRows);
  }
  if (changedIds.length) invalidateAcknowledgements(weekDoc, changedIds);
  return weekDoc;
}

async function overlayValidatedMalOnWeek(weekDoc, settings, cfaMap, employees, holidayDates, restMaps) {
  const dates = hours.weekDates(weekDoc.weekNumber, weekDoc.year);
  if (!dates.length) return weekDoc;
  const first = dates[0].date;
  const last = dates[dates.length - 1].date;
  let sickLeaves = [];
  try {
    sickLeaves = await SickLeave.find({
      status: { $in: ['validated', 'declared'] },
      startDate: { $lte: new Date(`${last}T23:59:59.999Z`) },
      endDate: { $gte: new Date(`${first}T00:00:00.000Z`) }
    }).select('employeeName employeeEmail startDate endDate therapeuticPartTime').lean();
  } catch (error) {
    console.error('staff-planning overlay MAL', error);
    return weekDoc;
  }
  sickLeaves = (sickLeaves || []).filter((item) => !item.therapeuticPartTime);
  if (!sickLeaves.length) return weekDoc;

  const weekDateSet = new Set(dates.map((item) => item.date));
  const datesByEmployeeId = new Map();
  sickLeaves.forEach((sickLeave) => {
    const employee = matchEmployeeForRequest(employees, sickLeave);
    if (!employee) return;
    const id = String(employee._id);
    const set = datesByEmployeeId.get(id) || new Set();
    eachIsoDateInclusive(sickLeave.startDate, sickLeave.endDate).forEach((iso) => {
      if (weekDateSet.has(iso)) set.add(iso);
    });
    if (set.size) datesByEmployeeId.set(id, set);
  });
  if (!datesByEmployeeId.size) return weekDoc;

  const changedIds = [];
  const applyOnRows = (rows) => (rows || []).map((row) => {
    const malDates = datesByEmployeeId.get(String(row.employeeId));
    if (!malDates || !malDates.size) return row;
    const cfaDates = cfaMap.get(String(row.employeeId));
    const plain = toPlain(row);
    let changed = false;
    let appliedNewMal = false;
    const days = (plain.days || []).map((raw) => {
      const day = hours.plainDay(raw);
      if (!malDates.has(day.date)) return day;
      if (isProtectedCfa(day, cfaDates)) return day;
      if (hours.isRestCode(day.code)) return day;
      if (!settings.sundayOpen && day.day === 'Dimanche') return day;
      if (hours.normalizedCode(day.code) === 'MAL') return day;
      appliedNewMal = true;
      changed = true;
      return applyCodeToDay(day, 'MAL', settings, plain.contractedHours);
    });
    if (appliedNewMal) changedIds.push(String(row.employeeId));
    return changed ? summarizeRow(
      { ...plain, days },
      settings,
      holidayDates,
      adjacentForEmployee(restMaps, row.employeeId)
    ) : row;
  });

  weekDoc.rows = applyOnRows(weekDoc.rows);
  if (hasActualLayer(weekDoc) && weekDoc.actualStatus !== 'validated') {
    weekDoc.actualRows = applyOnRows(weekDoc.actualRows);
  }
  if (changedIds.length) invalidateAcknowledgements(weekDoc, changedIds);
  return weekDoc;
}

function copyDayPayload(day) {
  const plain = hours.plainDay(day) || {};
  return {
    kind: plain.kind || 'empty',
    code: plain.code,
    shifts: plain.shifts,
    volumeHours: plain.volumeHours,
    comment: plain.comment || ''
  };
}

async function ensureWeekDoc(weekNumber, year, settings) {
  let week = await StaffWeekPlanning.findOne({ weekNumber, year });
  if (!week) {
    week = new StaffWeekPlanning({
      weekNumber,
      year,
      status: 'draft',
      sundayOpen: settings.sundayOpen,
      holidayDates: [],
      ignoredHolidayDates: [],
      rows: []
    });
  }
  await syncWeekRows(week, settings);
  week.markModified('rows');
  week.markModified('holidayDates');
  if (hasActualLayer(week)) week.markModified('actualRows');
  await week.save();
  return week;
}

async function copyRowsPreserveCfa({ source, dest, employeeIds, settings, actor }) {
  captureForecastOriginIfNeeded(dest, actor);
  const destDates = hours.weekDates(dest.weekNumber, dest.year);
  const holidayDates = holidayDatesOf(dest);
  const cfaMap = await trainingDatesByEmployee(destDates);
  const selected = new Set((employeeIds || []).map(String));
  const sourceById = new Map((source.rows || []).map((row) => [String(row.employeeId), row]));
  let copiedDays = 0;
  let skippedCfa = 0;

  const sourceRows = dest.toObject ? dest.toObject().rows : dest.rows;
  dest.rows = (sourceRows || []).map((row) => {
    const id = String(row.employeeId);
    if (selected.size && !selected.has(id)) return row;
    const srcRow = sourceById.get(id);
    if (!srcRow) return row;
    const cfaDates = cfaMap.get(id);
    const plain = toPlain(row);
    const days = destDates.map((meta) => {
      const found = (plain.days || []).find((item) => hours.plainDay(item).day === meta.day);
      const destDay = found
        ? { ...hours.plainDay(found), date: meta.date }
        : hours.emptyDay(meta.day, meta.date);
      const srcFound = (srcRow.days || []).find((item) => hours.plainDay(item).day === meta.day);
      if (!srcFound) return destDay;
      const srcDay = hours.plainDay(srcFound);
      if (hours.isCfaCode(srcDay.code) || isProtectedCfa(destDay, cfaDates)) {
        skippedCfa += 1;
        return destDay;
      }
      copiedDays += 1;
      return hours.computeDay(copyDayPayload(srcDay), meta, settings, plain.contractedHours);
    });
    return summarizeRow({ ...plain, days }, settings, holidayDates);
  });

  if (isPublishedForecast(dest)) {
    invalidateAcknowledgements(dest, selected.size ? Array.from(selected) : (sourceRows || []).map((row) => String(row.employeeId)));
  } else {
    dest.status = 'draft';
  }
  await syncWeekRows(dest, settings);
  dest.markModified('rows');
  dest.markModified('holidayDates');
  rememberForecastSnapshot(dest, actor, 'edit');
  await dest.save();
  return { week: dest, copiedDays, skippedCfa };
}

function emptyEmployeeStats() {
  return {
    saturday: { rest: 0, worked: 0 },
    sunday: { rest: 0, worked: 0 },
    holiday: { rest: 0, worked: 0 },
    sickDays: 0,
    absences: 0
  };
}

function accumulateDayStats(stats, day, holidaySet) {
  const plain = hours.plainDay(day) || {};
  const code = hours.normalizedCode(plain.code);
  const isHoliday = !!(plain.isHoliday || (plain.date && holidaySet.has(plain.date)));
  const isRest = plain.kind === 'code' && hours.isRestCode(code);
  const isSick = (plain.sickDays || 0) > 0 || code === 'MAL';
  const isAbs = (plain.absenceHours || 0) > 0 || code === 'ABS';
  const holidayCredit = isHoliday
    && plain.day !== 'Dimanche'
    && (plain.kind === 'empty' || !plain.kind || (plain.kind === 'code' && hours.isRestCode(code)))
    && (Number(plain.holidayHours) || 0) > 0;
  const isWork = !holidayCredit && (
    hours.isCfaCode(code)
    || plain.kind === 'shifts'
    || plain.kind === 'hours'
    || (Number(plain.paidHours) || 0) > 0
  );
  const isOff = plain.kind === 'code' && hours.isOffCode(code);

  if (plain.day === 'Samedi') {
    if (isRest) stats.saturday.rest += 1;
    else if (isWork) stats.saturday.worked += 1;
  }
  if (plain.day === 'Dimanche') {
    if (isRest) stats.sunday.rest += 1;
    else if (isWork) stats.sunday.worked += 1;
  }
  if (isHoliday) {
    if (isWork) stats.holiday.worked += 1;
    else if (isRest || isOff || !plain.kind || plain.kind === 'empty') stats.holiday.rest += 1;
  }
  if (isSick) stats.sickDays += 1;
  if (isAbs) stats.absences += 1;
}

function rowBoundaryDay(row, edge) {
  const days = ((toPlain(row) || {}).days || []).map((day) => hours.plainDay(day)).filter(Boolean);
  if (!days.length) return null;
  return edge === 'first' ? days[0] : days[days.length - 1];
}

function adjacentMapsFromWeeks(previousWeek, nextWeek, useActual = false) {
  const rowsOf = (week) => {
    if (!week) return [];
    if (useActual && Array.isArray(week.actualRows) && week.actualRows.length) return week.actualRows;
    return week.rows || [];
  };
  const prev = new Map();
  const next = new Map();
  rowsOf(previousWeek).forEach((row) => {
    prev.set(String(row.employeeId), rowBoundaryDay(row, 'last'));
  });
  rowsOf(nextWeek).forEach((row) => {
    next.set(String(row.employeeId), rowBoundaryDay(row, 'first'));
  });
  return { prev, next };
}

function adjacentForEmployee(maps, employeeId) {
  const id = String(employeeId || '');
  return {
    previousDay: maps?.prev?.get(id) || null,
    nextDay: maps?.next?.get(id) || null
  };
}

async function loadAdjacentWeeks(weekNumber, year) {
  const prev = hours.addIsoWeeks(weekNumber, year, -1);
  const next = hours.addIsoWeeks(weekNumber, year, 1);
  const [previousWeek, nextWeek] = await Promise.all([
    StaffWeekPlanning.findOne({ weekNumber: prev.weekNumber, year: prev.year }).select('rows actualRows').lean(),
    StaffWeekPlanning.findOne({ weekNumber: next.weekNumber, year: next.year }).select('rows actualRows').lean()
  ]);
  return { previousWeek, nextWeek };
}

function summarizeRow(row, settings, holidayDates, adjacent = {}) {
  const plain = toPlain(row) || {};
  const days = (plain.days || []).map((day) => hours.plainDay(day));
  const isMinor = !!plain.isMinor;
  const summarized = hours.summarizeDays(days, plain.contractedHours, settings, holidayDates, adjacent, { isMinor });
  const recupHours = Number(plain.recupHours) || 0;
  const accountant = hours.hoursFromMinutes(
    hours.minutesFromHours(Number(summarized.weeklyPaidHours) || 0)
    - hours.minutesFromHours(recupHours)
  );
  const overtime = hours.overtimeFromPaid(accountant, settings);
  return {
    employeeId: plain.employeeId,
    employeeName: plain.employeeName,
    contractedHours: plain.contractedHours,
    employeeCategory: plain.employeeCategory || 'vente',
    isMinor,
    ...summarized,
    recupHours,
    recupComment: plain.recupComment || '',
    weeklyAccountantHours: accountant,
    weeklyOt25: overtime.ot25,
    weeklyOt50: overtime.ot50
  };
}

function planningEmployeeFilter() {
  return { isActive: true, showInStaffPlanning: { $ne: false } };
}

function mondayLocalFromIsoWeek(weekNumber, year) {
  const utcMonday = hours.getMondayOfISOWeek(weekNumber, year);
  const iso = utcMonday.toISOString().slice(0, 10);
  const parsed = new Date(iso);
  const result = new Date(parsed);
  const day = result.getDay() || 7;
  if (day !== 1) result.setDate(result.getDate() - (day - 1));
  result.setHours(0, 0, 0, 0);
  return result;
}

function weekKeyFromIsoDate(isoDate) {
  const [yearPart, monthPart, dayPart] = String(isoDate || '').split('-').map(Number);
  if (!yearPart || !monthPart || !dayPart) return '';
  const info = hours.getISOWeekInfo(new Date(Date.UTC(yearPart, monthPart - 1, dayPart)));
  return `${info.year}-W${String(info.weekNumber).padStart(2, '0')}`;
}

function applyRecupToMonth(acc, row, prefix) {
  const monday = (row.days || []).find((day) => day.day === 'Lundi')?.date;
  if (monday && String(monday).startsWith(prefix)) {
    acc.paidHours -= Number(row.recupHours) || 0;
  }
}

function recordRecupByWeek(acc, row, prefix) {
  const monday = (row.days || []).find((day) => day.day === 'Lundi')?.date;
  const recup = Number(row.recupHours) || 0;
  if (!monday || !String(monday).startsWith(prefix) || !recup) return;
  const key = weekKeyFromIsoDate(monday);
  if (!key) return;
  if (!acc.recupByWeek) acc.recupByWeek = {};
  acc.recupByWeek[key] = (acc.recupByWeek[key] || 0) + recup;
}

function weeksWithCounterPay(days, recupByWeek, settings, contractedHours) {
  return hours.recapWeeksFromDays(days, settings, contractedHours).map((week) => {
    const key = `${week.year}-W${String(week.weekNumber).padStart(2, '0')}`;
    const recup = recupByWeek?.[key] || 0;
    const worked = hours.hoursFromMinutes(
      hours.minutesFromHours(week.paidHours) - hours.minutesFromHours(recup)
    );
    const paidHours = hours.hoursFromMinutes(
      hours.minutesFromHours(worked) + hours.minutesFromHours(week.cpHours)
    );
    if (!recup && !(Number(week.cpHours) > 0)) return { ...week, paidHours };
    const overtime = hours.overtimeFromPaid(worked, settings);
    const fromCounter = recup < 0 ? Math.abs(recup) : 0;
    return {
      ...week,
      paidHours,
      counterHours: fromCounter
        ? hours.hoursFromMinutes(hours.minutesFromHours(fromCounter))
        : 0,
      ot25: overtime.ot25,
      ot50: overtime.ot50
    };
  });
}

function isoWeekOfDate(isoDate) {
  const [yearPart, monthPart, dayPart] = String(isoDate || '').split('-').map(Number);
  if (!yearPart || !monthPart || !dayPart) return { year: 0, weekNumber: 0 };
  return hours.getISOWeekInfo(new Date(Date.UTC(yearPart, monthPart - 1, dayPart)));
}

function buildSheetWeeks(presenceRows, contractedHours, settings, prefix) {
  return (presenceRows || []).map((row) => {
    const days = (row.days || [])
      .map((day) => ({
        ...day,
        nightHours: hours.dayNightHours(day, settings)
      }))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (!days.length) return null;
    const monday = days.find((day) => day.day === 'Lundi')?.date || days[0].date;
    const info = isoWeekOfDate(monday);
    const mondayInMonth = String(monday).startsWith(prefix);
    const inMonth = days.filter((day) => day.inMonth);
    const displayMinutes = (day) => hours.minutesFromHours((Number(day.paidHours) || 0) + (Number(day.cpHours) || 0));
    const realisedMinutes = inMonth.reduce((sum, day) => sum + displayMinutes(day), 0);
    const fullMinutes = days.reduce((sum, day) => sum + displayMinutes(day), 0);
    const workedFull = days.reduce((sum, day) => sum + hours.minutesFromHours(day.paidHours), 0);
    const recup = mondayInMonth ? (Number(row.recupHours) || 0) : 0;
    const recupMinutes = hours.minutesFromHours(recup);
    const sundayMinutes = inMonth
      .filter((day) => day.day === 'Dimanche')
      .reduce((sum, day) => sum + hours.minutesFromHours(day.paidHours), 0);
    const holidayMinutes = inMonth
      .filter((day) => day.isHoliday && day.day !== 'Dimanche')
      .reduce((sum, day) => sum + hours.minutesFromHours(day.paidHours), 0);
    const nightMinutes = inMonth.reduce((sum, day) => sum + hours.minutesFromHours(day.nightHours), 0);
    const sickDays = inMonth.reduce((sum, day) => sum + (Number(day.sickDays) || 0), 0);
    const overtime = mondayInMonth
      ? hours.overtimeFromPaid(hours.hoursFromMinutes(workedFull - recupMinutes), settings)
      : { ot25: 0, ot50: 0 };
    const absenceMinutes = mondayInMonth
      ? Math.max(0, hours.minutesFromHours(contractedHours) - fullMinutes)
      : 0;
    return {
      weekNumber: info.weekNumber,
      year: info.year,
      startDate: days[0].date,
      endDate: days[days.length - 1].date,
      mondayInMonth,
      days,
      realisedHours: hours.hoursFromMinutes(realisedMinutes),
      counterTaken: recup < 0 ? hours.hoursFromMinutes(-recupMinutes) : 0,
      counterAdded: recup > 0 ? hours.hoursFromMinutes(recupMinutes) : 0,
      paidHours: hours.hoursFromMinutes(realisedMinutes - recupMinutes),
      sundayHours: hours.hoursFromMinutes(sundayMinutes),
      holidayHours: hours.hoursFromMinutes(holidayMinutes),
      nightHours: hours.hoursFromMinutes(nightMinutes),
      ot25: overtime.ot25,
      ot50: overtime.ot50,
      absenceHours: hours.hoursFromMinutes(absenceMinutes),
      sickDays
    };
  }).filter(Boolean).sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)));
}

async function recupEntriesMap(weekNumber, year, employeeIds) {
  const ids = (employeeIds || []).filter(Boolean);
  if (!ids.length) return new Map();
  const entries = await RecupHour.find({
    employeeId: { $in: ids },
    weekStart: mondayLocalFromIsoWeek(weekNumber, year)
  }).lean();
  return new Map(entries.map((entry) => [String(entry.employeeId), entry]));
}

function applyRecupMapToRows(rows, map, settings, holidayDates, restMaps) {
  return (rows || []).map((row) => {
    const entry = map.get(String(row.employeeId));
    const plain = toPlain(row);
    return summarizeRow({
      ...plain,
      recupHours: entry ? Number(entry.hours) || 0 : Number(plain.recupHours) || 0,
      recupComment: entry ? (entry.comment || '') : (plain.recupComment || '')
    }, settings, holidayDates, adjacentForEmployee(restMaps, row.employeeId));
  });
}

async function overlayRecup(week, settings) {
  if (!week) return week;
  const ids = [
    ...(week.rows || []).map((row) => row.employeeId),
    ...(week.actualRows || []).map((row) => row.employeeId)
  ].filter(Boolean);
  const map = await recupEntriesMap(week.weekNumber, week.year, ids);
  const holidayDates = holidayDatesOf(week);
  const adjacentWeeks = await loadAdjacentWeeks(week.weekNumber, week.year);
  if ((week.rows || []).length) {
    const restMaps = adjacentMapsFromWeeks(adjacentWeeks.previousWeek, adjacentWeeks.nextWeek, false);
    week.rows = applyRecupMapToRows(week.rows, map, settings, holidayDates, restMaps);
    if (typeof week.markModified === 'function') week.markModified('rows');
  }
  if ((week.actualRows || []).length) {
    const restMaps = adjacentMapsFromWeeks(adjacentWeeks.previousWeek, adjacentWeeks.nextWeek, true);
    week.actualRows = applyRecupMapToRows(week.actualRows, map, settings, holidayDates, restMaps);
    if (typeof week.markModified === 'function') week.markModified('actualRows');
  }
  return week;
}

function getSiteKey() {
  const appBasePath = process.env.APP_BASE_PATH;
  if (appBasePath === '/lon') return 'lon';
  const corsOrigin = process.env.CORS_ORIGIN || '';
  return corsOrigin.includes('/lon') ? 'lon' : 'plan';
}

function requireAdmin(req, res) {
  if (req.user?.role !== 'admin') {
    res.status(403).json({ success: false, error: 'Action réservée à l\'administrateur' });
    return false;
  }
  return true;
}

function requirePlanningEditor(req, res) {
  if (req.user?.role !== 'admin' && req.user?.role !== 'responsable') {
    res.status(403).json({ success: false, error: 'Action réservée à l\'administrateur' });
    return false;
  }
  return true;
}

function todayIsoParis(dateInput = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(dateInput);
}

function isIsoDayFinished(isoDate, today = todayIsoParis()) {
  return !!isoDate && String(isoDate) < String(today);
}

function isIsoWeekFinished(dates = [], today = todayIsoParis()) {
  const last = dates[dates.length - 1]?.date;
  return !!last && String(last) < String(today);
}

function cloneRows(rows) {
  return JSON.parse(JSON.stringify(rows || []));
}

const SNAPSHOT_COALESCE_MS = 20 * 60 * 1000;
const MAX_FORECAST_SNAPSHOTS = 40;

function actorName(req) {
  return req?.user?.name || req?.user?.email || 'admin';
}

function leanForecastRows(rows) {
  return (rows || []).map((row) => {
    const plain = toPlain(row) || {};
    return {
      employeeId: plain.employeeId,
      employeeName: plain.employeeName,
      contractedHours: plain.contractedHours,
      employeeCategory: plain.employeeCategory || 'vente',
      days: (plain.days || []).map((raw) => {
        const day = hours.plainDay(raw) || {};
        return {
          day: day.day,
          date: day.date,
          kind: day.kind || 'empty',
          code: day.code || '',
          shifts: (day.shifts || []).map((shift) => ({
            startTime: shift.startTime || shift.start || '',
            endTime: shift.endTime || shift.end || ''
          })),
          volumeHours: Number(day.volumeHours) || 0,
          paidHours: Number(day.paidHours) || 0,
          nightHours: Number(day.nightHours) || 0,
          sickDays: Number(day.sickDays) || 0,
          sickHours: Number(day.sickHours) || 0,
          cpHours: Number(day.cpHours) || 0,
          absenceHours: Number(day.absenceHours) || 0,
          holidayHours: Number(day.holidayHours) || 0,
          deductedBreakMinutes: Number(day.deductedBreakMinutes) || 0,
          isHoliday: !!day.isHoliday,
          comment: hours.sanitizeDayComment(day.comment)
        };
      }),
      weeklyPaidHours: Number(plain.weeklyPaidHours) || 0,
      weeklyNightHours: Number(plain.weeklyNightHours) || 0,
      weeklyCpHours: Number(plain.weeklyCpHours) || 0,
      weeklyOt25: Number(plain.weeklyOt25) || 0,
      weeklyOt50: Number(plain.weeklyOt50) || 0,
      recupHours: Number(plain.recupHours) || 0,
      alertCount: Number(plain.alertCount) || 0
    };
  });
}

function snapshotFingerprint(rows) {
  return JSON.stringify((rows || []).map((row) => ({
    employeeId: String(row.employeeId || ''),
    days: (row.days || []).map((day) => ({
      day: day.day,
      kind: day.kind,
      code: day.code || '',
      shifts: day.shifts || [],
      volumeHours: day.volumeHours || 0,
      paidHours: day.paidHours || 0,
      comment: day.comment || ''
    }))
  })));
}

function forecastSnapshotSummaries(week) {
  return (week?.forecastSnapshots || [])
    .map((item) => ({
      id: String(item._id),
      savedAt: item.savedAt,
      savedBy: item.savedBy || '',
      reason: item.reason || 'edit'
    }))
    .sort((a, b) => new Date(b.savedAt) - new Date(a.savedAt));
}

function employeeIdKey(value) {
  if (!value) return '';
  if (typeof value === 'object' && value._id) return String(value._id);
  return String(value);
}

async function planningNoteMap(week) {
  const ids = [];
  for (const row of [...(week?.rows || []), ...(week?.actualRows || [])]) {
    const id = employeeIdKey(row.employeeId);
    if (id) ids.push(id);
  }
  const objectIds = [...new Set(ids)]
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));
  if (!objectIds.length) return new Map();
  const employees = await Employee.find({ _id: { $in: objectIds } }).select('staffPlanningNote').lean();
  return new Map(employees.map((item) => [
    String(item._id),
    sanitizePlanningNote(item.staffPlanningNote)
  ]));
}

async function recupBalanceMap(week) {
  const ids = [];
  for (const row of [...(week?.rows || []), ...(week?.actualRows || [])]) {
    const id = employeeIdKey(row.employeeId);
    if (id) ids.push(id);
  }
  const unique = [...new Set(ids)];
  const objectIds = unique
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));
  if (!objectIds.length) return new Map();
  const totals = await RecupHour.aggregate([
    { $match: { employeeId: { $in: objectIds } } },
    { $group: { _id: '$employeeId', totalHours: { $sum: '$hours' } } }
  ]);
  return new Map(totals.map((item) => [String(item._id), Number(item.totalHours) || 0]));
}

function publicPlanningImperative(item) {
  return {
    id: String(item._id),
    kind: item.kind,
    startTime: item.startTime || '',
    endTime: item.endTime || '',
    comment: item.comment || ''
  };
}

async function overlayPlanningImperatives(weekObj) {
  if (!weekObj) return weekObj;
  const rows = [...(weekObj.rows || []), ...(weekObj.actualRows || [])];
  const ids = [...new Set(rows.map((row) => employeeIdKey(row.employeeId)).filter(Boolean))];
  const dates = [...new Set(rows.flatMap((row) => (row.days || []).map((day) => day?.date).filter(Boolean)))];
  const objectIds = ids
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));
  if (!objectIds.length || !dates.length) return weekObj;
  const items = await PlanningImperative.find({
    employeeId: { $in: objectIds },
    date: { $in: dates },
    status: 'active'
  }).lean();
  const map = new Map();
  for (const item of items) {
    const key = `${employeeIdKey(item.employeeId)}|${item.date}`;
    const list = map.get(key) || [];
    list.push(publicPlanningImperative(item));
    map.set(key, list);
  }
  const stampDays = (row) => ({
    ...row,
    days: (row.days || []).map((day) => {
      const list = map.get(`${employeeIdKey(row.employeeId)}|${day.date}`) || [];
      if (!list.length) return day;
      return { ...day, planningImperatives: list };
    })
  });
  weekObj.rows = (weekObj.rows || []).map(stampDays);
  weekObj.actualRows = (weekObj.actualRows || []).map(stampDays);
  return weekObj;
}

async function overlayCfaDays(weekObj) {
  if (!weekObj) return weekObj;
  const dateMetas = [];
  const seen = new Set();
  for (const row of [...(weekObj.rows || []), ...(weekObj.actualRows || [])]) {
    for (const day of row.days || []) {
      if (!day?.date || seen.has(day.date)) continue;
      seen.add(day.date);
      dateMetas.push({ date: day.date, day: day.day });
    }
  }
  if (!dateMetas.length) return weekObj;
  const kindMap = await trainingKindByEmployee(dateMetas);
  const stamp = (rows) => (rows || []).map((row) => {
    const kinds = kindMap.get(employeeIdKey(row.employeeId));
    return {
      ...row,
      days: (row.days || []).map((day) => {
        const trainingKind = (kinds && day.date && kinds.get(day.date)) || '';
        const away = trainingKind === 'cfa' || trainingKind === 'examen';
        return {
          ...day,
          trainingKind,
          isCfa: trainingKind === 'insitu' ? false : (away || hours.isCfaCode(day.code))
        };
      })
    };
  });
  weekObj.rows = stamp(weekObj.rows);
  weekObj.actualRows = stamp(weekObj.actualRows);
  return weekObj;
}

async function publicWeek(week) {
  if (!week) return week;
  const obj = typeof week.toObject === 'function' ? week.toObject() : { ...week };
  obj.forecastSnapshots = forecastSnapshotSummaries(obj);
  const map = await recupBalanceMap(obj);
  let notes = new Map();
  try {
    notes = await planningNoteMap(obj);
  } catch (error) {
    console.error('planningNoteMap', error);
  }
  const stamp = (rows) => (rows || []).map((row) => ({
    ...row,
    recupBalance: map.get(employeeIdKey(row.employeeId)) || 0,
    planningNote: notes.get(employeeIdKey(row.employeeId)) || ''
  }));
  obj.rows = stamp(obj.rows);
  obj.actualRows = stamp(obj.actualRows);
  try {
    await overlayPlanningImperatives(obj);
  } catch (error) {
    console.error('overlayPlanningImperatives', error);
  }
  try {
    await overlayCfaDays(obj);
  } catch (error) {
    console.error('overlayCfaDays', error);
  }
  return obj;
}

function captureForecastOriginIfNeeded(week, actor) {
  if (!week || (week.forecastSnapshots || []).length) return false;
  if (!(week.rows || []).length) return false;
  const savedAt = week.validatedAt || week.lastSentAt || week.updatedAt || new Date();
  const reason = week.status === 'sent' ? 'sent' : (week.status === 'validated' ? 'validated' : 'edit');
  week.forecastSnapshots = [{
    savedAt,
    savedBy: week.validatedBy || week.lastSentBy || actor || '',
    reason,
    rows: leanForecastRows(week.rows)
  }];
  week.markModified('forecastSnapshots');
  return true;
}

function rememberForecastSnapshot(week, actor, reason = 'edit') {
  if (!week) return false;
  const rows = leanForecastRows(week.rows);
  if (!rows.length) return false;
  if (!Array.isArray(week.forecastSnapshots)) week.forecastSnapshots = [];
  const fingerprint = snapshotFingerprint(rows);
  const last = week.forecastSnapshots[week.forecastSnapshots.length - 1];
  if (last && snapshotFingerprint(last.rows) === fingerprint) return false;
  const now = new Date();
  if (
    last
    && (last.reason || 'edit') === 'edit'
    && reason === 'edit'
    && (now - new Date(last.savedAt || 0)) < SNAPSHOT_COALESCE_MS
  ) {
    last.rows = rows;
    last.savedAt = now;
    last.savedBy = actor || last.savedBy || '';
    week.markModified('forecastSnapshots');
    return true;
  }
  week.forecastSnapshots.push({
    savedAt: now,
    savedBy: actor || '',
    reason,
    rows
  });
  while (week.forecastSnapshots.length > MAX_FORECAST_SNAPSHOTS) {
    week.forecastSnapshots.shift();
  }
  week.markModified('forecastSnapshots');
  return true;
}

function hasActualLayer(week) {
  return week?.actualStatus && week.actualStatus !== 'none' && Array.isArray(week.actualRows) && week.actualRows.length > 0;
}

function payrollRows(week) {
  return hasActualLayer(week) ? week.actualRows : (week.rows || []);
}

function lockInfo(dates = []) {
  const today = todayIsoParis();
  const weekFinished = isIsoWeekFinished(dates, today);
  return {
    today,
    weekFinished,
    finishedDates: (dates || []).filter((item) => isIsoDayFinished(item.date, today)).map((item) => item.date)
  };
}

function ensureActualCopy(weekDoc) {
  if (hasActualLayer(weekDoc)) return false;
  weekDoc.actualRows = cloneRows(weekDoc.toObject ? weekDoc.toObject().rows : weekDoc.rows);
  weekDoc.actualStatus = 'draft';
  return true;
}

function applyCodeToDay(day, code, settings, contractedHours) {
  return hours.computeDay(
    { kind: 'code', code, comment: day?.comment || '' },
    { day: day.day, date: day.date },
    settings,
    contractedHours
  );
}

function weekStartsTodayOrLater(dates) {
  const monday = dates[0]?.date;
  return !!monday && String(monday) >= todayIsoParis();
}

function rowIsFullMal(row) {
  const days = ((toPlain(row) || {}).days || []).map((day) => hours.plainDay(day));
  return days.length >= 7 && days.every((day) => String(day.code || '').toUpperCase() === 'MAL');
}

function forceMalRow(row, dates, settings, holidayDates, adjacent) {
  const plain = toPlain(row) || {};
  const days = dates.map((meta) => applyCodeToDay(
    { day: meta.day, date: meta.date },
    'MAL',
    settings,
    plain.contractedHours
  ));
  return summarizeRow({ ...plain, days }, settings, holidayDates, adjacent);
}

function clearFullMalRow(row, employee, dates, settings, cfaMap, holidayDates, adjacent) {
  if (!rowIsFullMal(row)) return row;
  const plain = toPlain(row) || {};
  const source = employee || {
    _id: plain.employeeId,
    name: plain.employeeName,
    weeklyHours: plain.contractedHours,
    employeeCategory: plain.employeeCategory || 'vente'
  };
  const empty = buildEmptyRow(source, dates, settings, holidayDates);
  empty.recupHours = plain.recupHours;
  empty.recupComment = plain.recupComment || '';
  return applyCfaAndSunday(empty, dates, settings, cfaMap, { holidayDates, adjacent });
}

function applyLongSickOnRows(rows, { employees, dates, settings, cfaMap, holidayDates, restMaps, clearWhenOff }) {
  const byId = new Map((employees || []).map((employee) => [String(employee._id), employee]));
  return (rows || []).map((row) => {
    const employee = byId.get(String(row.employeeId));
    const adjacent = adjacentForEmployee(restMaps, row.employeeId);
    if (employee?.longSickLeave) {
      return forceMalRow(row, dates, settings, holidayDates, adjacent);
    }
    if (clearWhenOff) {
      return clearFullMalRow(row, employee, dates, settings, cfaMap, holidayDates, adjacent);
    }
    return row;
  });
}

function buildEmptyRow(employee, dates, settings, holidayDates) {
  let days = dates.map((meta) => hours.emptyDay(meta.day, meta.date));
  if (!settings.sundayOpen) {
    days = days.map((day) => (
      day.day === 'Dimanche' ? applyCodeToDay(day, 'REPOS', settings) : day
    ));
  }
  const isMinor = hours.isMinorEmployee(employee, dates[0]?.date);
  const summarized = hours.summarizeDays(days, employee.weeklyHours, settings, holidayDates, {}, { isMinor });
  return {
    employeeId: employee._id,
    employeeName: employee.name,
    contractedHours: employee.weeklyHours,
    employeeCategory: employee.employeeCategory || 'vente',
    isMinor,
    ...summarized
  };
}

function applyCfaAndSunday(row, dates, settings, cfaMap, { overwriteCodes = false, holidayDates = [], adjacent = {} } = {}) {
  const plain = toPlain(row) || {};
  const cfaDates = cfaMap.get(String(plain.employeeId || row.employeeId));
  const cfaCode = hours.resolveCfaCode(settings, dates, cfaDates);
  const days = (plain.days || []).map((raw) => {
    const day = hours.plainDay(raw);
    const isSundayClosed = !settings.sundayOpen && day.day === 'Dimanche';
    const isCfa = !!(cfaDates && day.date && cfaDates.has(day.date));
    if (isCfa && (day.kind === 'empty' || overwriteCodes || hours.isCfaCode(day.code))) {
      return applyCodeToDay(day, cfaCode, settings);
    }
    if (hours.isCfaCode(day.code) && !isCfa) {
      const cleared = hours.emptyDay(day.day, day.date);
      if (isSundayClosed) return applyCodeToDay(cleared, 'REPOS', settings);
      return cleared;
    }
    if (isSundayClosed && (day.kind === 'empty' || day.code === 'REPOS')) {
      return applyCodeToDay(day, 'REPOS', settings);
    }
    return day;
  });
  return summarizeRow({
    employeeId: plain.employeeId,
    employeeName: plain.employeeName,
    contractedHours: plain.contractedHours,
    employeeCategory: plain.employeeCategory || 'vente',
    isMinor: !!plain.isMinor,
    recupHours: plain.recupHours,
    recupComment: plain.recupComment,
    days
  }, settings, holidayDates, adjacent);
}

async function syncWeekRows(weekDoc, settings) {
  const dates = hours.weekDates(weekDoc.weekNumber, weekDoc.year);
  const holidayDates = new Set(holidayDatesOf(weekDoc));
  (weekDoc.rows || []).forEach((row) => {
    const plain = toPlain(row);
    (plain.days || []).forEach((raw) => {
      const day = hours.plainDay(raw);
      if (String(day.code || '').toUpperCase() === 'FERIE') {
        if (day.date) holidayDates.add(day.date);
      }
    });
  });
  applyOfficialHolidays(weekDoc, dates, holidayDates);
  const holidayList = Array.from(holidayDates);
  const employees = await Employee.find(planningEmployeeFilter()).sort({ name: 1 }).lean();
  const cfaMap = await trainingDatesByEmployee(dates);
  const adjacentWeeks = await loadAdjacentWeeks(weekDoc.weekNumber, weekDoc.year);
  const restMaps = adjacentMapsFromWeeks(adjacentWeeks.previousWeek, adjacentWeeks.nextWeek, false);
  const byId = new Map((weekDoc.rows || []).map((row) => [String(row.employeeId), row]));

  const upcoming = weekStartsTodayOrLater(dates);
  const longSickArgs = {
    employees,
    dates,
    settings,
    cfaMap,
    holidayDates: holidayList,
    restMaps
  };
  let rows = employees.map((employee) => {
    const existing = byId.get(String(employee._id));
    if (existing) {
      const plain = toPlain(existing);
      const dated = {
        employeeId: employee._id,
        employeeName: employee.name,
        contractedHours: employee.weeklyHours,
        employeeCategory: employee.employeeCategory || plain.employeeCategory || 'vente',
        isMinor: hours.isMinorEmployee(employee, dates[0]?.date),
        recupHours: Number(plain.recupHours) || 0,
        recupComment: plain.recupComment || '',
        days: dates.map((meta) => {
          const found = (plain.days || []).find((day) => hours.plainDay(day).day === meta.day);
          if (!found) return hours.emptyDay(meta.day, meta.date);
          const day = { ...hours.plainDay(found), date: meta.date };
          if (String(day.code || '').toUpperCase() === 'FERIE') {
            return hours.emptyDay(meta.day, meta.date);
          }
          return day;
        })
      };
      return applyCfaAndSunday(dated, dates, settings, cfaMap, {
        overwriteCodes: false,
        holidayDates: holidayList,
        adjacent: adjacentForEmployee(restMaps, employee._id)
      });
    }
    return applyCfaAndSunday(buildEmptyRow(employee, dates, settings, holidayList), dates, settings, cfaMap, {
      holidayDates: holidayList,
      adjacent: adjacentForEmployee(restMaps, employee._id)
    });
  });
  if (upcoming) {
    rows = applyLongSickOnRows(rows, { ...longSickArgs, clearWhenOff: true });
  }

  weekDoc.rows = rows;
  if (hasActualLayer(weekDoc)) {
    const allowed = new Set(rows.map((row) => String(row.employeeId)));
    const minorById = new Map(rows.map((row) => [String(row.employeeId), !!row.isMinor]));
    weekDoc.actualRows = (weekDoc.actualRows || [])
      .filter((row) => allowed.has(String(row.employeeId)))
      .map((row) => summarizeRow(
        { ...toPlain(row), isMinor: !!minorById.get(String(row.employeeId)) },
        settings,
        holidayList,
        adjacentForEmployee(restMaps, row.employeeId)
      ));
    if (upcoming && weekDoc.actualStatus !== 'validated') {
      weekDoc.actualRows = applyLongSickOnRows(weekDoc.actualRows, { ...longSickArgs, clearWhenOff: true });
    }
  }
  weekDoc.sundayOpen = settings.sundayOpen;
  weekDoc.holidayDates = holidayList;
  await overlayValidatedCpOnWeek(weekDoc, settings, cfaMap, employees, holidayList, restMaps);
  await overlayValidatedMalOnWeek(weekDoc, settings, cfaMap, employees, holidayList, restMaps);
  if (upcoming) {
    weekDoc.rows = applyLongSickOnRows(weekDoc.rows, { ...longSickArgs, clearWhenOff: false });
    if (hasActualLayer(weekDoc) && weekDoc.actualStatus !== 'validated') {
      weekDoc.actualRows = applyLongSickOnRows(weekDoc.actualRows, { ...longSickArgs, clearWhenOff: false });
    }
  }
  return weekDoc;
}

function collectAlerts(weekDoc) {
  const items = [];
  (weekDoc.rows || []).forEach((row) => {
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

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDayLabel(day) {
  if (day.kind === 'code') return day.code || '';
  if (day.kind === 'hours') return hours.formatHours(day.volumeHours);
  if (day.kind === 'shifts') {
    return (day.shifts || [])
      .map((shift) => `${shift.startTime.replace(':', 'h')}–${shift.endTime.replace(':', 'h')}`)
      .join(' / ');
  }
  return '';
}

function dashboardUrl(weekNumber, year) {
  const base = `https://www.filmara.fr/${getSiteKey() === 'lon' ? 'lon' : 'plan'}/employee-dashboard.html`;
  if (weekNumber && year) return `${base}?week=${weekNumber}&year=${year}`;
  return base;
}

function signatureSnapshot(row) {
  const plain = toPlain(row) || {};
  return {
    employeeName: plain.employeeName,
    contractedHours: plain.contractedHours,
    recupHours: Number(plain.recupHours) || 0,
    recupComment: plain.recupComment || '',
    weeklyAccountantHours: Number(plain.weeklyAccountantHours) || 0,
    weeklyPaidHours: Number(plain.weeklyPaidHours) || 0,
    days: (plain.days || []).map((day) => ({
      day: day.day,
      date: day.date,
      kind: day.kind,
      code: day.code || '',
      paidHours: day.paidHours || 0,
      comment: day.comment || '',
      label: formatDayLabel(day)
    }))
  };
}

function isValidSignatureDataUrl(value) {
  if (typeof value !== 'string') return false;
  if (!value.startsWith('data:image/png') && !value.startsWith('data:image/jpeg')) return false;
  return value.length >= 1200 && value.length <= 450000;
}

function signatureForEmployee(item, { includeImage = true } = {}) {
  if (!item) return null;
  const payload = {
    employeeId: item.employeeId,
    employeeName: item.employeeName,
    signedAt: item.signedAt,
    snapshot: item.snapshot || {}
  };
  if (includeImage) payload.signatureDataUrl = item.signatureDataUrl || '';
  return payload;
}

function withOwnRow(visibleRows, allRows, employeeId) {
  if (!employeeId) return visibleRows;
  const mineId = String(employeeId);
  if ((visibleRows || []).some((row) => String(row.employeeId) === mineId)) return visibleRows;
  const mine = (allRows || []).find((row) => String(row.employeeId) === mineId);
  return mine ? [...visibleRows, mine] : visibleRows;
}

function buildPlanningEmail({
  employeeName,
  weekNumber,
  year,
  dates,
  week,
  isUpdate,
  urgent = false,
  layer = 'forecast',
  notifyChange = false,
  personalRow = null
}) {
  const isActual = layer === 'actual';
  const title = isActual
    ? `Planning réel à signer — semaine ${weekNumber}`
    : (notifyChange || urgent
      ? `Planning modifié — semaine ${weekNumber}`
      : `Planning semaine ${weekNumber}`);
  const range = dates.length ? `${dates[0].date} → ${dates[dates.length - 1].date}` : '';
  const sourceRows = personalRow ? [personalRow] : (week.rows || []);
  const teamRows = sourceRows.map((row) => {
    const cells = hours.DAYS.map((dayName) => {
      const day = (row.days || []).find((item) => item.day === dayName);
      const label = day ? formatDayLabel(day) : '';
      const shownHours = day && (day.paidHours || day.cpHours)
        ? hours.formatHours(day.paidHours || day.cpHours)
        : '';
      const paidHours = shownHours ? `<br/><small>${shownHours}</small>` : '';
      const workedHoliday = day?.isHoliday
        && day.day !== 'Dimanche'
        && (day.kind === 'shifts' || day.kind === 'hours')
        && Number(day.paidHours) > 0;
      const holiday = workedHoliday
        ? `<br/><small>Férié majoré +${hours.formatHours(day.paidHours)}</small>`
        : (day?.isHoliday ? '<br/><small>Férié</small>' : '');
      const note = String(day?.comment || '').trim()
        ? `<br/><small>${escapeHtml(day.comment)}</small>`
        : '';
      return `<td style="border:1px solid #ddd;padding:6px;text-align:center;font-size:13px;">${label || '—'}${paidHours}${holiday}${note}</td>`;
    }).join('');
    const recup = Number(row.recupHours) || 0;
    const cpHours = Number(row.weeklyCpHours) || 0;
    const paidHours = Number(row.weeklyPaidHours) || 0;
    const accountant = Number(row.weeklyAccountantHours);
    const baseHours = Number.isFinite(accountant) ? accountant : paidHours;
    const weekTotal = hours.hoursFromMinutes(
      hours.minutesFromHours(baseHours) + hours.minutesFromHours(cpHours)
    );
    const recupLine = !recup
      ? ''
      : (recup > 0
        ? `<br/><small>+${hours.formatHours(recup)} au compteur</small>`
        : `<br/><small>${hours.formatHours(recup)} du compteur</small>`);
    const weekLabel = `${hours.formatHours(weekTotal)} / ${hours.formatHours(row.contractedHours)}${
      recup ? `<br/><small>Poste ${hours.formatHours(paidHours)}</small>` : ''
    }${cpHours ? `<br/><small>CP ${hours.formatHours(cpHours)}</small>` : ''}${recupLine}`;
    return `<tr>
      <td style="border:1px solid #ddd;padding:6px;font-weight:600;">${row.employeeName}</td>
      ${cells}
      <td style="border:1px solid #ddd;padding:6px;text-align:center;">${weekLabel}</td>
    </tr>`;
  }).join('');
  const link = dashboardUrl(weekNumber, year);
  const intro = isActual
    ? 'Votre planning réel de la semaine est disponible. Merci de le vérifier, puis de le signer sur votre téléphone.'
    : (notifyChange
      ? 'Le planning en cours a été modifié. Merci d’en prendre connaissance sur votre dashboard.'
      : (isUpdate || urgent
        ? 'Le planning de l’équipe a été modifié. Merci de le consulter dès que possible.'
        : 'Le planning de l’équipe est validé. Voici le planning pour la semaine.'));

  const html = `
    <div style="font-family:Arial,sans-serif;color:#222;">
      <h2>${title}</h2>
      <p>Bonjour ${employeeName},</p>
      <p>${intro} Semaine ${weekNumber} (${range}).</p>
      <p><a href="${link}">Ouvrir mon dashboard Filmara</a></p>
      <table style="border-collapse:collapse;width:100%;margin-top:12px;">
        <thead>
          <tr>
            <th style="border:1px solid #ddd;padding:6px;background:#f4f4f4;">Salarié</th>
            ${hours.DAYS.map((dayName, index) => {
              const date = dates[index]?.date;
              const holiday = (week.holidayDates || []).includes(date);
              return `<th style="border:1px solid #ddd;padding:6px;background:${holiday ? '#f3e8ff' : '#f4f4f4'};">${dayName.slice(0, 3)}${holiday ? '<br/><small>Férié</small>' : ''}</th>`;
            }).join('')}
            <th style="border:1px solid #ddd;padding:6px;background:#f4f4f4;">Semaine</th>
          </tr>
        </thead>
        <tbody>${teamRows}</tbody>
      </table>
      <p style="margin-top:16px;font-size:12px;color:#666;">Filmara — planning du personnel</p>
    </div>
  `;
  const subject = `${title} ${year}`;
  const text = `${subject} — ${range} — ${link}`;
  return { subject, html, text };
}

const getSettings = async (req, res) => {
  try {
    const doc = await StaffPlanningSettings.getSingleton();
    res.json({ success: true, settings: settingsPlain(doc) });
  } catch (error) {
    console.error('staff-planning settings GET', error);
    res.status(500).json({ success: false, error: 'Impossible de charger les paramètres planning' });
  }
};

const updateSettings = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const doc = await StaffPlanningSettings.getSingleton();
    const body = req.body || {};
    const fields = [
      'sundayOpen', 'breakThresholdHours', 'breakMinutes', 'maxDayHours', 'minRestHours',
      'maxSplitGapHours', 'nightStart', 'nightEnd', 'ot25FromHour', 'ot25ToHour',
      'ot50FromHour', 'defaultCfaCode', 'employeeOrder'
    ];
    fields.forEach((field) => {
      if (body[field] !== undefined) {
        if (field === 'employeeOrder' && Array.isArray(body.employeeOrder)) {
          doc.employeeOrder = body.employeeOrder.map(String);
        } else if (field !== 'employeeOrder') {
          doc[field] = body[field];
        }
      }
    });
    if (body.testMode !== undefined) doc.testMode = !!body.testMode;
    if (Array.isArray(body.testEmployeeIds)) {
      doc.testEmployeeIds = body.testEmployeeIds
        .map(String)
        .filter((id) => /^[a-f0-9]{24}$/i.test(id));
    }
    if (Array.isArray(body.words)) {
      doc.words = body.words
        .filter((word) => (
          word && word.code
          && String(word.code).toUpperCase() !== 'FERIE'
          && word.category !== 'ferie'
        ))
        .map((word) => ({
          code: String(word.code).trim().toUpperCase(),
          hours: Number(word.hours) || 0,
          category: word.category || 'autre',
          countsInTotal: !!word.countsInTotal,
          countsAsSick: !!word.countsAsSick || word.category === 'maladie'
        }));
    }
    await doc.save();
    res.json({ success: true, settings: settingsPlain(doc) });
  } catch (error) {
    console.error('staff-planning settings PUT', error);
    res.status(500).json({ success: false, error: 'Impossible d\'enregistrer les paramètres planning' });
  }
};

const getPublishedWeek = async (req, res) => {
  try {
    const now = hours.getISOWeekInfo(new Date());
    const requestedWeek = parseInt(req.query.week, 10);
    const requestedYear = parseInt(req.query.year, 10);
    const hasRequest = Number.isFinite(requestedWeek) && Number.isFinite(requestedYear) && requestedWeek && requestedYear;
    const target = hasRequest
      ? { weekNumber: requestedWeek, year: requestedYear }
      : now;

    let week = await StaffWeekPlanning.findOne(publishedWeekFilter(target.weekNumber, target.year)).lean();

    if (!week && !hasRequest) {
      week = await StaffWeekPlanning.findOne(publishedWeekFilter()).sort({ year: -1, weekNumber: -1, updatedAt: -1 }).lean();
    }

    if (!week) {
      return res.json({
        success: true,
        published: false,
        week: null,
        dates: hours.weekDates(target.weekNumber, target.year),
        weekNumber: target.weekNumber,
        year: target.year
      });
    }

    const dates = hours.weekDates(week.weekNumber, week.year);
    const settings = settingsPlain(await StaffPlanningSettings.getSingleton());
    await overlayRecup(week, settings);
    const hidden = await Employee.find({ showInStaffPlanning: false }).select('_id').lean();
    const hiddenIds = new Set(hidden.map((item) => String(item._id)));
    const employeeId = req.user?.employeeId || req.user?.id;
    const visibleRows = withOwnRow(
      (week.rows || []).filter((row) => !hiddenIds.has(String(row.employeeId))),
      week.rows,
      employeeId
    );
    const visibleActual = withOwnRow(
      (week.actualRows || []).filter((row) => !hiddenIds.has(String(row.employeeId))),
      week.actualRows,
      employeeId
    );
    const notifyAllowed = canNotifyEmployee(settings, employeeId);
    const myAcknowledgementRaw = (week.acknowledgements || []).find((item) => String(item.employeeId) === String(employeeId)) || null;
    const myAcknowledgement = acknowledgementVisibleToEmployee(myAcknowledgementRaw, notifyAllowed);
    const myActualSignature = signatureForEmployee(
      (week.actualSignatures || []).find((item) => String(item.employeeId) === String(employeeId)),
      { includeImage: false }
    );
    const actualValidated = notifyAllowed && week.actualStatus === 'validated';
    res.json({
      success: true,
      published: true,
      planningNotifyAllowed: notifyAllowed,
      week: {
        ...week,
        rows: visibleRows,
        actualRows: actualValidated ? visibleActual : [],
        actualStatus: actualValidated ? week.actualStatus : (week.actualStatus === 'validated' ? 'draft' : week.actualStatus),
        actualSignatures: actualValidated
          ? (week.actualSignatures || [])
            .filter((item) => String(item.employeeId) === String(employeeId))
            .map((item) => ({
              employeeId: item.employeeId,
              employeeName: item.employeeName,
              signedAt: item.signedAt
            }))
          : [],
        acknowledgements: (week.acknowledgements || []).map((item) => (
          String(item.employeeId) === String(employeeId) ? myAcknowledgement : item
        )),
        forecastSnapshots: undefined
      },
      dates,
      weekNumber: week.weekNumber,
      year: week.year,
      settings,
      acknowledgements: (week.acknowledgements || []).map((item) => (
        String(item.employeeId) === String(employeeId) ? myAcknowledgement : item
      )),
      myAcknowledgement,
      myActualSignature: actualValidated ? myActualSignature : null,
      actualValidated,
      holidayLabels: frenchHolidays.holidayLabelsForIsoDates(dates.map((item) => item.date))
    });
  } catch (error) {
    console.error('staff-planning published GET', error);
    res.status(500).json({ success: false, error: 'Impossible de charger le planning validé' });
  }
};

const getWeek = async (req, res) => {
  try {
    const weekNumber = parseInt(req.params.week, 10);
    const year = parseInt(req.params.year, 10);
    if (!weekNumber || !year) {
      return res.status(400).json({ success: false, error: 'Semaine et année requises' });
    }
    const settingsDoc = await StaffPlanningSettings.getSingleton();
    const settings = settingsPlain(settingsDoc);
    let week = await StaffWeekPlanning.findOne({ weekNumber, year });
    if (!week) {
      week = new StaffWeekPlanning({
        weekNumber,
        year,
        status: 'draft',
        sundayOpen: settings.sundayOpen,
        holidayDates: [],
        ignoredHolidayDates: [],
        rows: []
      });
    }
    await syncWeekRows(week, settings);
    week.markModified('rows');
    week.markModified('holidayDates');
    const dates = hours.weekDates(weekNumber, year);
    if ((week.status === 'validated' || week.status === 'sent') && isIsoWeekFinished(dates) && !hasActualLayer(week)) {
      ensureActualCopy(week);
    }
    if (hasActualLayer(week)) week.markModified('actualRows');
    await overlayRecup(week, settings);
    if (isPublishedForecast(week)) {
      captureForecastOriginIfNeeded(week, week.validatedBy || week.lastSentBy);
    }
    await week.save();
    const prev = hours.addIsoWeeks(weekNumber, year, -1);
    const previousWeek = await StaffWeekPlanning.findOne({
      weekNumber: prev.weekNumber,
      year: prev.year
    }).lean();
    res.json({
      success: true,
      settings,
      dates,
      week: await publicWeek(week),
      lock: lockInfo(dates),
      previousWeek: {
        weekNumber: prev.weekNumber,
        year: prev.year,
        rows: (previousWeek?.rows || []).map((row) => ({
          employeeId: row.employeeId,
          days: row.days || []
        }))
      },
      holidayLabels: frenchHolidays.holidayLabelsForIsoDates(dates.map((item) => item.date)),
      alerts: collectAlerts(week)
    });
  } catch (error) {
    console.error('staff-planning week GET', error);
    res.status(500).json({ success: false, error: 'Impossible de charger le planning de la semaine' });
  }
};

const updateCell = async (req, res) => {
  try {
    if (!requirePlanningEditor(req, res)) return;
    const weekNumber = parseInt(req.params.week, 10);
    const year = parseInt(req.params.year, 10);
    const { employeeId, day, cell, applyToWeek, layer } = req.body || {};
    if (!employeeId || !day) {
      return res.status(400).json({ success: false, error: 'Salarié et jour requis' });
    }
    const settings = settingsPlain(await StaffPlanningSettings.getSingleton());
    const week = await StaffWeekPlanning.findOne({ weekNumber, year });
    if (!week) {
      return res.status(404).json({ success: false, error: 'Planning introuvable' });
    }
    const dates = hours.weekDates(weekNumber, year);
    const lock = lockInfo(dates);
    const useActual = layer === 'actual';
    if (useActual) {
      if (!hasActualLayer(week)) {
        return res.status(400).json({ success: false, error: 'Le planning réel n\'existe pas encore pour cette semaine' });
      }
      if (week.actualStatus === 'validated') {
        return res.status(403).json({ success: false, error: 'Le planning réel est validé et n\'est plus modifiable' });
      }
    } else {
      if (lock.weekFinished) {
        return res.status(403).json({ success: false, error: 'La semaine est terminée : le planning prévu n\'est plus modifiable. Utilisez le planning réel.' });
      }
    }
    const rowsKey = useActual ? 'actualRows' : 'rows';
    const rowIndex = week[rowsKey].findIndex((item) => String(item.employeeId) === String(employeeId));
    if (rowIndex < 0) {
      return res.status(404).json({ success: false, error: 'Salarié absent de cette semaine' });
    }
    const holidayDates = holidayDatesOf(week);
    const dayMeta = dates.find((item) => item.day === day);
    if (!dayMeta) {
      return res.status(400).json({ success: false, error: 'Jour invalide' });
    }
    if (!useActual && isIsoDayFinished(dayMeta.date, lock.today) && !applyToWeek) {
      return res.status(403).json({ success: false, error: 'Ce jour est terminé et n\'est plus modifiable. Utilisez le planning réel.' });
    }
    const cfaMap = await trainingDatesByEmployee(dates);
    const adjacentWeeks = await loadAdjacentWeeks(weekNumber, year);
    const restMaps = adjacentMapsFromWeeks(adjacentWeeks.previousWeek, adjacentWeeks.nextWeek, useActual);
    const cfaDates = cfaMap.get(String(employeeId));
    const plain = toPlain(week[rowsKey][rowIndex]);
    const currentDays = dates.map((meta) => {
      const found = (plain.days || []).find((item) => hours.plainDay(item).day === meta.day);
      return found ? { ...hours.plainDay(found), date: meta.date } : hours.emptyDay(meta.day, meta.date);
    });
    const applyingCp = cell?.kind === 'code' && hours.normalizedCode(cell.code) === 'CP';
    const days = currentDays.map((item) => {
      const matchesDay = item.day === day;
      if (!applyToWeek && !matchesDay) return item;
      if (applyToWeek && !matchesDay && isProtectedCfa(item, cfaDates)) return item;
      if (applyToWeek && !matchesDay && settings.sundayOpen === false && item.day === 'Dimanche') {
        return item;
      }
      if (applyToWeek && applyingCp && !matchesDay && hours.isRestCode(item.code)) {
        return item;
      }
      if (!useActual && applyToWeek && !matchesDay && isIsoDayFinished(item.date, lock.today)) {
        return item;
      }
      if (!useActual && isIsoDayFinished(item.date, lock.today)) {
        return item;
      }
      const source = cell || { kind: 'empty' };
      const payload = matchesDay
        ? source
        : { ...source, comment: item.comment || '' };
      return hours.computeDay(payload, { day: item.day, date: item.date }, settings, plain.contractedHours);
    });
    const nextRow = summarizeRow({
      ...plain,
      days
    }, settings, holidayDates, adjacentForEmployee(restMaps, employeeId));
    const sourceRows = week.toObject()[rowsKey] || [];
    if (!useActual) captureForecastOriginIfNeeded(week, actorName(req));
    week[rowsKey] = sourceRows.map((item, index) => (
      index === rowIndex ? nextRow : item
    ));
    if (!useActual) {
      invalidateAcknowledgements(week, [employeeId]);
      if (!isPublishedForecast(week) && week.status !== 'draft') week.status = 'draft';
      rememberForecastSnapshot(week, actorName(req), 'edit');
    }
    week.markModified(rowsKey);
    await week.save();
    res.json({
      success: true,
      week: await publicWeek(week),
      lock,
      alerts: collectAlerts(useActual ? { rows: week.actualRows } : week)
    });
  } catch (error) {
    console.error('staff-planning cell PUT', error);
    res.status(500).json({ success: false, error: 'Impossible d\'enregistrer la cellule' });
  }
};

const validateWeek = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const weekNumber = parseInt(req.params.week, 10);
    const year = parseInt(req.params.year, 10);
    const dates = hours.weekDates(weekNumber, year);
    if (isIsoWeekFinished(dates)) {
      return res.status(403).json({ success: false, error: 'La semaine est terminée : le planning prévu n\'est plus modifiable' });
    }
    const week = await StaffWeekPlanning.findOne({ weekNumber, year });
    if (!week) return res.status(404).json({ success: false, error: 'Planning introuvable' });
    const alerts = collectAlerts(week);
    week.status = 'validated';
    week.validatedAt = new Date();
    week.validatedBy = req.user?.name || req.user?.email || 'admin';
    week.markModified('rows');
    rememberForecastSnapshot(week, actorName(req), 'validated');
    await week.save();
    res.json({ success: true, week: await publicWeek(week), alerts, lock: lockInfo(dates) });
  } catch (error) {
    console.error('staff-planning validate', error);
    res.status(500).json({ success: false, error: 'Impossible de valider le planning' });
  }
};

const sendWeek = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const weekNumber = parseInt(req.params.week, 10);
    const year = parseInt(req.params.year, 10);
    const week = await StaffWeekPlanning.findOne({ weekNumber, year });
    if (!week) return res.status(404).json({ success: false, error: 'Planning introuvable' });
    const urgent = !!req.body?.urgent;
    const layer = req.body?.layer === 'actual' ? 'actual' : 'forecast';
    const targetIds = Array.isArray(req.body?.employeeIds)
      ? req.body.employeeIds.map(String).filter(Boolean)
      : [];
    const targeted = targetIds.length > 0;
    if (layer === 'actual' && week.actualStatus !== 'validated') {
      return res.status(400).json({ success: false, error: 'Validez d\'abord le planning réel avant d\'écrire aux salariés' });
    }
    const settings = settingsPlain(await StaffPlanningSettings.getSingleton());
    await overlayRecup(week, settings);
    const alerts = collectAlerts(layer === 'actual' ? { rows: week.actualRows } : week);
    const dates = hours.weekDates(weekNumber, year);
    const sourceRows = (layer === 'actual' ? (week.actualRows || []) : (week.rows || []))
      .filter((row) => !targeted || targetIds.includes(String(row.employeeId)));
    if (targeted && !sourceRows.length) {
      return res.status(404).json({ success: false, error: 'Salarié absent de cette semaine' });
    }
    const employees = await Employee.find({
      _id: { $in: sourceRows.map((row) => row.employeeId) }
    }).select('name email').lean();
    const byId = new Map(employees.map((employee) => [String(employee._id), employee]));
    const isUpdate = layer === 'forecast' && ((week.sendCount || 0) > 0 || targeted);
    const notifyChange = targeted && layer === 'forecast';
    const results = [];
    const skipped = [];

    for (const row of sourceRows) {
      if (!canNotifyEmployee(settings, row.employeeId)) {
        skipped.push({ employeeName: row.employeeName, reason: 'test', label: 'Mode test' });
        results.push({
          employeeId: String(row.employeeId),
          employeeName: row.employeeName,
          ok: false,
          skipped: true,
          error: 'Mode test : salarié non inclus'
        });
        continue;
      }
      if (!targeted && layer === 'forecast') {
        const skip = skipBulkSendReason(row, week);
        if (skip) {
          skipped.push({ employeeName: row.employeeName, reason: skip.reason, label: skip.label });
          results.push({ employeeName: row.employeeName, ok: false, skipped: true, error: skip.label });
          continue;
        }
      }
      if (!targeted && layer === 'actual') {
        const signed = (week.actualSignatures || []).some((item) => String(item.employeeId) === String(row.employeeId));
        if (signed) {
          skipped.push({ employeeName: row.employeeName, reason: 'signed', label: 'Déjà signé' });
          results.push({
            employeeId: String(row.employeeId),
            employeeName: row.employeeName,
            ok: false,
            skipped: true,
            error: 'Déjà signé'
          });
          continue;
        }
      }
      const employee = byId.get(String(row.employeeId));
      const toEmail = String(employee?.email || '').trim();
      if (!toEmail) {
        results.push({ employeeName: row.employeeName, ok: false, error: 'Pas d\'email sur la fiche salarié' });
        continue;
      }
      const mail = buildPlanningEmail({
        employeeName: employee.name || row.employeeName,
        weekNumber,
        year,
        dates,
        week,
        isUpdate,
        urgent: urgent || layer === 'actual' || notifyChange,
        layer,
        notifyChange,
        personalRow: (layer === 'actual' || notifyChange) ? row : null
      });
      console.log('📧 Planning send', {
        to: toEmail,
        name: row.employeeName,
        weekNumber,
        year,
        notifyChange,
        targeted
      });
      const sent = await emailService.sendEmail(toEmail, mail.subject, mail.html, mail.text);
      const localOnly = String(sent?.messageId || '').startsWith('local_');
      results.push({
        employeeId: String(row.employeeId),
        employeeName: employee.name || row.employeeName,
        email: toEmail,
        ok: !!sent?.success && !localOnly,
        error: localOnly
          ? 'Service e-mail indisponible (non envoyé)'
          : (sent?.success ? null : (sent?.error || 'Envoi impossible'))
      });
    }

    const okCount = results.filter((item) => item.ok).length;
    if (layer === 'forecast' && !targeted) {
      week.status = 'sent';
      week.lastSentAt = new Date();
      week.lastSentBy = req.user?.name || req.user?.email || 'admin';
      week.sendCount = (week.sendCount || 0) + 1;
      week.lastSendSummary = `${okCount}/${results.length} envoyés`;
      week.validatedAt = week.validatedAt || new Date();
      week.markModified('rows');
      rememberForecastSnapshot(week, actorName(req), 'sent');
    }
    if (layer === 'forecast') stampChangeNotifications(week, results);
    await week.save();

    res.json({
      success: true,
      week: await publicWeek(week),
      alerts,
      results,
      skipped,
      sent: okCount,
      total: results.length,
      urgent: urgent || notifyChange,
      layer,
      testMode: !!settings.testMode
    });
  } catch (error) {
    console.error('staff-planning send', error);
    res.status(500).json({ success: false, error: 'Impossible d\'envoyer le planning' });
  }
};

const duplicateWeek = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const weekNumber = parseInt(req.params.week, 10);
    const year = parseInt(req.params.year, 10);
    const source = await StaffWeekPlanning.findOne({ weekNumber, year });
    if (!source) return res.status(404).json({ success: false, error: 'Planning source introuvable' });

    const target = req.body?.targetWeek && req.body?.targetYear
      ? { weekNumber: parseInt(req.body.targetWeek, 10), year: parseInt(req.body.targetYear, 10) }
      : hours.addIsoWeeks(weekNumber, year, 1);

    const settings = settingsPlain(await StaffPlanningSettings.getSingleton());
    const dest = await ensureWeekDoc(target.weekNumber, target.year, settings);
    dest.validatedAt = undefined;
    dest.lastSentAt = undefined;
    dest.sendCount = 0;
    dest.lastSendSummary = '';
    const copied = await copyRowsPreserveCfa({
      source,
      dest,
      employeeIds: (source.rows || []).map((row) => String(row.employeeId)),
      settings,
      actor: actorName(req)
    });

    res.json({
      success: true,
      week: await publicWeek(copied.week),
      dates: hours.weekDates(target.weekNumber, target.year),
      settings,
      alerts: collectAlerts(copied.week),
      copiedDays: copied.copiedDays,
      skippedCfa: copied.skippedCfa
    });
  } catch (error) {
    console.error('staff-planning duplicate', error);
    res.status(500).json({ success: false, error: 'Impossible de dupliquer la semaine' });
  }
};

const copyWeekRows = async (req, res) => {
  try {
    if (!requirePlanningEditor(req, res)) return;
    const weekNumber = parseInt(req.params.week, 10);
    const year = parseInt(req.params.year, 10);
    if (!weekNumber || !year) {
      return res.status(400).json({ success: false, error: 'Semaine et année requises' });
    }
    const direction = req.body?.direction === 'to-next' ? 'to-next' : 'from-prev';
    const employeeIds = Array.isArray(req.body?.employeeIds)
      ? req.body.employeeIds.map(String).filter(Boolean)
      : [];
    if (!employeeIds.length) {
      return res.status(400).json({ success: false, error: 'Sélectionnez au moins un salarié' });
    }

    const settings = settingsPlain(await StaffPlanningSettings.getSingleton());
    const other = hours.addIsoWeeks(weekNumber, year, direction === 'to-next' ? 1 : -1);
    const sourceKey = direction === 'to-next'
      ? { weekNumber, year }
      : { weekNumber: other.weekNumber, year: other.year };
    const destKey = direction === 'to-next'
      ? { weekNumber: other.weekNumber, year: other.year }
      : { weekNumber, year };

    const source = await StaffWeekPlanning.findOne(sourceKey);
    if (!source) {
      return res.status(404).json({
        success: false,
        error: direction === 'to-next'
          ? 'Planning de la semaine en cours introuvable'
          : `Pas de planning pour la semaine ${other.weekNumber}`
      });
    }

    const dest = await ensureWeekDoc(destKey.weekNumber, destKey.year, settings);
    const copied = await copyRowsPreserveCfa({ source, dest, employeeIds, settings, actor: actorName(req) });
    const current = direction === 'to-next'
      ? await StaffWeekPlanning.findOne({ weekNumber, year })
      : copied.week;

    res.json({
      success: true,
      week: await publicWeek(current),
      dates: hours.weekDates(weekNumber, year),
      settings,
      alerts: collectAlerts(current),
      copiedDays: copied.copiedDays,
      skippedCfa: copied.skippedCfa,
      targetWeek: destKey.weekNumber,
      targetYear: destKey.year,
      direction
    });
  } catch (error) {
    console.error('staff-planning copy', error);
    res.status(500).json({ success: false, error: 'Impossible de copier le planning' });
  }
};

const swapWeekRows = async (req, res) => {
  try {
    if (!requirePlanningEditor(req, res)) return;
    const weekNumber = parseInt(req.params.week, 10);
    const year = parseInt(req.params.year, 10);
    const employeeIdA = req.body?.employeeIdA || req.body?.employeeId;
    const employeeIdB = req.body?.employeeIdB || req.body?.withEmployeeId;
    const useActual = req.body?.layer === 'actual';
    if (!employeeIdA || !employeeIdB || String(employeeIdA) === String(employeeIdB)) {
      return res.status(400).json({ success: false, error: 'Deux salariés distincts sont requis' });
    }
    const settings = settingsPlain(await StaffPlanningSettings.getSingleton());
    const week = await StaffWeekPlanning.findOne({ weekNumber, year });
    if (!week) return res.status(404).json({ success: false, error: 'Planning introuvable' });
    const dates = hours.weekDates(weekNumber, year);
    const lock = lockInfo(dates);
    if (useActual) {
      if (!hasActualLayer(week)) {
        return res.status(400).json({ success: false, error: 'Le planning réel n\'existe pas encore pour cette semaine' });
      }
      if (week.actualStatus === 'validated') {
        return res.status(403).json({ success: false, error: 'Le planning réel est validé et n\'est plus modifiable' });
      }
    } else if (lock.weekFinished) {
      return res.status(403).json({ success: false, error: 'La semaine est terminée : le planning prévu n\'est plus modifiable' });
    }
    const rowsKey = useActual ? 'actualRows' : 'rows';
    const sourceRows = week.toObject()[rowsKey] || [];
    const indexA = sourceRows.findIndex((row) => String(row.employeeId) === String(employeeIdA));
    const indexB = sourceRows.findIndex((row) => String(row.employeeId) === String(employeeIdB));
    if (indexA < 0 || indexB < 0) {
      return res.status(404).json({ success: false, error: 'Salarié absent de cette semaine' });
    }
    const holidayDates = holidayDatesOf(week);
    const adjacentWeeks = await loadAdjacentWeeks(weekNumber, year);
    const restMaps = adjacentMapsFromWeeks(adjacentWeeks.previousWeek, adjacentWeeks.nextWeek, useActual);
    const cfaMap = await trainingDatesByEmployee(dates);
    const plainA = toPlain(sourceRows[indexA]);
    const plainB = toPlain(sourceRows[indexB]);
    const cfaA = cfaMap.get(String(plainA.employeeId));
    const cfaB = cfaMap.get(String(plainB.employeeId));
    let skippedCfa = 0;
    let swappedDays = 0;
    const daysA = [];
    const daysB = [];
    dates.forEach((meta) => {
      const foundA = (plainA.days || []).find((item) => hours.plainDay(item).day === meta.day);
      const foundB = (plainB.days || []).find((item) => hours.plainDay(item).day === meta.day);
      const dayA = foundA ? { ...hours.plainDay(foundA), date: meta.date } : hours.emptyDay(meta.day, meta.date);
      const dayB = foundB ? { ...hours.plainDay(foundB), date: meta.date } : hours.emptyDay(meta.day, meta.date);
      if (!useActual && isIsoDayFinished(meta.date, lock.today)) {
        daysA.push(dayA);
        daysB.push(dayB);
        return;
      }
      const aProtected = isProtectedCfa(dayA, cfaA);
      const bProtected = isProtectedCfa(dayB, cfaB);
      if (aProtected || bProtected) {
        skippedCfa += 1;
        daysA.push(dayA);
        daysB.push(dayB);
        return;
      }
      swappedDays += 1;
      daysA.push(hours.computeDay(copyDayPayload(dayB), meta, settings, plainA.contractedHours));
      daysB.push(hours.computeDay(copyDayPayload(dayA), meta, settings, plainB.contractedHours));
    });
    const nextRows = sourceRows.map((row, index) => {
      if (index === indexA) {
        return summarizeRow({ ...plainA, days: daysA }, settings, holidayDates, adjacentForEmployee(restMaps, plainA.employeeId));
      }
      if (index === indexB) {
        return summarizeRow({ ...plainB, days: daysB }, settings, holidayDates, adjacentForEmployee(restMaps, plainB.employeeId));
      }
      return row;
    });
    if (!useActual) captureForecastOriginIfNeeded(week, actorName(req));
    week[rowsKey] = nextRows;
    if (!useActual) {
      if (swappedDays > 0) invalidateAcknowledgements(week, [employeeIdA, employeeIdB]);
      if (!isPublishedForecast(week) && week.status !== 'draft') week.status = 'draft';
      rememberForecastSnapshot(week, actorName(req), 'edit');
    }
    week.markModified(rowsKey);
    await week.save();
    res.json({
      success: true,
      week: await publicWeek(week),
      dates,
      lock,
      alerts: collectAlerts(useActual ? { rows: week.actualRows } : week),
      swappedDays,
      skippedCfa
    });
  } catch (error) {
    console.error('staff-planning swap', error);
    res.status(500).json({ success: false, error: 'Impossible d\'intervertir les salariés' });
  }
};

const refreshPlanningForPeriod = async (request) => {
  if (!request) return { weeks: 0, days: 0 };
  const settings = settingsPlain(await StaffPlanningSettings.getSingleton());
  const isoDates = eachIsoDateInclusive(request.startDate, request.endDate);
  const weeks = new Map();
  isoDates.forEach((iso) => {
    const info = weekInfoFromIso(iso);
    weeks.set(`${info.year}-${info.weekNumber}`, info);
  });
  for (const { weekNumber, year } of weeks.values()) {
    await ensureWeekDoc(weekNumber, year, settings);
  }
  return { weeks: weeks.size, days: isoDates.length };
};

const refreshPlanningForVacation = (vacationRequest) => refreshPlanningForPeriod(vacationRequest);
const refreshPlanningForSickLeave = (sickLeave) => refreshPlanningForPeriod(sickLeave);

const toggleHoliday = async (req, res) => {
  try {
    if (!requirePlanningEditor(req, res)) return;
    const weekNumber = parseInt(req.params.week, 10);
    const year = parseInt(req.params.year, 10);
    const { date, holiday } = req.body || {};
    if (!date) {
      return res.status(400).json({ success: false, error: 'Date requise' });
    }
    const settings = settingsPlain(await StaffPlanningSettings.getSingleton());
    const week = await StaffWeekPlanning.findOne({ weekNumber, year });
    if (!week) {
      return res.status(404).json({ success: false, error: 'Planning introuvable' });
    }
    const dates = hours.weekDates(weekNumber, year);
    if (isIsoWeekFinished(dates) || isIsoDayFinished(date)) {
      return res.status(403).json({ success: false, error: 'Ce jour ou cette semaine n\'est plus modifiable sur le planning prévu' });
    }
    const official = new Set(frenchHolidays.holidaysForIsoDates(dates.map((item) => item.date)));
    const current = new Set(holidayDatesOf(week));
    const ignored = new Set(ignoredHolidayDatesOf(week));
    if (holiday) {
      current.add(date);
      ignored.delete(date);
    } else {
      current.delete(date);
      if (official.has(date)) ignored.add(date);
    }
    week.holidayDates = Array.from(current);
    week.ignoredHolidayDates = Array.from(ignored);
    captureForecastOriginIfNeeded(week, actorName(req));
    await syncWeekRows(week, settings);
    if (!isPublishedForecast(week) && week.status !== 'draft') week.status = 'draft';
    rememberForecastSnapshot(week, actorName(req), 'edit');
    week.markModified('rows');
    week.markModified('holidayDates');
    week.markModified('ignoredHolidayDates');
    await week.save();
    res.json({
      success: true,
      week: await publicWeek(week),
      dates,
      settings,
      holidayLabels: frenchHolidays.holidayLabelsForIsoDates(dates.map((item) => item.date)),
      alerts: collectAlerts(week)
    });
  } catch (error) {
    console.error('staff-planning holiday', error);
    res.status(500).json({ success: false, error: 'Impossible de modifier le jour férié' });
  }
};

const updateEmployeePlanningNote = async (req, res) => {
  try {
    if (!requirePlanningEditor(req, res)) return;
    const employeeId = String(req.params.employeeId || '');
    if (!employeeId || !mongoose.Types.ObjectId.isValid(employeeId)) {
      return res.status(400).json({ success: false, error: 'Salarié requis' });
    }
    const planningNote = sanitizePlanningNote(req.body?.note);
    const employee = await Employee.findByIdAndUpdate(
      employeeId,
      { $set: { staffPlanningNote: planningNote, updatedAt: new Date() } },
      { new: true, select: 'name staffPlanningNote' }
    ).lean();
    if (!employee) {
      return res.status(404).json({ success: false, error: 'Salarié introuvable' });
    }
    res.json({
      success: true,
      employeeId: String(employee._id),
      employeeName: employee.name || '',
      planningNote: sanitizePlanningNote(employee.staffPlanningNote)
    });
  } catch (error) {
    console.error('staff-planning employee note', error);
    res.status(500).json({ success: false, error: 'Impossible d\'enregistrer la note' });
  }
};

const getEmployeeStats = async (req, res) => {
  try {
    const employeeId = String(req.params.employeeId || '');
    const year = parseInt(req.query.year, 10);
    if (!employeeId || !year) {
      return res.status(400).json({ success: false, error: 'Salarié et année requis' });
    }
    const prefix = String(year);
    const weeks = await StaffWeekPlanning.find({
      year: { $in: [year - 1, year, year + 1] }
    }).lean();
    const stats = emptyEmployeeStats();
    let employeeName = '';
    weeks.forEach((week) => {
      const rowDates = [];
      (week.rows || []).forEach((row) => {
        (row.days || []).forEach((day) => {
          if (day.date) rowDates.push(day.date);
        });
      });
      const holidaySet = new Set(holidayDatesOf(week));
      const ignored = new Set(ignoredHolidayDatesOf(week));
      frenchHolidays.holidaysForIsoDates(rowDates).forEach((date) => {
        if (!ignored.has(date)) holidaySet.add(date);
      });
      ignored.forEach((date) => holidaySet.delete(date));
      (week.rows || []).forEach((row) => {
        if (String(row.employeeId) !== employeeId) return;
        employeeName = row.employeeName || employeeName;
        (row.days || []).forEach((day) => {
          if (!day.date || !String(day.date).startsWith(prefix)) return;
          accumulateDayStats(stats, day, holidaySet);
        });
      });
    });
    if (!employeeName) {
      const employee = await Employee.findById(employeeId).select('name').lean();
      employeeName = employee?.name || '';
    }
    res.json({
      success: true,
      year,
      employeeId,
      employeeName,
      stats
    });
  } catch (error) {
    console.error('staff-planning employee stats', error);
    res.status(500).json({ success: false, error: 'Impossible de calculer les statistiques' });
  }
};

const getMonthCounters = async (req, res) => {
  try {
    const year = parseInt(req.query.year, 10);
    const month = parseInt(req.query.month, 10);
    if (!year || !month) {
      return res.status(400).json({ success: false, error: 'Année et mois requis' });
    }
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    const weeks = await StaffWeekPlanning.find({
      year: { $in: [year, year - 1, year + 1] }
    }).lean();
    const settings = settingsPlain(await StaffPlanningSettings.getSingleton());
    const byEmployee = new Map();
    weeks.forEach((week) => {
      (payrollRows(week) || []).forEach((row) => {
        const key = String(row.employeeId);
        if (!byEmployee.has(key)) {
          byEmployee.set(key, {
            employeeId: row.employeeId,
            employeeName: row.employeeName,
            paidHours: 0,
            nightHours: 0,
            sickDays: 0,
            sickHours: 0,
            cpHours: 0,
            absenceHours: 0,
            holidayHours: 0,
            ot25Minutes: 0,
            ot50Minutes: 0
          });
        }
        const acc = byEmployee.get(key);
        let weekPaid = 0;
        (row.days || []).forEach((day) => {
          if (!day.date || !day.date.startsWith(prefix)) return;
          weekPaid += day.paidHours || 0;
          acc.nightHours += day.nightHours || 0;
          acc.sickDays += day.sickDays || 0;
          acc.sickHours += day.sickHours || 0;
          acc.cpHours += day.cpHours || 0;
          acc.absenceHours += day.absenceHours || 0;
          acc.holidayHours += day.holidayHours || 0;
        });
        const monday = (row.days || []).find((day) => day.day === 'Lundi')?.date;
        if (monday && String(monday).startsWith(prefix)) {
          weekPaid -= Number(row.recupHours) || 0;
        }
        acc.paidHours += weekPaid;
        const overtime = hours.overtimeFromPaid(weekPaid, settings);
        acc.ot25Minutes += hours.minutesFromHours(overtime.ot25);
        acc.ot50Minutes += hours.minutesFromHours(overtime.ot50);
      });
    });
    const counters = Array.from(byEmployee.values()).map((item) => {
      const ot25Minutes = item.ot25Minutes || 0;
      const ot50Minutes = item.ot50Minutes || 0;
      delete item.ot25Minutes;
      delete item.ot50Minutes;
      delete item.ot25;
      delete item.ot50;
      return {
        ...item,
        paidHours: Math.round(item.paidHours * 100) / 100,
        nightHours: Math.round(item.nightHours * 100) / 100,
        ot25: hours.hoursFromMinutes(ot25Minutes),
        ot50: hours.hoursFromMinutes(ot50Minutes)
      };
    });
    res.json({ success: true, year, month, counters });
  } catch (error) {
    console.error('staff-planning month counters', error);
    res.status(500).json({ success: false, error: 'Impossible de calculer les compteurs du mois' });
  }
};

const acknowledgeWeek = async (req, res) => {
  try {
    const weekNumber = parseInt(req.params.week, 10);
    const year = parseInt(req.params.year, 10);
    const employeeId = req.user?.employeeId || req.user?.id;
    if (!employeeId) {
      return res.status(403).json({ success: false, error: 'Salarié non identifié' });
    }
    const week = await StaffWeekPlanning.findOne({ weekNumber, year });
    if (!week) return res.status(404).json({ success: false, error: 'Planning introuvable' });
    if (!['validated', 'sent'].includes(week.status)) {
      return res.status(400).json({ success: false, error: 'Ce planning n\'est pas encore validé' });
    }
    const settings = settingsPlain(await StaffPlanningSettings.getSingleton());
    if (!canNotifyEmployee(settings, employeeId)) {
      return res.status(403).json({ success: false, error: 'Mode test : cette notification n\'est pas ouverte sur ce compte' });
    }
    const existing = (week.acknowledgements || []).find((item) => String(item.employeeId) === String(employeeId));
    if (existing && !existing.stale) {
      return res.json({ success: true, already: true, acknowledgement: existing, acknowledgements: week.acknowledgements });
    }
    const employee = await Employee.findById(employeeId).select('name').lean();
    if (existing && existing.stale) {
      existing.stale = false;
      existing.staleAt = undefined;
      existing.changeNotifiedAt = null;
      existing.changeNotifiedTo = '';
      existing.acknowledgedAt = new Date();
      existing.employeeName = employee?.name || existing.employeeName || req.user?.name || '';
      week.markModified('acknowledgements');
      await week.save();
      return res.json({
        success: true,
        already: false,
        acknowledgement: existing,
        acknowledgements: week.acknowledgements
      });
    }
    const acknowledgement = {
      employeeId,
      employeeName: employee?.name || req.user?.name || '',
      acknowledgedAt: new Date()
    };
    week.acknowledgements = [...(week.acknowledgements || []), acknowledgement];
    week.markModified('acknowledgements');
    await week.save();
    res.json({ success: true, already: false, acknowledgement, acknowledgements: week.acknowledgements });
  } catch (error) {
    console.error('staff-planning acknowledge', error);
    res.status(500).json({ success: false, error: 'Impossible d\'enregistrer la prise de connaissance' });
  }
};

const signActualWeek = async (req, res) => {
  try {
    const weekNumber = parseInt(req.params.week, 10);
    const year = parseInt(req.params.year, 10);
    const employeeId = req.user?.employeeId || req.user?.id;
    if (!employeeId) {
      return res.status(403).json({ success: false, error: 'Salarié non identifié' });
    }
    const signature = req.body?.signature;
    if (!isValidSignatureDataUrl(signature)) {
      return res.status(400).json({ success: false, error: 'Signature manquante ou illisible. Signez dans le cadre, puis validez.' });
    }
    const week = await StaffWeekPlanning.findOne({ weekNumber, year });
    if (!week) return res.status(404).json({ success: false, error: 'Planning introuvable' });
    if (week.actualStatus !== 'validated') {
      return res.status(400).json({ success: false, error: 'Le planning réel n\'est pas encore validé par le magasin' });
    }
    const settings = settingsPlain(await StaffPlanningSettings.getSingleton());
    if (!canNotifyEmployee(settings, employeeId)) {
      return res.status(403).json({ success: false, error: 'Mode test : la signature n\'est pas ouverte sur ce compte' });
    }
    const row = (week.actualRows || []).find((item) => String(item.employeeId) === String(employeeId));
    if (!row) {
      return res.status(404).json({ success: false, error: 'Vous n\'êtes pas sur le planning réel de cette semaine' });
    }
    const existing = (week.actualSignatures || []).find((item) => String(item.employeeId) === String(employeeId));
    if (existing) {
      return res.json({
        success: true,
        already: true,
        signature: signatureForEmployee(existing, { includeImage: false })
      });
    }
    const employee = await Employee.findById(employeeId).select('name').lean();
    const record = {
      employeeId,
      employeeName: employee?.name || row.employeeName || req.user?.name || '',
      signedAt: new Date(),
      signatureDataUrl: signature,
      snapshot: signatureSnapshot(row)
    };
    week.actualSignatures = [...(week.actualSignatures || []), record];
    week.markModified('actualSignatures');
    await week.save();
    res.json({
      success: true,
      already: false,
      signature: signatureForEmployee(record, { includeImage: false })
    });
  } catch (error) {
    console.error('staff-planning sign actual', error);
    res.status(500).json({ success: false, error: 'Impossible d\'enregistrer la signature' });
  }
};

const createActualWeek = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const weekNumber = parseInt(req.params.week, 10);
    const year = parseInt(req.params.year, 10);
    const week = await StaffWeekPlanning.findOne({ weekNumber, year });
    if (!week) return res.status(404).json({ success: false, error: 'Planning introuvable' });
    if (!hasActualLayer(week)) {
      ensureActualCopy(week);
    }
    if (!hasActualLayer(week)) {
      return res.status(400).json({
        success: false,
        error: 'Aucun salarié dans le planning prévu : ajoutez des horaires avant de créer le planning réel'
      });
    }
    week.markModified('actualRows');
    await overlayRecup(week, settingsPlain(await StaffPlanningSettings.getSingleton()));
    await week.save();
    const dates = hours.weekDates(weekNumber, year);
    res.json({
      success: true,
      week: await publicWeek(week),
      dates,
      lock: lockInfo(dates),
      alerts: collectAlerts({ rows: week.actualRows })
    });
  } catch (error) {
    console.error('staff-planning create actual', error);
    res.status(500).json({ success: false, error: 'Impossible de créer le planning réel' });
  }
};

const validateActualWeek = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const weekNumber = parseInt(req.params.week, 10);
    const year = parseInt(req.params.year, 10);
    const week = await StaffWeekPlanning.findOne({ weekNumber, year });
    if (!week) return res.status(404).json({ success: false, error: 'Planning introuvable' });
    if (!hasActualLayer(week)) {
      return res.status(400).json({ success: false, error: 'Créez d\'abord le planning réel' });
    }
    week.actualStatus = 'validated';
    week.actualValidatedAt = new Date();
    week.actualValidatedBy = req.user?.name || req.user?.email || 'admin';
    if (!isPublishedForecast(week)) {
      week.status = 'validated';
      week.validatedAt = week.validatedAt || new Date();
      week.validatedBy = week.validatedBy || req.user?.name || req.user?.email || 'admin';
    }
    week.markModified('actualRows');
    await week.save();
    const dates = hours.weekDates(weekNumber, year);
    const settings = settingsPlain(await StaffPlanningSettings.getSingleton());
    const employees = await Employee.find({
      _id: { $in: (week.actualRows || []).map((row) => row.employeeId) }
    }).select('name email').lean();
    const byId = new Map(employees.map((employee) => [String(employee._id), employee]));
    const mailResults = [];
    for (const row of week.actualRows || []) {
      if (!canNotifyEmployee(settings, row.employeeId)) {
        mailResults.push({ employeeName: row.employeeName, ok: false, skipped: true, error: 'Mode test' });
        continue;
      }
      const employee = byId.get(String(row.employeeId));
      const toEmail = String(employee?.email || '').trim();
      if (!toEmail) continue;
      const mail = buildPlanningEmail({
        employeeName: employee.name,
        weekNumber,
        year,
        dates,
        week,
        isUpdate: false,
        urgent: false,
        layer: 'actual',
        personalRow: row
      });
      const sent = await emailService.sendEmail(toEmail, mail.subject, mail.html, mail.text);
      const localOnly = String(sent?.messageId || '').startsWith('local_');
      mailResults.push({
        employeeName: employee.name,
        email: toEmail,
        ok: !!sent?.success && !localOnly
      });
    }
    res.json({
      success: true,
      week: await publicWeek(week),
      settings,
      lock: lockInfo(dates),
      alerts: collectAlerts({ rows: week.actualRows }),
      mailed: mailResults.filter((item) => item.ok).length,
      mailTotal: mailResults.length,
      testMode: !!settings.testMode
    });
  } catch (error) {
    console.error('staff-planning validate actual', error);
    res.status(500).json({ success: false, error: 'Impossible de valider le planning réel' });
  }
};

const updateRecupHours = async (req, res) => {
  try {
    if (!requirePlanningEditor(req, res)) return;
    const weekNumber = parseInt(req.params.week, 10);
    const year = parseInt(req.params.year, 10);
    const employeeId = req.body?.employeeId;
    const rawHours = Number.parseFloat(req.body?.hours);
    if (!Number.isFinite(rawHours)) {
      return res.status(400).json({ success: false, error: 'Nombre d\'heures de récup invalide' });
    }
    const recupHours = hours.hoursFromMinutes(hours.minutesFromHours(rawHours));
    const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim().slice(0, 500) : '';
    if (!employeeId) {
      return res.status(400).json({ success: false, error: 'Salarié requis' });
    }
    const week = await StaffWeekPlanning.findOne({ weekNumber, year });
    if (!week) return res.status(404).json({ success: false, error: 'Planning introuvable' });
    if (week.actualStatus === 'validated') {
      return res.status(403).json({ success: false, error: 'Le planning réel est validé et n\'est plus modifiable' });
    }
    const inForecast = (week.rows || []).some((row) => String(row.employeeId) === String(employeeId));
    const inActual = (week.actualRows || []).some((row) => String(row.employeeId) === String(employeeId));
    if (!inForecast && !inActual) {
      return res.status(404).json({ success: false, error: 'Salarié absent du planning' });
    }
    const weekStart = mondayLocalFromIsoWeek(weekNumber, year);
    await RecupHour.findOneAndUpdate(
      { employeeId, weekStart },
      {
        $set: {
          hours: recupHours,
          comment,
          updatedBy: req.user?.id || null
        }
      },
      { upsert: true }
    );
    const settings = settingsPlain(await StaffPlanningSettings.getSingleton());
    await overlayRecup(week, settings);
    await week.save();
    const dates = hours.weekDates(weekNumber, year);
    res.json({
      success: true,
      week: await publicWeek(week),
      dates,
      lock: lockInfo(dates),
      alerts: collectAlerts(hasActualLayer(week) ? { rows: week.actualRows } : week)
    });
  } catch (error) {
    console.error('staff-planning recup', error);
    res.status(500).json({ success: false, error: 'Impossible d\'enregistrer les heures de récup' });
  }
};

const reorderEmployees = async (req, res) => {
  try {
    if (!requirePlanningEditor(req, res)) return;
    const doc = await StaffPlanningSettings.getSingleton();
    const employeeOrder = Array.isArray(req.body?.employeeOrder) ? req.body.employeeOrder.map(String) : [];
    const categories = req.body?.categories && typeof req.body.categories === 'object' ? req.body.categories : {};
    doc.employeeOrder = employeeOrder;
    await doc.save();
    const allowed = new Set(['vente', 'preparation', 'boulanger']);
    await Promise.all(Object.entries(categories).map(async ([id, cat]) => {
      if (!allowed.has(cat)) return;
      await Employee.updateOne({ _id: id }, { employeeCategory: cat });
    }));
    res.json({ success: true, settings: settingsPlain(doc) });
  } catch (error) {
    console.error('staff-planning reorder', error);
    res.status(500).json({ success: false, error: 'Impossible d\'enregistrer l\'ordre des salariés' });
  }
};

const getMonthRecap = async (req, res) => {
  try {
    const year = parseInt(req.query.year, 10);
    const month = parseInt(req.query.month, 10);
    if (!year || !month) {
      return res.status(400).json({ success: false, error: 'Année et mois requis' });
    }
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    const weeks = await StaffWeekPlanning.find({
      year: { $in: [year, year - 1, year + 1] }
    }).lean();
    const byEmployee = new Map();
    weeks.forEach((week) => {
      (payrollRows(week) || []).forEach((row) => {
        const key = String(row.employeeId);
        if (!byEmployee.has(key)) {
          byEmployee.set(key, {
            employeeId: row.employeeId,
            employeeName: row.employeeName,
            contractedHours: row.contractedHours,
            employeeCategory: row.employeeCategory || 'vente',
            days: [],
            paidHours: 0,
            nightHours: 0,
            sickDays: 0,
            sickHours: 0,
            cpHours: 0,
            cpPayHours: 0,
            premiumHours: 0,
            absenceHours: 0,
            holidayHours: 0
          });
        }
        const acc = byEmployee.get(key);
        const presenceDays = [];
        (row.days || []).forEach((day) => {
          if (!day.date) return;
          const inMonth = String(day.date).startsWith(prefix);
          const cpPay = hours.dayCpHours(day, acc.contractedHours);
          presenceDays.push({
            date: day.date,
            day: day.day,
            kind: day.kind,
            code: day.code || '',
            shifts: (day.shifts || []).slice(0, 2).map((shift) => ({
              startTime: shift.startTime || shift.start || '',
              endTime: shift.endTime || shift.end || ''
            })),
            paidHours: Number(day.paidHours) || 0,
            cpHours: cpPay,
            volumeHours: Number(day.volumeHours) || 0,
            isHoliday: !!day.isHoliday,
            sickDays: Number(day.sickDays) || 0,
            inMonth
          });
          if (!inMonth) return;
          acc.days.push({
            date: day.date,
            day: day.day,
            kind: day.kind,
            code: day.code,
            shifts: day.shifts || [],
            paidHours: day.paidHours || 0,
            cpHours: cpPay,
            isHoliday: !!day.isHoliday,
            holidayHours: day.holidayHours || 0,
            nightHours: day.nightHours || 0,
            sickDays: day.sickDays || 0
          });
          acc.cpPayHours += cpPay;
          acc.premiumHours += hours.dayPremiumHours(day);
          acc.paidHours += day.paidHours || 0;
          acc.nightHours += day.nightHours || 0;
          acc.sickDays += day.sickDays || 0;
          acc.sickHours += day.sickHours || 0;
          acc.cpHours += day.cpHours || 0;
          acc.absenceHours += day.absenceHours || 0;
          acc.holidayHours += day.holidayHours || 0;
        });
        if (presenceDays.some((day) => day.inMonth)) {
          if (!acc.presenceRows) acc.presenceRows = [];
          acc.presenceRows.push({
            recupHours: Number(row.recupHours) || 0,
            days: presenceDays
          });
        }
        applyRecupToMonth(acc, row, prefix);
        recordRecupByWeek(acc, row, prefix);
      });
    });
    const activeEmployees = await Employee.find({ isActive: { $ne: false } }).select('_id').lean();
    const activeIds = new Set(activeEmployees.map((employee) => String(employee._id)));
    const settings = settingsPlain(await StaffPlanningSettings.getSingleton());
    const employees = Array.from(byEmployee.values())
      .filter((item) => activeIds.has(String(item.employeeId)))
      .map((item) => {
        const recupByWeek = item.recupByWeek || {};
        const cpPayHours = item.cpPayHours || 0;
        delete item.recupByWeek;
        delete item.cpPayHours;
        const presenceRows = item.presenceRows || [];
        delete item.presenceRows;
        item.days.sort((a, b) => String(a.date).localeCompare(String(b.date)));
        item.days = item.days.map((day) => ({
          ...day,
          nightHours: hours.dayNightHours(day, settings)
        }));
        item.nightHours = hours.hoursFromMinutes(
          item.days.reduce((sum, day) => sum + hours.minutesFromHours(day.nightHours), 0)
        );
        const weeks = weeksWithCounterPay(item.days, recupByWeek, settings, item.contractedHours);
        const sheetWeeks = buildSheetWeeks(presenceRows, item.contractedHours, settings, prefix);
        const ot25 = hours.hoursFromMinutes(
          weeks.reduce((sum, week) => sum + hours.minutesFromHours(week.ot25), 0)
        );
        const ot50 = hours.hoursFromMinutes(
          weeks.reduce((sum, week) => sum + hours.minutesFromHours(week.ot50), 0)
        );
        return {
          ...item,
          paidHours: Math.round((item.paidHours + cpPayHours) * 100) / 100,
          premiumHours: Math.round((item.premiumHours || 0) * 100) / 100,
          nightHours: Math.round(item.nightHours * 100) / 100,
          ot25,
          ot50,
          weeks,
          sheetWeeks
        };
      })
      .sort((a, b) => String(a.employeeName || '').localeCompare(String(b.employeeName || ''), 'fr'));
    const monthLabel = new Date(year, month - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    res.json({
      success: true,
      year,
      month,
      monthLabel,
      source: 'planning réel s\'il existe, sinon planning prévu',
      nightStart: settings.nightStart,
      nightEnd: settings.nightEnd,
      employees
    });
  } catch (error) {
    console.error('staff-planning month recap', error);
    res.status(500).json({ success: false, error: 'Impossible de préparer le récapitulatif mensuel' });
  }
};

const getForecastSnapshot = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const weekNumber = parseInt(req.params.week, 10);
    const year = parseInt(req.params.year, 10);
    const snapshotId = String(req.params.snapshotId || '');
    if (!weekNumber || !year || !snapshotId) {
      return res.status(400).json({ success: false, error: 'Semaine et version requises' });
    }
    const week = await StaffWeekPlanning.findOne({ weekNumber, year });
    if (!week) return res.status(404).json({ success: false, error: 'Planning introuvable' });
    const snap = (week.forecastSnapshots || []).id
      ? week.forecastSnapshots.id(snapshotId)
      : (week.forecastSnapshots || []).find((item) => String(item._id) === snapshotId);
    if (!snap) {
      return res.status(404).json({ success: false, error: 'Version introuvable' });
    }
    res.json({
      success: true,
      snapshot: {
        id: String(snap._id),
        savedAt: snap.savedAt,
        savedBy: snap.savedBy || '',
        reason: snap.reason || 'edit',
        rows: snap.rows || []
      }
    });
  } catch (error) {
    console.error('staff-planning snapshot GET', error);
    res.status(500).json({ success: false, error: 'Impossible de charger cette version du planning' });
  }
};

module.exports = {
  getSettings,
  updateSettings,
  getPublishedWeek,
  getWeek,
  getForecastSnapshot,
  updateCell,
  validateWeek,
  sendWeek,
  duplicateWeek,
  copyWeekRows,
  swapWeekRows,
  toggleHoliday,
  getMonthCounters,
  getEmployeeStats,
  updateEmployeePlanningNote,
  acknowledgeWeek,
  signActualWeek,
  createActualWeek,
  validateActualWeek,
  updateRecupHours,
  reorderEmployees,
  getMonthRecap,
  refreshPlanningForVacation,
  refreshPlanningForSickLeave
};
