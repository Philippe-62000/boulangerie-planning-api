import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import api from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import {
  DAYS,
  addIsoWeeks,
  cellClass,
  cellLabel,
  dayCommentText,
  collectRowAlerts,
  formatPlanningImperative,
  formatPlanningImperativeTitle,
  computePlanningHints,
  formatDayRange,
  formatClockHours,
  formatHours,
  formatRecupBalance,
  formatCounterAdjustment,
  suggestedRecupHours,
  formatShortDate,
  parseClockHours,
  getISOWeekInfo,
  cpHoursForContract,
  hoursMatchContract,
  isChangeNotified,
  overtimeFromPaid,
  planningWords,
  rowCpHours,
  rowPaidHours,
  rowRecupHours,
  rowWeekHours,
  dayDisplayHours,
  buildShopPrintHtml,
  pauseLineForDay,
  formatPlanningSendConfirm,
  formatActualReminderConfirm,
  formatTestModeSendNote,
  flattenGroupedPlanningRows,
  formatStaffingCell,
  categoryDayStaffing,
  staffingCoverageTitle,
  holidayMajorationHours,
  SHOP_CLOSE_CLOCK,
  groupRowsByCategory,
  isIsoDayFinished,
  listPlanningSendExclusions,
  listUnsignedActualEmployees,
  openPrintHtml,
  todayIsoParis
} from '../utils/staffPlanning';
import './StaffPlanning.css';

function splitHm(value) {
  if (value == null || value === '') return { h: '', m: '' };
  const [h = '', m = ''] = String(value).split(':');
  return { h, m };
}

function normalizeTime(value, fallback = '') {
  const { h, m } = splitHm(value);
  if (h === '' && m === '') return fallback;
  const rawH = Number(String(h).replace(/\D/g, ''));
  const rawM = Number(String(m).replace(/\D/g, ''));
  let hours = Number.isFinite(rawH) ? rawH : 0;
  let minutes = Number.isFinite(rawM) ? rawM : 0;
  hours += Math.floor(minutes / 60);
  minutes %= 60;
  hours = ((hours % 24) + 24) % 24;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function TimePair({ value, onChange, hourRef, emptyOk = false, skipTab = false, hourLabel, minuteLabel }) {
  const { h, m } = splitHm(value);
  const tabIndex = skipTab ? -1 : undefined;

  const commit = (nextH, nextM, pad) => {
    if (pad) {
      if (emptyOk && nextH === '' && nextM === '') {
        onChange('');
        return;
      }
      onChange(normalizeTime(`${nextH === '' ? '0' : nextH}:${nextM === '' ? '0' : nextM}`, emptyOk ? '' : '00:00'));
      return;
    }
    const hh = String(nextH).replace(/\D/g, '').slice(0, 2);
    const mm = String(nextM).replace(/\D/g, '').slice(0, 2);
    if (emptyOk && hh === '' && mm === '') {
      onChange('');
      return;
    }
    onChange(`${hh}:${mm}`);
  };

  return (
    <div className="sp-time-pair">
      <input
        ref={hourRef}
        className="form-control sp-time-part"
        inputMode="numeric"
        autoComplete="off"
        maxLength={2}
        tabIndex={tabIndex}
        value={h}
        aria-label={hourLabel}
        onFocus={(e) => e.target.select()}
        onChange={(e) => commit(e.target.value, m, false)}
        onBlur={() => commit(h, m, true)}
      />
      <span className="sp-time-sep">h</span>
      <input
        className="form-control sp-time-part"
        inputMode="numeric"
        autoComplete="off"
        maxLength={2}
        tabIndex={tabIndex}
        value={m}
        aria-label={minuteLabel}
        onFocus={(e) => e.target.select()}
        onChange={(e) => commit(h, e.target.value, false)}
        onBlur={() => commit(h, m, true)}
      />
    </div>
  );
}

const emptyEditor = {
  start1: '',
  end1: '',
  start2: '',
  end2: '',
  applyToWeek: false
};

function dayHasSchedule(day) {
  if (!day || !day.kind || day.kind === 'empty') return false;
  if (day.kind === 'shifts') return Array.isArray(day.shifts) && day.shifts.length > 0;
  if (day.kind === 'code') return String(day.code || '').trim() !== '';
  if (day.kind === 'hours') return (Number(day.volumeHours) || Number(day.paidHours) || 0) > 0;
  return true;
}

function previewPlanningNote(text, max = 140) {
  const value = String(text || '').trim();
  if (!value) return '';
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function formatSnapshotOption(item) {
  if (!item?.savedAt) return 'Version';
  const parts = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(new Date(item.savedAt));
  const get = (type) => parts.find((part) => part.type === type)?.value || '';
  const reason = item.reason === 'validated'
    ? 'Validé'
    : item.reason === 'sent'
      ? 'Envoyé'
      : 'Modifié';
  return `${get('day')}/${get('month')} ${get('hour')}h${get('minute')} — ${reason}`;
}

const StaffPlanning = () => {
  const { user, isAdmin, isResponsable } = useAuth();
  const current = getISOWeekInfo();
  const [weekNumber, setWeekNumber] = useState(current.weekNumber);
  const [year, setYear] = useState(current.year);
  const [week, setWeek] = useState(null);
  const [dates, setDates] = useState([]);
  const [previousRows, setPreviousRows] = useState([]);
  const [holidayLabels, setHolidayLabels] = useState({});
  const [settings, setSettings] = useState(null);
  const [counters, setCounters] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editor, setEditor] = useState(null);
  const [menu, setMenu] = useState(null);
  const [teamModal, setTeamModal] = useState(false);
  const [teamSelected, setTeamSelected] = useState([]);
  const [statsModal, setStatsModal] = useState(null);
  const [noteModal, setNoteModal] = useState(null);
  const [layer, setLayer] = useState('forecast');
  const [lock, setLock] = useState({ today: todayIsoParis(), weekFinished: false, finishedDates: [] });
  const [dragId, setDragId] = useState(null);
  const [recupModal, setRecupModal] = useState(null);
  const [viewingSnapshot, setViewingSnapshot] = useState(null);
  const [loadingSnapshot, setLoadingSnapshot] = useState(false);
  const [closingTime, setClosingTime] = useState(SHOP_CLOSE_CLOCK);
  const startHourRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    api.get('/site')
      .then((response) => {
        const value = response.data?.closingTime;
        if (!cancelled && value) setClosingTime(value);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const viewingHistory = layer === 'forecast' && !!viewingSnapshot;
  const canEdit = (isAdmin() || isResponsable()) && !viewingHistory;
  const myEmployeeId = user?.employeeId || user?.id;
  const prevWeek = useMemo(() => addIsoWeeks(weekNumber, year, -1), [weekNumber, year]);
  const nextWeek = useMemo(() => addIsoWeeks(weekNumber, year, 1), [weekNumber, year]);

  const applyWeekPayload = useCallback((payload) => {
    if (payload.week) setWeek(payload.week);
    if (payload.dates) setDates(payload.dates);
    if (payload.settings) setSettings(payload.settings);
    if (payload.previousWeek?.rows) setPreviousRows(payload.previousWeek.rows);
    if (payload.holidayLabels) setHolidayLabels(payload.holidayLabels);
    if (payload.lock) setLock(payload.lock);
  }, []);

  const loadWeek = useCallback(async (nextWeekNumber, nextYear) => {
    setLoading(true);
    setViewingSnapshot(null);
    try {
      const response = await api.get(`/staff-planning/week/${nextYear}/${nextWeekNumber}`);
      applyWeekPayload(response.data);
      if (!response.data.previousWeek) setPreviousRows([]);
      if (!response.data.holidayLabels) setHolidayLabels({});
    } catch (error) {
      console.error(error);
      toast.error(error.response?.data?.error || 'Impossible de charger le planning');
    } finally {
      setLoading(false);
    }
  }, [applyWeekPayload]);

  const openSnapshot = async (snapshotId) => {
    if (!snapshotId) {
      setViewingSnapshot(null);
      return;
    }
    setLoadingSnapshot(true);
    try {
      const response = await api.get(`/staff-planning/week/${year}/${weekNumber}/snapshot/${snapshotId}`);
      setViewingSnapshot(response.data.snapshot);
      setLayer('forecast');
    } catch (error) {
      console.error(error);
      toast.error(error.response?.data?.error || 'Impossible de charger cette version');
      setViewingSnapshot(null);
    } finally {
      setLoadingSnapshot(false);
    }
  };

  useEffect(() => {
    loadWeek(weekNumber, year);
  }, [weekNumber, year, loadWeek]);

  const loadCounters = useCallback(async () => {
    const monday = dates[0]?.date;
    if (!monday) return;
    const [y, m] = monday.split('-');
    try {
      const response = await api.get('/staff-planning/month-counters', {
        params: { year: Number(y), month: Number(m) }
      });
      setCounters(response.data.counters || []);
    } catch (error) {
      console.error(error);
    }
  }, [dates]);

  useEffect(() => {
    loadCounters();
  }, [loadCounters, week]);

  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    const onKey = (event) => {
      if (event.key === 'Escape') close();
    };
    const timer = window.setTimeout(() => {
      window.addEventListener('click', close);
    }, 0);
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  useEffect(() => {
    if (!editor) return undefined;
    const id = window.setTimeout(() => {
      const el = startHourRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      el.select();
    }, 30);
    return () => window.clearTimeout(id);
  }, [editor?.employeeId, editor?.day, editor?.date]);

  const monthLabel = useMemo(() => {
    const monday = dates[0]?.date;
    if (!monday) return '';
    const [y, m] = monday.split('-');
    return new Date(Number(y), Number(m) - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  }, [dates]);

  const hintsByEmployee = useMemo(() => {
    const prevById = new Map((previousRows || []).map((row) => [String(row.employeeId), row]));
    const map = new Map();
    const sourceRows = layer === 'actual'
      ? (week?.actualRows || [])
      : (viewingSnapshot?.rows || week?.rows || []);
    sourceRows.forEach((row) => {
      const prev = prevById.get(String(row.employeeId));
      map.set(String(row.employeeId), computePlanningHints(prev?.days || [], row.days || []));
    });
    return map;
  }, [week, previousRows, layer, viewingSnapshot]);

  const goWeek = (delta) => {
    const next = addIsoWeeks(weekNumber, year, delta);
    setWeekNumber(next.weekNumber);
    setYear(next.year);
  };

  const displayedRows = layer === 'actual'
    ? (week?.actualRows || [])
    : (viewingSnapshot?.rows || week?.rows || []);
  const layerAlerts = useMemo(() => collectRowAlerts(displayedRows), [displayedRows]);
  const groups = useMemo(
    () => groupRowsByCategory(displayedRows, settings?.employeeOrder),
    [displayedRows, settings]
  );
  const weekFinished = !!(lock?.weekFinished || (
    dates[dates.length - 1]?.date && String(dates[dates.length - 1].date) < String(lock?.today || todayIsoParis())
  ));
  const actualExists = week?.actualStatus && week.actualStatus !== 'none' && (week.actualRows || []).length > 0;
  const actualLocked = week?.actualStatus === 'validated';
  const canEditRecup = canEdit && !actualLocked && !viewingHistory;

  const canEditDay = (isoDate) => {
    if (!canEdit) return false;
    if (layer === 'actual') return !actualLocked;
    if (weekFinished) return false;
    if (isIsoDayFinished(isoDate, lock?.today)) return false;
    return true;
  };

  const openEditor = (row, dayName, options = {}) => {
    if (!canEdit) return;
    const day = (row.days || []).find((item) => item.day === dayName);
    if (!options.skipLockCheck && !canEditDay(day?.date)) {
      toast.info(layer === 'actual'
        ? 'Le planning réel est validé et n’est plus modifiable.'
        : 'Ce jour est terminé. Utilisez le planning réel pour les absences, retards et maladies.');
      return;
    }
    setMenu(null);
    const shifts = day?.kind === 'shifts' ? (day.shifts || []) : [];
    setEditor({
      employeeId: row.employeeId,
      employeeName: row.employeeName,
      contractedHours: row.contractedHours,
      day: dayName,
      date: day?.date,
      currentCode: day?.kind === 'code' ? day.code : '',
      currentLabel: (cellLabel(day) || '').replace(/\n/g, ' · '),
      planningImperatives: day?.planningImperatives || [],
      start1: shifts[0]?.startTime || '',
      end1: shifts[0]?.endTime || '',
      start2: shifts[1]?.startTime || '',
      end2: shifts[1]?.endTime || '',
      comment: dayCommentText(day),
      hadSchedule: dayHasSchedule(day),
      applyToWeek: false
    });
  };

  const holidaySet = useMemo(
    () => new Set(week?.holidayDates || []),
    [week]
  );
  const words = useMemo(() => planningWords(settings), [settings]);
  const employeeOptions = week?.rows || [];

  const toggleHoliday = async (date, holiday) => {
    if (!canEdit || !date) return;
    setSaving(true);
    try {
      const response = await api.put(`/staff-planning/week/${year}/${weekNumber}/holiday`, { date, holiday });
      applyWeekPayload(response.data);
    } catch (error) {
      console.error(error);
      toast.error(error.response?.data?.error || 'Impossible de marquer le férié');
    } finally {
      setSaving(false);
    }
  };

  const saveCell = async (payload, options = {}) => {
    setSaving(true);
    try {
      const response = await api.put(`/staff-planning/week/${year}/${weekNumber}/cell`, payload);
      applyWeekPayload(response.data);
      const nextDayName = options.openNext && payload.day !== 'Dimanche' && !payload.applyToWeek
        ? DAYS[DAYS.indexOf(payload.day) + 1]
        : null;
      if (nextDayName) {
        const rowsKey = payload.layer === 'actual' ? 'actualRows' : 'rows';
        const row = (response.data.week?.[rowsKey] || []).find((item) => String(item.employeeId) === String(payload.employeeId));
        const nextMeta = (response.data.dates || dates).find((item) => item.day === nextDayName);
        const nextLock = response.data.lock || lock;
        const nextWeek = response.data.week;
        const nextActualLocked = nextWeek?.actualStatus === 'validated';
        const locked = payload.layer === 'actual'
          ? nextActualLocked
          : !!(nextLock.weekFinished || (nextMeta?.date && isIsoDayFinished(nextMeta.date, nextLock.today)));
        if (row && nextMeta && !locked) {
          openEditor(row, nextDayName, { skipLockCheck: true });
          return;
        }
      }
      setEditor(null);
    } catch (error) {
      console.error(error);
      toast.error(error.response?.data?.error || 'Enregistrement impossible');
    } finally {
      setSaving(false);
    }
  };

  const submitEditor = () => {
    if (!editor) return;
    const start1 = normalizeTime(editor.start1, '');
    const end1 = normalizeTime(editor.end1, '');
    const start2 = normalizeTime(editor.start2, '');
    const end2 = normalizeTime(editor.end2, '');
    const slot1Empty = !start1 && !end1;
    const slot2Empty = !start2 && !end2;
    if ((!slot1Empty && (!start1 || !end1)) || (!slot2Empty && (!start2 || !end2)) || (slot1Empty && !slot2Empty)) {
      toast.error('Indiquez l’heure de début et l’heure de fin.');
      return;
    }
    const comment = dayCommentText({ comment: editor.comment });
    if (slot1Empty && slot2Empty) {
      if (!editor.hadSchedule && !comment) return;
      if (editor.hadSchedule) {
        const ok = window.confirm(editor.applyToWeek
          ? 'Attention, voulez-vous forcer le changement d’horaire sur toute la semaine ?\n\nOK pour appliquer les changements.\nAnnuler pour revenir à la fenêtre.'
          : 'Attention, voulez-vous forcer le changement d’horaire ?\n\nOK pour appliquer les changements.\nAnnuler pour revenir à la fenêtre.');
        if (!ok) return;
      }
      saveCell({
        employeeId: editor.employeeId,
        day: editor.day,
        cell: { kind: 'empty', comment },
        applyToWeek: !!editor.applyToWeek,
        layer
      });
      return;
    }
    const shifts = [{ startTime: start1, endTime: end1 }];
    if (start2 && end2) {
      shifts.push({ startTime: start2, endTime: end2 });
    }
    saveCell({
      employeeId: editor.employeeId,
      day: editor.day,
      cell: { kind: 'shifts', shifts, comment },
      applyToWeek: !!editor.applyToWeek,
      layer
    }, { openNext: true });
  };

  const applyCode = (code) => {
    if (!editor) return;
    saveCell({
      employeeId: editor.employeeId,
      day: editor.day,
      cell: { kind: 'code', code, comment: dayCommentText({ comment: editor.comment }) },
      applyToWeek: !!editor.applyToWeek,
      layer
    });
  };

  const clearCell = () => {
    if (!editor) return;
    saveCell({
      employeeId: editor.employeeId,
      day: editor.day,
      cell: { kind: 'empty' },
      applyToWeek: !!editor.applyToWeek,
      layer
    });
  };

  const confirmAlerts = (actionLabel) => {
    const list = collectRowAlerts(week?.rows || displayedRows);
    if (!list.length) return true;
    const preview = list.slice(0, 8).map((item) => `${item.employeeName} (${item.day}) : ${item.message}`).join('\n');
    const extra = list.length > 8 ? `\n… et ${list.length - 8} autre(s)` : '';
    return window.confirm(
      `${list.length} alerte(s) sur ce planning.\n\n${preview}${extra}\n\n${actionLabel} quand même ?`
    );
  };

  const validate = async () => {
    if (!confirmAlerts('Valider')) return;
    try {
      const response = await api.post(`/staff-planning/week/${year}/${weekNumber}/validate`);
      applyWeekPayload(response.data);
      toast.success('Planning validé');
    } catch (error) {
      toast.error(error.response?.data?.error || 'Validation impossible');
    }
  };

  const send = async (options = {}) => {
    const urgent = !!options.urgent;
    const sendLayer = options.layer || layer;
    const employeeIds = Array.isArray(options.employeeIds) ? options.employeeIds.map(String) : [];
    const targeted = employeeIds.length > 0;
    if (sendLayer === 'forecast' && !urgent && !targeted && !confirmAlerts('Envoyer')) return;
    if (targeted) {
      const name = options.employeeName || 'ce salarié';
      if (!window.confirm(`Envoyer une notification à ${name} ?\nLe planning en cours a été modifié : merci d’en prendre connaissance.${formatTestModeSendNote(settings, displayedRows)}`)) {
        return;
      }
    } else if (sendLayer === 'forecast' && !urgent) {
      const exclusions = listPlanningSendExclusions(week?.rows || [], week?.acknowledgements || []);
      if (!window.confirm(`${formatPlanningSendConfirm(exclusions)}${formatTestModeSendNote(settings, week?.rows || [])}`)) return;
    } else if (sendLayer === 'actual') {
      const unsigned = listUnsignedActualEmployees(week?.actualRows || displayedRows, week?.actualSignatures || []);
      if (!unsigned.length) {
        toast.info('Tous les salariés ont déjà signé le planning réel');
        return;
      }
      const signedNames = (week?.actualSignatures || []).map((item) => item.employeeName).filter(Boolean);
      if (!window.confirm(`${formatActualReminderConfirm(signedNames)}${formatTestModeSendNote(settings, unsigned)}`)) return;
    } else {
      if (!window.confirm(`Le planning a été modifié : envoyer un e-mail à tous les salariés ?${formatTestModeSendNote(settings, displayedRows)}`)) return;
    }
    try {
      const response = await api.post(`/staff-planning/week/${year}/${weekNumber}/send`, {
        urgent: urgent || sendLayer === 'actual' || targeted,
        layer: sendLayer,
        employeeIds: targeted ? employeeIds : undefined
      });
      applyWeekPayload(response.data);
      setMenu(null);
      const results = response.data.results || [];
      const failed = results.filter((item) => !item.ok && !item.skipped);
      const skipped = response.data.skipped || [];
      if (targeted) {
        const result = results[0];
        if (result?.ok) {
          toast.success(`Notification envoyée à ${result.email || options.employeeName}${response.data.testMode ? ' (mode test)' : ''}`);
        } else {
          toast.error(result?.error
            ? `${options.employeeName || 'Salarié'} : ${result.error}`
            : 'Notification non envoyée');
        }
      } else if (failed.length) {
        toast.warn(`Envoyé à ${response.data.sent}/${response.data.total}. ${failed.length} sans e-mail ou en échec.`);
      } else {
        const skipNote = skipped.length ? ` Non envoyé : ${skipped.map((item) => item.employeeName).join(', ')}.` : '';
        const testNote = response.data.testMode ? ' Mode test.' : '';
        toast.success(sendLayer === 'actual'
          ? `Relance envoyée à ${response.data.sent} salarié(s).${skipNote}${testNote}`
          : `Planning envoyé à ${response.data.sent} salarié(s).${skipNote}${testNote}`);
      }
    } catch (error) {
      toast.error(error.response?.data?.error || 'Envoi impossible');
    }
  };

  const createActual = async () => {
    if (actualExists) {
      setLayer('actual');
      return;
    }
    if (!window.confirm('Créer le planning réel à partir du planning prévu ? Vous pourrez y reporter maladies, absences, retards et heures de récup.')) {
      return;
    }
    try {
      const response = await api.post(`/staff-planning/week/${year}/${weekNumber}/actual`);
      applyWeekPayload(response.data);
      setLayer('actual');
      toast.success('Planning réel créé — vous pouvez y reporter maladies, absences, retards et heures de récup');
    } catch (error) {
      const message = error.response?.data?.error || 'Création du planning réel impossible';
      toast.error(message);
    }
  };

  const openRecupModal = (row) => {
    if (!canEditRecup) return;
    const worked = rowPaidHours(row);
    const current = rowRecupHours(row);
    const suggested = suggestedRecupHours(row);
    setRecupModal({
      employeeId: row.employeeId,
      employeeName: row.employeeName,
      contractedHours: row.contractedHours,
      worked,
      cpHours: rowCpHours(row),
      suggested,
      hours: formatClockHours(current !== 0 ? current : suggested),
      comment: row.recupComment || ''
    });
  };

  const saveRecupModal = async () => {
    if (!recupModal) return;
    const hoursValue = parseClockHours(recupModal.hours);
    if (!Number.isFinite(hoursValue)) {
      toast.error('Indiquez les heures.minutes, ex. 00.26 pour 26 minutes (+ au compteur, − pour en retirer)');
      return;
    }
    setSaving(true);
    try {
      const response = await api.put(`/staff-planning/week/${year}/${weekNumber}/recup`, {
        employeeId: recupModal.employeeId,
        hours: hoursValue,
        comment: recupModal.comment || ''
      });
      applyWeekPayload(response.data);
      setRecupModal(null);
      toast.success('Heures de récup enregistrées');
    } catch (error) {
      toast.error(error.response?.data?.error || 'Enregistrement des heures de récup impossible');
    } finally {
      setSaving(false);
    }
  };

  const validateActual = async () => {
    if (!window.confirm(`Valider le planning réel ? Il ne sera plus modifiable. Un e-mail partira pour que chaque salarié le signe sur son téléphone.${formatTestModeSendNote(settings, week?.actualRows || displayedRows)}`)) {
      return;
    }
    try {
      const response = await api.post(`/staff-planning/week/${year}/${weekNumber}/actual/validate`);
      applyWeekPayload(response.data);
      const mailed = Number(response.data.mailed) || 0;
      toast.success(mailed
        ? `Planning réel validé — e-mail envoyé à ${mailed} salarié(s)${response.data.testMode ? ' (mode test)' : ''}`
        : 'Planning réel validé');
    } catch (error) {
      toast.error(error.response?.data?.error || 'Validation du planning réel impossible');
    }
  };

  const persistOrder = async (orderedIds, categories = {}) => {
    try {
      const response = await api.put('/staff-planning/reorder', { employeeOrder: orderedIds, categories });
      if (response.data.settings) setSettings(response.data.settings);
      await loadWeek(weekNumber, year);
    } catch (error) {
      toast.error(error.response?.data?.error || 'Impossible d’enregistrer l’ordre');
    }
  };

  const flatOrderedIds = () => groups.flatMap((group) => group.rows.map((row) => String(row.employeeId)));

  const moveRow = (employeeId, direction) => {
    const flat = flatOrderedIds();
    const index = flat.indexOf(String(employeeId));
    const next = index + direction;
    if (index < 0 || next < 0 || next >= flat.length) return;
    const copy = [...flat];
    const [item] = copy.splice(index, 1);
    copy.splice(next, 0, item);
    persistOrder(copy);
  };

  const onDropRow = (targetId, targetCategory) => {
    if (!dragId || String(dragId) === String(targetId)) return;
    const flat = flatOrderedIds();
    const from = flat.indexOf(String(dragId));
    const to = flat.indexOf(String(targetId));
    if (from < 0 || to < 0) return;
    const copy = [...flat];
    const [item] = copy.splice(from, 1);
    copy.splice(to, 0, item);
    const source = displayedRows.find((row) => String(row.employeeId) === String(dragId));
    const categories = {};
    if (source && source.employeeCategory !== targetCategory) {
      categories[String(dragId)] = targetCategory;
    }
    setDragId(null);
    persistOrder(copy, categories);
  };

  const copyRows = async (direction, employeeIds) => {
    if (!canEdit) return;
    if (!employeeIds?.length) {
      toast.error('Sélectionnez au moins un salarié');
      return;
    }
    const label = direction === 'to-next'
      ? `Copier vers la semaine ${nextWeek.weekNumber} (sans CFA) ?`
      : `Importer la semaine ${prevWeek.weekNumber} vers la semaine ${weekNumber} (sans CFA) ?`;
    if (!window.confirm(label)) return;
    setSaving(true);
    try {
      const response = await api.post(`/staff-planning/week/${year}/${weekNumber}/copy`, {
        direction,
        employeeIds
      });
      applyWeekPayload(response.data);
      setMenu(null);
      setTeamModal(false);
      const skipped = response.data.skippedCfa ? ` ${response.data.skippedCfa} jour(s) CFA conservés.` : '';
      toast.success(direction === 'to-next'
        ? `Semaine ${response.data.targetWeek} mise à jour.${skipped}`
        : `Planning importé depuis la semaine ${prevWeek.weekNumber}.${skipped}`);
    } catch (error) {
      toast.error(error.response?.data?.error || 'Copie impossible');
    } finally {
      setSaving(false);
    }
  };

  const openEmployeeMenu = (event, row) => {
    event.preventDefault();
    event.stopPropagation();
    const liveNote = String(
      row.planningNote
      || (week?.rows || []).find((item) => String(item.employeeId) === String(row.employeeId))?.planningNote
      || ''
    ).trim();
    setMenu({
      type: 'employee',
      employeeId: row.employeeId,
      employeeName: row.employeeName,
      planningNote: liveNote,
      swapOpen: false,
      x: Math.min(event.clientX, window.innerWidth - 280),
      y: Math.min(event.clientY, window.innerHeight - 480)
    });
  };

  const openNote = (employeeId, employeeName, planningNote = '') => {
    setMenu(null);
    setNoteModal({ employeeId, employeeName, note: planningNote });
  };

  const saveNoteModal = async () => {
    if (!canEdit || !noteModal) return;
    setSaving(true);
    try {
      const response = await api.put(`/staff-planning/employee/${noteModal.employeeId}/note`, {
        note: noteModal.note
      });
      const planningNote = response.data.planningNote || '';
      const stamp = (rows) => (rows || []).map((row) => (
        String(row.employeeId) === String(noteModal.employeeId)
          ? { ...row, planningNote }
          : row
      ));
      setWeek((current) => current && ({
        ...current,
        rows: stamp(current.rows),
        actualRows: stamp(current.actualRows)
      }));
      setNoteModal(null);
      toast.success(planningNote ? 'Note enregistrée' : 'Note effacée');
    } catch (error) {
      toast.error(error.response?.data?.error || 'Impossible d\'enregistrer la note');
    } finally {
      setSaving(false);
    }
  };

  const openTeamModal = (event) => {
    if (!canEdit) return;
    event.preventDefault();
    setMenu(null);
    setTeamSelected(employeeOptions.map((row) => String(row.employeeId)));
    setTeamModal(true);
  };

  const swapWith = async (other) => {
    if (!canEdit || !menu || !other) return;
    if (!window.confirm(
      `Intervertir ${menu.employeeName} et ${other.employeeName} sur la semaine ${weekNumber} ?\nLes jours CFA restent en place.`
    )) return;
    setSaving(true);
    try {
      const response = await api.post(`/staff-planning/week/${year}/${weekNumber}/swap`, {
        employeeIdA: menu.employeeId,
        employeeIdB: other.employeeId,
        layer
      });
      applyWeekPayload(response.data);
      setMenu(null);
      const skipped = response.data.skippedCfa ? ` ${response.data.skippedCfa} jour(s) CFA conservés.` : '';
      toast.success(`Semaines interverties.${skipped}`);
    } catch (error) {
      toast.error(error.response?.data?.error || 'Permutation impossible');
    } finally {
      setSaving(false);
    }
  };

  const openStats = async (employeeId, employeeName) => {
    setMenu(null);
    setStatsModal({ employeeId, employeeName, loading: true, stats: null, error: null });
    try {
      const response = await api.get(`/staff-planning/stats/${employeeId}`, { params: { year } });
      setStatsModal({
        employeeId,
        employeeName: response.data.employeeName || employeeName,
        loading: false,
        stats: response.data.stats,
        year: response.data.year,
        error: null
      });
    } catch (error) {
      setStatsModal({
        employeeId,
        employeeName,
        loading: false,
        stats: null,
        year,
        error: error.response?.data?.error || 'Statistiques indisponibles'
      });
    }
  };

  const toggleTeamEmployee = (employeeId) => {
    const id = String(employeeId);
    setTeamSelected((currentSelection) => (
      currentSelection.includes(id)
        ? currentSelection.filter((item) => item !== id)
        : [...currentSelection, id]
    ));
  };

  const printPlanning = () => {
    const html = buildShopPrintHtml({
      weekNumber,
      dates,
      rows: flattenGroupedPlanningRows(groups),
      holidayDates: week?.holidayDates || [],
      settings,
      closingTime,
      title: layer === 'actual'
        ? 'Planning réel'
        : (viewingSnapshot
          ? `Planning prévu — version du ${formatSnapshotOption(viewingSnapshot)}`
          : 'Planning')
    });
    if (!openPrintHtml(html)) {
      toast.error('Autorisez les fenêtres pop-up pour imprimer le planning magasin.');
    }
  };

  const statusLabel = layer === 'actual'
    ? (week?.actualStatus === 'validated' ? 'Planning réel validé' : (actualExists ? 'Planning réel (modifiable)' : 'Pas encore de planning réel'))
    : week?.status === 'sent'
      ? `Envoyé${week.sendCount > 1 ? ` (${week.sendCount} fois)` : ''}`
      : week?.status === 'validated'
        ? 'Validé'
        : 'Brouillon';

  return (
    <div className="staff-planning">
      {settings?.testMode && (
        <div className="sp-test-banner no-print">
          Mode test activé — mails et notifications uniquement pour les salariés cochés dans Paramètres.
          {formatTestModeSendNote(settings, displayedRows).replace(/^\s*MODE TEST : /, ' ')}
        </div>
      )}
      <div className="sp-toolbar no-print">
        <div>
          <h2>Planning</h2>
          <p className="sp-sub">
            Semaine {weekNumber} — {formatDayRange(dates)}
            {settings?.sundayOpen === false ? ' · Dimanche fermé' : ''}
          </p>
        </div>
        <div className="sp-week-nav">
          <button type="button" className="btn btn-secondary" onClick={() => goWeek(-1)}>◀</button>
          <label>
            Semaine
            <input
              className="form-control"
              type="number"
              min="1"
              max="53"
              value={weekNumber}
              onChange={(e) => setWeekNumber(Number(e.target.value) || weekNumber)}
            />
          </label>
          <label>
            Année
            <input
              className="form-control"
              type="number"
              min="2020"
              max="2100"
              value={year}
              onChange={(e) => setYear(Number(e.target.value) || year)}
            />
          </label>
          <button type="button" className="btn btn-secondary" onClick={() => goWeek(1)}>▶</button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              const now = getISOWeekInfo();
              setWeekNumber(now.weekNumber);
              setYear(now.year);
            }}
          >
            Semaine en cours
          </button>
        </div>
      </div>

      <div className="sp-actions no-print">
        <span className={`sp-status sp-status-${layer === 'actual' ? (week?.actualStatus || 'none') : (week?.status || 'draft')}`}>{statusLabel}</span>
        {weekFinished && layer === 'forecast' && (
          <span className="sp-status sp-status-alert">Semaine terminée — planning prévu verrouillé</span>
        )}
        {layerAlerts.length > 0 && layer === 'forecast' && (
          <span className="sp-status sp-status-alert">{layerAlerts.length} alerte(s) — confirmation à l’envoi</span>
        )}
        <button type="button" className={`btn ${layer === 'forecast' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setLayer('forecast')}>Planning prévu</button>
        <button
          type="button"
          className={`btn ${layer === 'actual' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => {
            setViewingSnapshot(null);
            setLayer('actual');
            if (!loading && !actualExists && isAdmin()) createActual();
          }}
        >
          Planning réel
        </button>
        {isAdmin() && layer === 'forecast' && (
          <>
            <button type="button" className="btn btn-primary" onClick={() => send()} disabled={weekFinished && (week?.sendCount || 0) === 0}>
              {(week?.sendCount || 0) > 0 ? 'Renvoyer aux salariés' : 'Envoyer aux salariés'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={validate} disabled={weekFinished}>Valider le planning</button>
          </>
        )}
        {isAdmin() && layer === 'actual' && actualExists && actualLocked && (
          <button type="button" className="btn btn-primary" onClick={() => send({ layer: 'actual' })}>
            Relance signature
          </button>
        )}
        {isAdmin() && !actualExists && (
          <button type="button" className="btn btn-secondary" onClick={createActual}>Créer le planning réel</button>
        )}
        {isAdmin() && layer === 'actual' && actualExists && !actualLocked && (
          <button type="button" className="btn btn-primary" onClick={validateActual}>Valider le planning réel</button>
        )}
        <button type="button" className="btn btn-secondary" onClick={printPlanning}>Imprimer (affichage magasin)</button>
        {(week?.acknowledgements || []).some((item) => !item.stale) && (
          <span className="sp-status">{(week.acknowledgements || []).filter((item) => !item.stale).length} prise(s) de connaissance</span>
        )}
        {(week?.actualSignatures || []).length > 0 && (
          <span className="sp-status sp-status-signed">{(week.actualSignatures || []).length} signature(s) réel</span>
        )}
      </div>
      {isAdmin() && layer === 'forecast' && (
        <div className="sp-history-bar no-print">
          <div className="sp-history-bar-head">
            <strong>Historique du prévu</strong>
            <span>
              {(week?.forecastSnapshots || []).length === 0
                ? 'Aucune version datée pour l’instant. Elle apparaît après une modification du planning déjà validé ou envoyé. Les salariés voient uniquement la version actuelle.'
                : 'Cliquez une date pour revoir le planning de ce moment. Les salariés voient uniquement la version actuelle.'}
            </span>
          </div>
          <div className="sp-history-chips">
            <button
              type="button"
              className={`sp-history-chip ${!viewingSnapshot ? 'is-active' : ''}`}
              onClick={() => openSnapshot('')}
            >
              Actuelle (salariés)
            </button>
            {(week?.forecastSnapshots || []).map((item) => (
              <button
                key={item.id}
                type="button"
                className={`sp-history-chip ${viewingSnapshot?.id === item.id ? 'is-active' : ''}`}
                disabled={loadingSnapshot}
                onClick={() => openSnapshot(item.id)}
              >
                {formatSnapshotOption(item)}
              </button>
            ))}
          </div>
        </div>
      )}
      {viewingHistory && (
        <div className="sp-history-banner no-print" role="status">
          Consultation de la version du {formatSnapshotOption(viewingSnapshot)}. Les salariés voient uniquement la version actuelle.
          <button type="button" className="btn btn-secondary" onClick={() => openSnapshot('')}>Revenir à la version actuelle</button>
        </div>
      )}

      <div className="sp-legend no-print">
        <span className="sp-legend-item sp-legend-prev">Repos de la semaine {prevWeek.weekNumber}</span>
        <span className="sp-legend-item sp-legend-six">7e jour consécutif sans repos (max. 6 jours de travail)</span>
        <span className="sp-legend-item sp-legend-ack">Prise de connaissance (prévu)</span>
        <span className="sp-legend-item sp-legend-signed">Planning réel signé</span>
        <span className="sp-legend-item sp-legend-imperative">Impératif salarié (repos ou plage à ne pas proposer)</span>
      </div>

      <div className="sp-print-header">
        <h1>Planning semaine {weekNumber} — {formatDayRange(dates)}{viewingHistory ? ` — ${formatSnapshotOption(viewingSnapshot)}` : ''}</h1>
      </div>

      {loading ? (
        <p className="no-print">Chargement du planning…</p>
      ) : layer === 'actual' && !actualExists ? (
        <p className="no-print">Pas encore de planning réel. Créez-le en copie du planning prévu pour y reporter les absences, maladies et retards.</p>
      ) : (
        <div className="sp-table-wrap">
          <table className="sp-grid">
            <thead>
              <tr>
                <th
                  className={canEdit ? 'sp-th-employee sp-th-employee-menu' : 'sp-th-employee'}
                  onClick={openTeamModal}
                  title={canEdit ? 'Importer ou copier le planning de l’équipe' : undefined}
                >
                  Salarié
                  {canEdit && <small className="sp-th-hint">équipe · glisser pour ranger</small>}
                </th>
                {DAYS.map((day, index) => {
                  const iso = dates[index]?.date;
                  const isHoliday = iso ? holidaySet.has(iso) : false;
                  const holidayName = iso ? holidayLabels[iso] : '';
                  return (
                    <th key={day} className={isHoliday ? 'sp-th-holiday' : undefined}>
                      <div className="sp-day-head">
                        <span>{day} {formatShortDate(iso)}</span>
                        {canEdit && layer === 'forecast' && canEditDay(iso) ? (
                          <label className="sp-ferie-check" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={isHoliday}
                              disabled={saving}
                              onChange={(e) => toggleHoliday(iso, e.target.checked)}
                            />
                            Férié{holidayName ? ` — ${holidayName}` : ''}
                          </label>
                        ) : (
                          isHoliday && <span className="sp-ferie-tag">Férié{holidayName ? ` — ${holidayName}` : ''}</span>
                        )}
                      </div>
                    </th>
                  );
                })}
                <th title={canEditRecup ? 'Cliquer la case d’un salarié pour affecter le compteur d’heures' : undefined}>
                  Semaine
                  {canEditRecup && <small className="sp-th-hint">compteur si ≠ contrat</small>}
                </th>
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <React.Fragment key={group.id}>
                  <tr className="sp-group-row">
                    <td colSpan={9}>{group.label}</td>
                  </tr>
                  {group.rows.map((row) => {
                    const mine = String(row.employeeId) === String(myEmployeeId);
                    const month = counters.find((item) => String(item.employeeId) === String(row.employeeId));
                    const hints = hintsByEmployee.get(String(row.employeeId));
                    const ack = (week?.acknowledgements || []).find((item) => String(item.employeeId) === String(row.employeeId));
                    const signed = (week?.actualSignatures || []).find((item) => String(item.employeeId) === String(row.employeeId));
                    const ackCurrent = ack && !ack.stale;
                    const changeNotified = isChangeNotified(ack);
                    const nameStatus = signed ? 'sp-name-signed' : (ackCurrent ? 'sp-name-ack' : (ack?.stale ? 'sp-name-stale' : ''));
                    const recup = rowRecupHours(row);
                    const posteHours = rowPaidHours(row);
                    const weekTotal = rowWeekHours(row, true);
                    const nameTitle = signed
                      ? `Planning réel signé le ${new Date(signed.signedAt).toLocaleString('fr-FR')}`
                      : (ackCurrent
                        ? `Prise de connaissance le ${new Date(ack.acknowledgedAt).toLocaleString('fr-FR')}`
                        : (changeNotified
                          ? `Notification envoyée le ${new Date(ack.changeNotifiedAt).toLocaleString('fr-FR')}`
                          : (ack?.stale
                            ? 'Planning modifié depuis la prise de connaissance'
                            : 'Menu du salarié — glisser pour ranger')));
                    return (
                      <tr
                        key={row.employeeId}
                        className={mine ? 'sp-row-mine' : undefined}
                        draggable={canEdit}
                        onDragStart={() => setDragId(String(row.employeeId))}
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={() => onDropRow(row.employeeId, group.id)}
                      >
                        <td
                          className={`sp-name sp-name-menu ${nameStatus}`}
                          onClick={(event) => openEmployeeMenu(event, row)}
                          onContextMenu={(event) => openEmployeeMenu(event, row)}
                          title={nameTitle}
                        >
                          {canEdit && (
                            <span className="sp-move">
                              <button type="button" className="sp-move-btn" onClick={(e) => { e.stopPropagation(); moveRow(row.employeeId, -1); }}>▲</button>
                              <button type="button" className="sp-move-btn" onClick={(e) => { e.stopPropagation(); moveRow(row.employeeId, 1); }}>▼</button>
                            </span>
                          )}
                          <strong>
                            {row.employeeName}
                            {row.isMinor && (
                              <span className="sp-minor-tag no-print" title="Salarié mineur : maximum 8h par jour">Mineur · 8h</span>
                            )}
                            {String(row.planningNote || '').trim() && (
                              <span className="sp-name-note no-print" title={row.planningNote}>Note</span>
                            )}
                          </strong>
                          <small>{row.contractedHours}h</small>
                          <small
                            className={`sp-recup-balance ${
                              Number(row.recupBalance) > 0
                                ? 'sp-recup-pos'
                                : Number(row.recupBalance) < 0
                                  ? 'sp-recup-neg'
                                  : 'sp-recup-zero'
                            }`}
                            title="Cumul des heures de récup"
                          >
                            Récup {formatRecupBalance(row.recupBalance)}
                          </small>
                          {isAdmin() && layer === 'forecast' && ack?.stale && !changeNotified && (
                            <button
                              type="button"
                              className="sp-notify-btn"
                              onClick={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                send({
                                  employeeIds: [String(row.employeeId)],
                                  employeeName: row.employeeName,
                                  layer: 'forecast'
                                });
                              }}
                            >
                              Envoyer notification
                            </button>
                          )}
                          {layer === 'forecast' && changeNotified && (
                            <span className="sp-notify-done">
                              Notification envoyée
                              {ack.changeNotifiedAt
                                ? ` le ${new Date(ack.changeNotifiedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`
                                : ''}
                            </span>
                          )}
                        </td>
                        {DAYS.map((dayName) => {
                          const day = (row.days || []).find((item) => item.day === dayName);
                          const label = cellLabel(day);
                          const holiday = !!(day?.isHoliday || (day?.date && holidaySet.has(day.date)));
                          const prevRest = hints?.prevRestWeekdays?.has(dayName);
                          const sixthLimit = day?.date && hints?.seventhDates?.has(day.date);
                          const locked = !canEditDay(day?.date);
                          const imperativeLabel = formatPlanningImperative(day?.planningImperatives);
                          const hintClass = `${prevRest ? ' sp-cell-prev-rest' : ''}${sixthLimit ? ' sp-cell-six-day' : ''}${locked ? ' sp-cell-locked' : ''}${imperativeLabel ? ' sp-cell-imperative-day' : ''}`;
                          const hintTitle = [
                            prevRest ? `Repos en semaine ${prevWeek.weekNumber}` : '',
                            sixthLimit ? '7e jour consécutif sans repos' : '',
                            locked ? 'Jour verrouillé' : '',
                            day?.trainingKind === 'examen' ? "Période d'examen" : '',
                            day?.trainingKind === 'insitu' ? 'In Situ Learning' : '',
                            formatPlanningImperativeTitle(day?.planningImperatives),
                            dayCommentText(day),
                            ...(day?.alerts || []).map((item) => item.message)
                          ].filter(Boolean).join(' · ');
                          const pauseLine = pauseLineForDay(day, settings);
                          const dayComment = dayCommentText(day);
                          return (
                            <td
                              key={dayName}
                              className={`sp-cell ${cellClass({ ...day, isHoliday: holiday })}${hintClass} ${canEdit && !locked ? 'sp-cell-edit' : ''}`}
                              onClick={() => openEditor(row, dayName)}
                              title={hintTitle || undefined}
                            >
                              <div className="sp-cell-label">{label || '—'}</div>
                              {dayDisplayHours(day, row.contractedHours) > 0 && (
                                <div className="sp-cell-hours">{formatHours(dayDisplayHours(day, row.contractedHours))}</div>
                              )}
                              {holidayMajorationHours(day) > 0 && (
                                <div className="sp-cell-holiday-hint">majoré +{formatHours(holidayMajorationHours(day))}</div>
                              )}
                              {holiday && holidayMajorationHours(day) <= 0 && (
                                <div className="sp-cell-holiday-hint">Férié</div>
                              )}
                              {imperativeLabel && (
                                <div className="sp-cell-imperative">{imperativeLabel}</div>
                              )}
                              {dayComment && (
                                <div className="sp-cell-comment">{dayComment}</div>
                              )}
                              {day?.alerts?.length > 0 && <div className="sp-cell-flag">!</div>}
                              {pauseLine && (
                                <div className={`sp-pause-line${pauseLine === 'sans pause' ? ' sp-pause-none' : ''}`}>
                                  {pauseLine}
                                </div>
                              )}
                            </td>
                          );
                        })}
                        <td
                          className={`sp-total${hoursMatchContract(row, true) ? ' sp-total-match' : ''}${canEditRecup ? ' sp-total-recup' : ''}`}
                          onClick={() => openRecupModal(row)}
                          title={canEditRecup ? 'Cliquer pour affecter des heures au compteur' : undefined}
                        >
                          <strong>{formatHours(weekTotal)}</strong>
                          <small>/ {formatHours(row.contractedHours)}</small>
                          {recup !== 0 && <small>Poste {formatHours(posteHours)}</small>}
                          {rowCpHours(row) > 0 && <small>CP {formatHours(rowCpHours(row))}</small>}
                          {recup !== 0 && (
                            <small className={recup > 0 ? 'sp-recup-pos' : 'sp-recup-neg'}>
                              {formatCounterAdjustment(recup)}
                            </small>
                          )}
                          {row.weeklyOt25 > 0 && <small>HS 25% {formatHours(row.weeklyOt25)}</small>}
                          {row.weeklyOt50 > 0 && <small>HS 50% {formatHours(row.weeklyOt50)}</small>}
                          {row.weeklyHolidayHours > 0 && <small>Férié {formatHours(row.weeklyHolidayHours)}</small>}
                          {row.weeklySickDays > 0 && <small>Maladie {row.weeklySickDays} j</small>}
                          {month?.sickDays > 0 && <small>Mal. {monthLabel}: {month.sickDays} j</small>}
                        </td>
                      </tr>
                    );
                  })}
                  {group.id === 'vente' && group.rows.length > 0 && (() => {
                    const staffing = categoryDayStaffing(group.rows, { closeClock: closingTime });
                    return (
                      <tr className="sp-staffing-row">
                        <td className="sp-staffing-label" title="Nombre de vendeurs présents en magasin / volume horaire de présence (hors CFA)">
                          Effectif / heures
                        </td>
                        {staffing.days.map((item) => (
                          <td
                            key={item.day}
                            className={`sp-staffing-cell ${item.covered ? 'sp-staffing-ok' : 'sp-staffing-bad'}`}
                            title={staffingCoverageTitle(item, closingTime)}
                          >
                            {formatStaffingCell(item.count, item.hours)}
                          </td>
                        ))}
                        <td className="sp-staffing-cell" title="Volume horaire de présence en magasin sur la semaine (hors CFA)">
                          {formatHours(staffing.weekHours)}
                        </td>
                      </tr>
                    );
                  })()}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {layerAlerts.length > 0 && (
        <div className="sp-alerts no-print">
          <h3>Alertes de la semaine</h3>
          <ul>
            {layerAlerts.map((alert, index) => (
              <li
                key={`${alert.employeeName}-${alert.day}-${index}`}
                className={alert.type === 'minor_max_day' ? 'sp-alert-minor' : undefined}
              >
                <strong>{alert.employeeName}</strong> — {alert.day} : {alert.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {menu && (
        <div
          className="sp-ctx no-print"
          style={{ left: menu.x, top: menu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <p className="sp-ctx-title">{menu.employeeName}</p>
          {previewPlanningNote(menu.planningNote) && (
            <p className="sp-ctx-note">{previewPlanningNote(menu.planningNote)}</p>
          )}
          {(() => {
            const ack = (week?.acknowledgements || []).find((item) => String(item.employeeId) === String(menu.employeeId));
            const signed = (week?.actualSignatures || []).find((item) => String(item.employeeId) === String(menu.employeeId));
            return (
              <>
                {ack && (
                  <p className="sp-ctx-meta">
                    {isChangeNotified(ack)
                      ? 'Notification envoyée'
                      : (ack.stale ? 'Planning modifié depuis la prise de connaissance' : 'Prise de connaissance')}
                    {isChangeNotified(ack) && ack.changeNotifiedAt
                      ? ` — ${new Date(ack.changeNotifiedAt).toLocaleString('fr-FR')}`
                      : (ack.acknowledgedAt ? ` — ${new Date(ack.acknowledgedAt).toLocaleString('fr-FR')}` : '')}
                  </p>
                )}
                {signed && (
                  <div className="sp-ctx-sign">
                    <p className="sp-ctx-meta">
                      Planning réel signé
                      {signed.signedAt ? ` — ${new Date(signed.signedAt).toLocaleString('fr-FR')}` : ''}
                    </p>
                    {signed.snapshot ? (
                      <p className="sp-ctx-meta">
                        Semaine signée : {formatHours(signed.snapshot.weeklyAccountantHours || signed.snapshot.weeklyPaidHours)} / {formatHours(signed.snapshot.contractedHours)}
                        {Number(signed.snapshot.recupHours)
                          ? ` · récup ${Number(signed.snapshot.recupHours) > 0 ? '+' : ''}${formatHours(signed.snapshot.recupHours)}`
                          : ''}
                      </p>
                    ) : null}
                    {signed.signatureDataUrl ? (
                      <img src={signed.signatureDataUrl} alt={`Signature ${menu.employeeName}`} className="sp-ctx-sign-img" />
                    ) : null}
                  </div>
                )}
              </>
            );
          })()}
          {isAdmin() && layer === 'forecast' && (week?.acknowledgements || []).some((item) => String(item.employeeId) === String(menu.employeeId) && item.stale && !item.changeNotifiedAt) && (
            <button
              type="button"
              onClick={() => send({
                employeeIds: [String(menu.employeeId)],
                employeeName: menu.employeeName,
                layer: 'forecast'
              })}
            >
              Envoyer notification
            </button>
          )}
          {canEdit && (
            <>
              <button type="button" onClick={() => copyRows('from-prev', [String(menu.employeeId)])}>
                Importer la semaine {prevWeek.weekNumber} → {weekNumber}
              </button>
              <button type="button" onClick={() => copyRows('to-next', [String(menu.employeeId)])}>
                Copier vers la semaine {nextWeek.weekNumber}
              </button>
              <button
                type="button"
                onClick={() => setMenu((current) => current && ({ ...current, swapOpen: !current.swapOpen }))}
              >
                Intervertir avec…
              </button>
              {menu.swapOpen && (
                <div className="sp-ctx-swap">
                  {displayedRows.filter((row) => String(row.employeeId) !== String(menu.employeeId)).length === 0
                    ? <p className="sp-ctx-empty">Aucun autre salarié</p>
                    : displayedRows
                      .filter((row) => String(row.employeeId) !== String(menu.employeeId))
                      .map((row) => (
                        <button
                          key={String(row.employeeId)}
                          type="button"
                          disabled={saving}
                          onClick={() => swapWith(row)}
                        >
                          {row.employeeName}
                        </button>
                      ))}
                </div>
              )}
            </>
          )}
          <button type="button" onClick={() => openStats(menu.employeeId, menu.employeeName)}>
            Statistiques
          </button>
          <button type="button" onClick={() => openNote(menu.employeeId, menu.employeeName, menu.planningNote)}>
            Note
          </button>
        </div>
      )}

      {teamModal && (
        <div className="sp-modal-backdrop no-print" onClick={() => !saving && setTeamModal(false)}>
          <div className="sp-modal sp-modal-wide" onClick={(e) => e.stopPropagation()}>
            <h3>Planning de l’équipe</h3>
            <p className="sp-modal-help">
              Les jours CFA ne sont ni importés, ni exportés, ni écrasés.
            </p>
            <div className="sp-team-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setTeamSelected(employeeOptions.map((row) => String(row.employeeId)))}
              >
                Tous
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setTeamSelected([])}>
                Aucun
              </button>
            </div>
            <div className="sp-team-list">
              {employeeOptions.map((row) => {
                const id = String(row.employeeId);
                return (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={teamSelected.includes(id)}
                      onChange={() => toggleTeamEmployee(id)}
                    />
                    {row.employeeName}
                  </label>
                );
              })}
            </div>
            <div className="sp-modal-actions sp-modal-actions-split">
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving}
                onClick={() => copyRows('from-prev', teamSelected)}
              >
                Importer S{prevWeek.weekNumber} → S{weekNumber}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving}
                onClick={() => copyRows('to-next', teamSelected)}
              >
                Copier S{weekNumber} → S{nextWeek.weekNumber}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setTeamModal(false)} disabled={saving}>
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {noteModal && (
        <div className="sp-modal-backdrop no-print" onClick={() => !saving && setNoteModal(null)}>
          <div className="sp-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Note — {noteModal.employeeName}</h3>
            <p className="sp-modal-help">
              Informations visibles dans le menu du salarié, sur toutes les semaines.
            </p>
            <label className="sp-note-field">
              Note
              <textarea
                className="form-control"
                rows={6}
                maxLength={2000}
                value={noteModal.note}
                readOnly={!canEdit}
                onChange={(e) => setNoteModal((current) => current && ({ ...current, note: e.target.value }))}
                placeholder="Ex. : préfère les matinées, ne pas proposer le mercredi soir…"
              />
            </label>
            <div className="sp-modal-actions">
              {canEdit && (
                <button type="button" className="btn btn-primary" onClick={saveNoteModal} disabled={saving}>
                  Enregistrer
                </button>
              )}
              <button type="button" className="btn btn-secondary" onClick={() => setNoteModal(null)} disabled={saving}>
                {canEdit ? 'Annuler' : 'Fermer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {statsModal && (
        <div className="sp-modal-backdrop no-print" onClick={() => setStatsModal(null)}>
          <div className="sp-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Statistiques — {statsModal.employeeName}</h3>
            <p className="sp-modal-help">Année {statsModal.year || year}</p>
            {statsModal.loading && <p>Chargement…</p>}
            {statsModal.error && <p className="sp-stats-error">{statsModal.error}</p>}
            {statsModal.stats && (
              <table className="sp-stats-table">
                <tbody>
                  <tr>
                    <th>Dimanche</th>
                    <td>{statsModal.stats.sunday.rest} repos / {statsModal.stats.sunday.worked} travaillé(s)</td>
                  </tr>
                  <tr>
                    <th>Samedi</th>
                    <td>{statsModal.stats.saturday.rest} repos / {statsModal.stats.saturday.worked} travaillé(s)</td>
                  </tr>
                  <tr>
                    <th>Jours fériés</th>
                    <td>{statsModal.stats.holiday.rest} repos / {statsModal.stats.holiday.worked} travaillé(s)</td>
                  </tr>
                  <tr>
                    <th>Maladie</th>
                    <td>{statsModal.stats.sickDays} jour(s)</td>
                  </tr>
                  <tr>
                    <th>Absences</th>
                    <td>{statsModal.stats.absences} jour(s)</td>
                  </tr>
                </tbody>
              </table>
            )}
            <div className="sp-modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setStatsModal(null)}>Fermer</button>
            </div>
          </div>
        </div>
      )}

      {recupModal && (() => {
        const recupValue = parseClockHours(recupModal.hours);
        const recupOk = Number.isFinite(recupValue);
        const workedMins = Math.round(Number(recupModal.worked) * 60);
        const recupMins = recupOk ? Math.round(recupValue * 60) : 0;
        const cpMins = Math.round(Number(recupModal.cpHours || 0) * 60);
        const accountant = (workedMins - recupMins) / 60;
        const weekDone = (workedMins - recupMins + cpMins) / 60;
        const ot = overtimeFromPaid(accountant, settings);
        const suggested = Number(recupModal.suggested) || 0;
        return (
          <div className="sp-modal-backdrop no-print" onClick={() => !saving && setRecupModal(null)}>
            <div className="sp-modal" onClick={(e) => e.stopPropagation()}>
              <h3>Compteur d’heures — {recupModal.employeeName}</h3>
              <p className="sp-modal-help">
                Semaine {weekNumber} · {formatHours(recupModal.worked)} en poste / contrat {formatHours(recupModal.contractedHours)}.
                Un + met des heures au compteur (semaine trop longue). Un − retire du compteur pour compléter la semaine.
              </p>
              <label className="sp-recup-field">
                Volume affecté au compteur
                <input
                  className="form-control"
                  type="text"
                  inputMode="decimal"
                  placeholder="-05.00"
                  value={recupModal.hours}
                  onChange={(e) => setRecupModal((current) => ({ ...current, hours: e.target.value }))}
                />
                <span className="sp-recup-hint">Saisir 00.26 pour 26 minutes (heures.minutes). Exemple : −05.00 pour 5h de déduction.</span>
                {suggested !== 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setRecupModal((current) => ({ ...current, hours: formatClockHours(suggested) }))}
                  >
                    Compléter le contrat ({formatCounterAdjustment(suggested)})
                  </button>
                )}
              </label>
              <label className="sp-recup-field">
                Justificatif
                <textarea
                  className="form-control"
                  rows={2}
                  value={recupModal.comment}
                  onChange={(e) => setRecupModal((current) => ({ ...current, comment: e.target.value }))}
                  placeholder="Heures en plus, ou déduction du compteur"
                />
              </label>
              <div className="sp-recup-preview">
                <p>Poste : <strong>{formatHours(recupModal.worked)}</strong></p>
                {Number(recupModal.cpHours) > 0 && (
                  <p>CP : <strong>{formatHours(recupModal.cpHours)}</strong></p>
                )}
                <p>Compteur : <strong>{recupOk ? formatCounterAdjustment(recupValue) || '0h' : 'saisie invalide'}</strong></p>
                <p>Semaine effectuée : <strong>{recupOk ? `${formatHours(weekDone)} / ${formatHours(recupModal.contractedHours)}` : '—'}</strong></p>
                <p>HS 25% : <strong>{recupOk ? formatHours(ot.ot25) : '—'}</strong>{recupOk && ot.ot50 > 0 ? ` · HS 50% ${formatHours(ot.ot50)}` : ''}</p>
              </div>
              <div className="sp-modal-actions">
                <button type="button" className="btn btn-primary" onClick={saveRecupModal} disabled={saving}>
                  Enregistrer
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setRecupModal(null)} disabled={saving}>
                  Annuler
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {editor && (
        <div className="sp-modal-backdrop" onClick={() => !saving && setEditor(null)}>
          <form
            className="sp-modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (!saving) submitEditor();
            }}
          >
            <h3>{editor.employeeName} — {editor.day} {formatShortDate(editor.date)}</h3>
            {editor.currentLabel ? (
              <p className="sp-modal-help">Horaire actuel : {editor.currentLabel}</p>
            ) : null}
            {formatPlanningImperative(editor.planningImperatives) && (
              <div className="sp-imperative-banner">
                <strong>{formatPlanningImperative(editor.planningImperatives)}</strong>
                <span>{formatPlanningImperativeTitle(editor.planningImperatives)}</span>
              </div>
            )}
            <div className="sp-shift-fields">
              <div className="sp-shift-block">
                <span className="sp-shift-caption">Créneau 1</span>
                <div className="sp-time-row">
                  <TimePair
                    emptyOk
                    hourRef={startHourRef}
                    value={editor.start1}
                    hourLabel="Heure de début"
                    minuteLabel="Minutes de début"
                    onChange={(start1) => setEditor((p) => ({ ...p, start1 }))}
                  />
                  <span className="sp-time-arrow" aria-hidden="true">→</span>
                  <TimePair
                    emptyOk
                    value={editor.end1}
                    hourLabel="Heure de fin"
                    minuteLabel="Minutes de fin"
                    onChange={(end1) => setEditor((p) => ({ ...p, end1 }))}
                  />
                </div>
              </div>
              <div className="sp-shift-block">
                <span className="sp-shift-caption">Créneau 2 (optionnel, coupure)</span>
                <div className="sp-time-row">
                  <TimePair
                    emptyOk
                    skipTab
                    value={editor.start2}
                    hourLabel="Heure de début coupure"
                    minuteLabel="Minutes de début coupure"
                    onChange={(start2) => setEditor((p) => ({ ...p, start2 }))}
                  />
                  <span className="sp-time-arrow" aria-hidden="true">→</span>
                  <TimePair
                    emptyOk
                    skipTab
                    value={editor.end2}
                    hourLabel="Heure de fin coupure"
                    minuteLabel="Minutes de fin coupure"
                    onChange={(end2) => setEditor((p) => ({ ...p, end2 }))}
                  />
                </div>
              </div>
            </div>
            <label className="sp-apply-week">
              <input
                type="checkbox"
                tabIndex={-1}
                checked={!!editor.applyToWeek}
                onChange={(e) => setEditor((p) => ({ ...p, applyToWeek: e.target.checked }))}
              />
              Appliquer pour toute la semaine
            </label>
            <p className="sp-modal-help">
              Si aucun mot-code n’est choisi, l’horaire du jour est recopié sur la semaine. Les jours CFA ne sont pas écrasés.
              Un CP appliqué à toute la semaine laisse les jours REPOS à 0 h (6 j de CP + 1 repos = le volume du contrat).
              Tab : heure → minutes → heure de fin. Entrée : enregistrer et ouvrir le jour suivant (sauf le dimanche).
            </p>
            <div className="sp-word-block">
              <p className="sp-word-title">Mots-codes</p>
              <div className="sp-word-chips">
                {words.map((word) => (
                  <button
                    key={word.code}
                    type="button"
                    className={`sp-word-chip${editor.currentCode === word.code ? ' active' : ''}`}
                    disabled={saving}
                    onClick={() => applyCode(word.code)}
                  >
                    <strong>{word.code}</strong>
                    <span>
                      {String(word.code).toUpperCase() === 'CP' || word.category === 'cp'
                        ? formatHours(cpHoursForContract(editor.contractedHours))
                        : formatHours(word.hours)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <label className="sp-comment-field">
              Commentaire
              <input
                type="text"
                className="form-control"
                maxLength={40}
                value={editor.comment || ''}
                placeholder="Vente, Prépa…"
                onChange={(e) => setEditor((current) => current && ({ ...current, comment: e.target.value }))}
              />
            </label>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? '…' : 'Enregistrer les horaires'}
            </button>
            <div className="sp-modal-actions">
              <button type="button" className="btn btn-secondary" onClick={clearCell} disabled={saving}>Effacer</button>
              <button type="button" className="btn btn-secondary" onClick={() => setEditor(null)} disabled={saving}>Annuler</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default StaffPlanning;
