/* Automatic daily deterministic demo updater for Nakhu Hospital OPD Public Demo.
 * Keeps window.DASHBOARD_DATA current through today (Asia/Bangkok, UTC+7) on every visit
 * and mirrors scripts/update_public_demo.py bit-for-bit using FNV-1a + Mulberry32
 * (tests/test_public_demo.py compares the two). If data.js did not arrive, it makes the
 * latest months itself, so a visitor never meets an empty page. The holiday list travels in data.js:
 * without it only Saturdays and Sundays count as days off.
 */
(function (global) {
  'use strict';

  const TH_MONTH_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const TH_MONTH_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

  const TARGET_TOTAL_AVG = 120;
  const TARGET_SOURCE = 'เกณฑ์ 2 ชั่วโมงของกระทรวงสาธารณสุข';

  const DEPTS = [
    { code: '010', label: 'ห้องตรวจโรคทั่วไป (OPD)', share: 0.340, dwMult: 1.07 },
    { code: '020', label: 'คลินิกโรคเรื้อรัง (NCD)', share: 0.211, dwMult: 1.39 },
    { code: '030', label: 'คลินิกทันตกรรม', share: 0.100, dwMult: 0.99 },
    { code: '040', label: 'แพทย์แผนไทยและกายภาพบำบัด', share: 0.090, dwMult: 0.80 },
    { code: '050', label: 'ห้องทำแผล / ฉีดยา', share: 0.071, dwMult: 0.44 },
    { code: '060', label: 'คลินิกฝากครรภ์และวางแผนครอบครัว', share: 0.050, dwMult: 0.88 },
    { code: '070', label: 'คลินิกผู้สูงอายุ', share: 0.050, dwMult: 1.15 },
    { code: '080', label: 'คลินิกสุขภาพเด็กดี (WCC)', share: 0.040, dwMult: 0.71 },
    { code: '090', label: 'คลินิกให้คำปรึกษาและสุขภาพจิต', share: 0.030, dwMult: 0.96 },
    { code: '100', label: 'จุดคัดกรองความเสี่ยงสุขภาพ', share: 0.018, dwMult: 0.53 }
  ];

  const RIGHTS = [
    { code: 'UC', label: 'สิทธิหลักประกันสุขภาพแห่งชาติ (บัตรทอง)', share: 0.710 },
    { code: 'OFC', label: 'สิทธิข้าราชการ / กรมบัญชีกลาง', share: 0.130 },
    { code: 'SSS', label: 'สิทธิประกันสังคม', share: 0.080 },
    { code: 'LGO', label: 'สิทธิองค์กรปกครองส่วนท้องถิ่น (อปท.)', share: 0.040 },
    { code: 'CASH', label: 'ชำระเงินเอง', share: 0.025 },
    { code: 'OTHER', label: 'อื่น ๆ', share: 0.015 }
  ];

  const DIAGNOSES = [
    { code: 'I10', label: 'ความดันโลหิตสูงไม่ทราบสาเหตุ', share: 0.160 },
    { code: 'E119', label: 'เบาหวานชนิดที่ 2 ไม่มีภาวะแทรกซ้อน', share: 0.127 },
    { code: 'J00', label: 'โรคหวัดเฉียบพลัน', share: 0.093 },
    { code: 'M545', label: 'อาการปวดหลังส่วนล่าง', share: 0.074 },
    { code: 'E785', label: 'ภาวะไขมันในเลือดสูง', share: 0.067 }
  ];

  const ACTIVE_HOURS = [
    { hour: 6, share: 0.026, apptRate: 0.36 },
    { hour: 7, share: 0.137, apptRate: 0.62 },
    { hour: 8, share: 0.246, apptRate: 0.62 },
    { hour: 9, share: 0.207, apptRate: 0.61 },
    { hour: 10, share: 0.142, apptRate: 0.34 },
    { hour: 11, share: 0.082, apptRate: 0.34 },
    { hour: 12, share: 0.019, apptRate: 0.32 },
    { hour: 13, share: 0.068, apptRate: 0.36 },
    { hour: 14, share: 0.046, apptRate: 0.35 },
    { hour: 15, share: 0.019, apptRate: 0.32 },
    { hour: 16, share: 0.008, apptRate: 0.45 }
  ];

  const STEP_META = [
    { step: 1, label: 'เปิด Visit ถึงเริ่มซักประวัติ', source: 'ovst.vsttime → service4', baseMin: 6.8, usableRate: 0.89 },
    { step: 2, label: 'ส่งตรวจถึงซักประวัติเสร็จ', source: 'service3 → service11', baseMin: 8.0, usableRate: 0.90 },
    { step: 3, label: 'สั่ง LAB ถึงได้ผลแรก', source: 'lab_head.order_date + order_time → report_date + report_time (ผลวันเดียวกัน)', baseMin: 34.0, usableRate: 0.31 },
    { step: 4, label: 'ซักประวัติเสร็จถึงแพทย์เริ่มตรวจ', source: 'service11 → service5', baseMin: 14.6, usableRate: 0.89 },
    { step: 5, label: 'เริ่มตรวจถึงบันทึกบริการ', source: 'service5 → service12', baseMin: 7.5, usableRate: 0.90 },
    { step: 6, label: 'บันทึกบริการถึงจ่ายยา', source: 'service12 → service16', baseMin: 10.6, usableRate: 0.89 },
    { step: 7, label: 'จ่ายยาถึงออกใบเสร็จ', source: 'service16 → service7', baseMin: 3.8, usableRate: 0.41 }
  ];

  const FLOW_META = [
    { point: 1, label: 'เปิด Visit', rate: 1.000 },
    { point: 2, label: 'เริ่มซักประวัติ', rate: 0.965 },
    { point: 3, label: 'บันทึกส่งตรวจ', rate: 0.945 },
    { point: 4, label: 'แพทย์เริ่มตรวจ', rate: 0.905 },
    { point: 5, label: 'บันทึกบริการ', rate: 0.936 },
    { point: 6, label: 'จ่ายยา', rate: 0.857 },
    { point: 7, label: 'ออกใบเสร็จ', rate: 0.418 }
  ];

  // Weekday profiles indexed by JS getUTCDay(): 0=Sun .. 6=Sat. A government holiday is as quiet as a Sunday
  const DOW_PROFILE = {
    1: { vLo: 210, vHi: 256, avgLo: 66.0, avgHi: 77.5, w2hLo: 67.5, w2hHi: 74.5, docLo: 15.0, docHi: 20.0 },
    2: { vLo: 205, vHi: 250, avgLo: 62.5, avgHi: 76.0, w2hLo: 69.0, w2hHi: 76.5, docLo: 13.0, docHi: 18.8 },
    3: { vLo: 182, vHi: 216, avgLo: 54.0, avgHi: 67.5, w2hLo: 73.5, w2hHi: 81.5, docLo: 11.8, docHi: 17.0 },
    4: { vLo: 184, vHi: 220, avgLo: 58.0, avgHi: 68.0, w2hLo: 73.0, w2hHi: 79.5, docLo: 12.2, docHi: 17.2 },
    5: { vLo: 165, vHi: 204, avgLo: 50.0, avgHi: 60.5, w2hLo: 76.5, w2hHi: 85.8, docLo: 10.8, docHi: 15.0 },
    6: { vLo: 60, vHi: 118, avgLo: 49.0, avgHi: 64.0, w2hLo: 76.0, w2hHi: 84.5, docLo: 10.5, docHi: 15.8 },
    0: { vLo: 54, vHi: 86, avgLo: 47.5, avgHi: 59.5, w2hLo: 78.0, w2hHi: 86.5, docLo: 10.2, docHi: 14.8 }
  };

  function round1(x) {
    return Math.floor(x * 10 + 0.5 + 1e-12) / 10;
  }

  function roundInt(x) {
    return Math.floor(x + 0.5 + 1e-12);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function fnv1a32(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a) >>> 0;
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randRange(rng, lo, hi) {
    return lo + rng() * (hi - lo);
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatDateUTC(dt) {
    return dt.getUTCFullYear() + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
  }

  function parseDateKey(key) {
    const p = key.split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  }

  function addDaysKey(key, delta) {
    const dt = parseDateKey(key);
    dt.setUTCDate(dt.getUTCDate() + delta);
    return formatDateUTC(dt);
  }

  function daysInMonth(year, month1) {
    return new Date(Date.UTC(year, month1, 0)).getUTCDate();
  }

  function getThailandTodayKey(nowMs) {
    const ms = typeof nowMs === 'number' ? nowMs : Date.now();
    const th = new Date(ms + 7 * 3600 * 1000);
    return formatDateUTC(th);
  }

  function getThailandBuiltAt(todayKey) {
    return todayKey + 'T07:00:00+07:00';
  }

  function distributeTotal(total, weights, rng, jitter) {
    const raw = [];
    let sumW = 0;
    for (let i = 0; i < weights.length; i++) {
      const w = Math.max(0.0001, weights[i] * (1 + (rng() * 2 - 1) * jitter));
      raw.push(w);
      sumW += w;
    }
    const exact = raw.map(w => (w / sumW) * total);
    const floors = exact.map(v => Math.floor(v));
    let rem = total - floors.reduce((a, b) => a + b, 0);
    const order = exact.map((v, i) => ({ i, frac: v - floors[i] }))
      .sort((a, b) => (b.frac - a.frac) || (a.i - b.i));
    for (let k = 0; k < rem; k++) {
      floors[order[k].i] += 1;
    }
    return floors;
  }

  // A weekend or a government holiday: as quiet as it should be, so it is not judged
  function isDayOff(dateKey, holidays) {
    const dow = parseDateKey(dateKey).getUTCDay();
    return dow === 0 || dow === 6 || dateKey in holidays;
  }

  // Only the average has a target here. A day off is not judged, nor is a month without a working day yet.
  function evalTargets(totalAvg, dayOff) {
    const info = { target_text: '≤ ' + TARGET_TOTAL_AVG + ' นาที', source: TARGET_SOURCE };
    const verdict = dayOff || totalAvg === null ? 'none' : (totalAvg <= TARGET_TOTAL_AVG ? 'pass' : 'fail');
    const alert = Object.assign({ kpi: 'total_avg_min', label: 'เวลารวมเฉลี่ยต่อราย', value: totalAvg, unit: 'นาที' }, info);
    return {
      status: { total_avg_min: verdict, within_2h_pct: 'none', appt_within_2h_pct: 'none' },
      alerts: verdict === 'fail' ? [alert] : [],
      targets_info: { total_avg_min: info }
    };
  }

  function groupKpi(who, visits, usable, within2h, avg) {
    return {
      [who + '_visits']: visits,
      [who + '_usable']: usable,
      [who + '_within_2h']: within2h,
      [who + '_within_2h_pct']: usable > 0 ? round1((within2h / usable) * 100) : null,
      [who + '_avg_min']: avg
    };
  }

  // In this demo patients with an appointment take a little longer. Everybody else is the rest, so the two add up.
  function byAppointment(rng, kpi, apptVisits) {
    const usable = kpi.total_usable;
    const late = usable - kpi.within_2h;
    const apptUsable = roundInt(apptVisits * usable / kpi.visits);
    const apptLate = clamp(roundInt(late * apptUsable / usable * randRange(rng, 1.20, 1.45)), 0, Math.min(late, apptUsable));
    const apptAvg = round1(kpi.total_avg_min * randRange(rng, 1.08, 1.20));
    const rest = usable - apptUsable;
    const restAvg = rest > 0 ? round1((kpi.total_avg_min * usable - apptAvg * apptUsable) / rest) : null;
    return Object.assign(
      groupKpi('appt', apptVisits, apptUsable, apptUsable - apptLate, apptAvg),
      groupKpi('walkin', kpi.visits - apptVisits, rest, rest - (late - apptLate), restAvg)
    );
  }

  function generateDaySnapshot(dateKey, holidays) {
    const rng = mulberry32(fnv1a32('nakhu-opd-demo-v1:' + dateKey));
    const dt = parseDateKey(dateKey);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const d = dt.getUTCDate();
    const prof = DOW_PROFILE[dateKey in holidays ? 0 : dt.getUTCDay()];

    const visits = roundInt(randRange(rng, prof.vLo, prof.vHi));
    const people = clamp(roundInt(visits * randRange(rng, 0.945, 0.992)), 1, visits);
    const newPeople = clamp(roundInt(people * randRange(rng, 0.055, 0.105)), 1, people);
    const returningPeople = people - newPeople;
    const erVisits = roundInt(randRange(rng, 10, 27));

    const totalAvg = round1(randRange(rng, prof.avgLo, prof.avgHi));
    const totalUsable = clamp(roundInt(visits * randRange(rng, 0.972, 0.996)), 1, visits);
    const w2hTargetPct = randRange(rng, prof.w2hLo, prof.w2hHi);
    const within2h = clamp(roundInt(totalUsable * (w2hTargetPct / 100)), 0, totalUsable);
    const within2hPct = round1((within2h / totalUsable) * 100);

    const docWait = round1(randRange(rng, prof.docLo, prof.docHi));
    const docUsable = clamp(roundInt(visits * randRange(rng, 0.955, 0.990)), 1, visits);

    const pace = totalAvg / 63.0;
    const steps = STEP_META.map(sm => {
      const u = clamp(roundInt(visits * sm.usableRate * randRange(rng, 0.93, 1.05)), 1, visits);
      const avg = sm.step === 4
        ? docWait
        : round1(Math.max(2.2, sm.baseMin * pace * randRange(rng, 0.88, 1.12)));
      return {
        step: sm.step,
        label: sm.label,
        source: sm.source,
        avg_min: avg,
        usable: u,
        missing: visits - u,
        negative: 0,
        status: 'none',
        target: null
      };
    });

    const flow = FLOW_META.map(fm => {
      const fv = fm.point === 1
        ? visits
        : clamp(roundInt(visits * fm.rate * randRange(rng, 0.97, 1.03)), 1, visits);
      return {
        point: fm.point,
        label: fm.label,
        visits: fv,
        pct_of_first: round1((fv / visits) * 100)
      };
    });

    const deptCounts = distributeTotal(visits, DEPTS.map(x => x.share), rng, 0.14);
    const departments = DEPTS.map((x, idx) => ({
      code: x.code,
      label: x.label,
      visits: deptCounts[idx],
      doctor_wait_avg_min: round1(Math.max(4.0, docWait * x.dwMult * randRange(rng, 0.90, 1.10)))
    })).sort((a, b) => (b.visits - a.visits) || a.code.localeCompare(b.code));

    const rightCounts = distributeTotal(visits, RIGHTS.map(x => x.share), rng, 0.12);
    const rights = RIGHTS.map((x, idx) => ({
      code: x.code,
      label: x.label,
      visits: rightCounts[idx]
    })).sort((a, b) => (b.visits - a.visits) || a.code.localeCompare(b.code));

    const diagnoses = DIAGNOSES.map(x => ({
      code: x.code,
      label: x.label,
      visits: Math.max(1, roundInt(visits * x.share * randRange(rng, 0.86, 1.14)))
    })).sort((a, b) => (b.visits - a.visits) || a.code.localeCompare(b.code));

    const activeCounts = distributeTotal(visits, ACTIVE_HOURS.map(x => x.share), rng, 0.15);
    const activeMap = {};
    let totalAttended = 0;
    for (let i = 0; i < ACTIVE_HOURS.length; i++) {
      const hInfo = ACTIVE_HOURS[i];
      const hv = activeCounts[i];
      const matched = clamp(roundInt(hv * hInfo.apptRate * randRange(rng, 0.88, 1.12)), 0, hv);
      totalAttended += matched;
      activeMap[hInfo.hour] = { visits: hv, appointment_matched: matched };
    }

    const hours = [];
    let peak = { hour: 8, visits: 0 };
    for (let hr = 0; hr < 24; hr++) {
      const cell = activeMap[hr] || { visits: 0, appointment_matched: 0 };
      hours.push({ hour: hr, visits: cell.visits, appointment_matched: cell.appointment_matched });
      if (cell.visits > peak.visits) {
        peak = { hour: hr, visits: cell.visits };
      }
    }

    const booked = Math.max(totalAttended, roundInt(totalAttended / randRange(rng, 0.76, 0.86)));
    const attendedPct = booked > 0 ? round1((totalAttended / booked) * 100) : null;
    const evalRes = evalTargets(totalAvg, isDayOff(dateKey, holidays));
    const kpi = {
      visits: visits,
      people: people,
      new_people: newPeople,
      returning_people: returningPeople,
      unclassified_people: 0,
      er_visits: erVisits,
      total_avg_min: totalAvg,
      total_usable: totalUsable,
      within_2h: within2h,
      within_2h_pct: within2hPct,
      doctor_wait_avg_min: docWait,
      doctor_wait_usable: docUsable
    };

    return {
      period: {
        kind: 'day',
        key: dateKey,
        start: dateKey,
        end: addDaysKey(dateKey, 1),
        label_th: d + ' ' + TH_MONTH_SHORT[m - 1] + ' ' + (y + 543)
      },
      generated_at: getThailandBuiltAt(dateKey),
      kpi: Object.assign(kpi, byAppointment(rng, kpi, totalAttended)),
      steps: steps,
      flow: flow,
      departments: departments,
      department_wait: departments.slice(0, 5),
      rights: rights,
      diagnoses: diagnoses,
      hours: hours,
      appointments: {
        booked: booked,
        attended: totalAttended,
        attended_pct: attendedPct
      },
      peak_hour: peak,
      status: evalRes.status,
      alerts: evalRes.alerts,
      targets_info: evalRes.targets_info
    };
  }

  function aggregateMonth(monthKey, dayList, holidays) {
    const parts = monthKey.split('-').map(Number);
    const y = parts[0];
    const m = parts[1];
    const lastDom = daysInMonth(y, m);
    const sorted = dayList.slice().sort((a, b) => a.period.key.localeCompare(b.period.key));
    const lastDayKey = sorted[sorted.length - 1].period.key;
    const expectedLastKey = y + '-' + pad2(m) + '-' + pad2(lastDom);
    const isPartial = lastDayKey < expectedLastKey;

    const nextY = m === 12 ? y + 1 : y;
    const nextM = m === 12 ? 1 : m + 1;

    let visits = 0, sumPeople = 0, maxPeople = 0, sumNew = 0, erVisits = 0;
    let totalUsable = 0, totalWeighted = 0, within2h = 0;
    let docUsable = 0, docWeighted = 0;
    let booked = 0, attended = 0;
    const groups = ['appt', 'walkin'].map(who => ({ who: who, visits: 0, usable: 0, within2h: 0, weighted: 0 }));

    const stepAcc = STEP_META.map(sm => ({ sm: sm, usable: 0, weighted: 0 }));
    const flowAcc = FLOW_META.map(fm => ({ fm: fm, visits: 0 }));
    const deptAcc = {};
    const rightAcc = {};
    const dxAcc = {};
    const hourAcc = [];
    for (let hr = 0; hr < 24; hr++) hourAcc.push({ hour: hr, visits: 0, appointment_matched: 0 });

    for (let i = 0; i < sorted.length; i++) {
      const s = sorted[i];
      const k = s.kpi;
      visits += k.visits;
      sumPeople += k.people;
      if (k.people > maxPeople) maxPeople = k.people;
      sumNew += k.new_people;
      erVisits += k.er_visits;
      totalUsable += k.total_usable;
      totalWeighted += k.total_avg_min * k.total_usable;
      within2h += k.within_2h;
      docUsable += k.doctor_wait_usable;
      docWeighted += k.doctor_wait_avg_min * k.doctor_wait_usable;
      booked += s.appointments.booked;
      attended += s.appointments.attended;
      groups.forEach(g => {
        g.visits += k[g.who + '_visits'];
        g.usable += k[g.who + '_usable'];
        g.within2h += k[g.who + '_within_2h'];
        g.weighted += k[g.who + '_avg_min'] * k[g.who + '_usable'];
      });

      for (let j = 0; j < s.steps.length; j++) {
        stepAcc[j].usable += s.steps[j].usable;
        stepAcc[j].weighted += s.steps[j].avg_min * s.steps[j].usable;
      }
      for (let j = 0; j < s.flow.length; j++) {
        flowAcc[j].visits += s.flow[j].visits;
      }
      for (let j = 0; j < s.departments.length; j++) {
        const dp = s.departments[j];
        if (!deptAcc[dp.code]) deptAcc[dp.code] = { code: dp.code, label: dp.label, visits: 0, weighted: 0 };
        deptAcc[dp.code].visits += dp.visits;
        deptAcc[dp.code].weighted += dp.doctor_wait_avg_min * dp.visits;
      }
      for (let j = 0; j < s.rights.length; j++) {
        const r = s.rights[j];
        if (!rightAcc[r.code]) rightAcc[r.code] = { code: r.code, label: r.label, visits: 0 };
        rightAcc[r.code].visits += r.visits;
      }
      for (let j = 0; j < s.diagnoses.length; j++) {
        const dx = s.diagnoses[j];
        if (!dxAcc[dx.code]) dxAcc[dx.code] = { code: dx.code, label: dx.label, visits: 0 };
        dxAcc[dx.code].visits += dx.visits;
      }
      for (let j = 0; j < s.hours.length; j++) {
        const h = s.hours[j];
        hourAcc[h.hour].visits += h.visits;
        hourAcc[h.hour].appointment_matched += h.appointment_matched;
      }
    }

    const uniqueFactor = Math.max(0.70, 1.0 - 0.0115 * Math.max(0, sorted.length - 1));
    const people = clamp(roundInt(sumPeople * uniqueFactor), maxPeople, sumPeople);
    const newPeople = clamp(roundInt(sumNew * Math.max(0.84, 1.0 - 0.008 * Math.max(0, sorted.length - 1))), 0, people);
    const unclassified = sorted.length >= 10 ? 2 : 0;
    const returningPeople = Math.max(0, people - newPeople - unclassified);

    const totalAvg = totalUsable > 0 ? round1(totalWeighted / totalUsable) : null;
    const within2hPct = totalUsable > 0 ? round1((within2h / totalUsable) * 100) : null;
    const docWait = docUsable > 0 ? round1(docWeighted / docUsable) : null;

    const steps = stepAcc.map(a => ({
      step: a.sm.step,
      label: a.sm.label,
      source: a.sm.source,
      avg_min: a.sm.step === 4 ? docWait : (a.usable > 0 ? round1(a.weighted / a.usable) : null),
      usable: a.usable,
      missing: visits - a.usable,
      negative: 0,
      status: 'none',
      target: null
    }));

    const firstFlow = flowAcc[0].visits || 1;
    const flow = flowAcc.map(a => ({
      point: a.fm.point,
      label: a.fm.label,
      visits: a.visits,
      pct_of_first: round1((a.visits / firstFlow) * 100)
    }));

    const departments = Object.keys(deptAcc).map(code => {
      const a = deptAcc[code];
      return {
        code: a.code,
        label: a.label,
        visits: a.visits,
        doctor_wait_avg_min: a.visits > 0 ? round1(a.weighted / a.visits) : null
      };
    }).sort((a, b) => (b.visits - a.visits) || a.code.localeCompare(b.code));

    const rights = Object.keys(rightAcc).map(code => rightAcc[code])
      .sort((a, b) => (b.visits - a.visits) || a.code.localeCompare(b.code));

    const diagnoses = Object.keys(dxAcc).map(code => dxAcc[code])
      .sort((a, b) => (b.visits - a.visits) || a.code.localeCompare(b.code));

    let peak = { hour: 8, visits: 0 };
    for (let hr = 0; hr < 24; hr++) {
      if (hourAcc[hr].visits > peak.visits) {
        peak = { hour: hr, visits: hourAcc[hr].visits };
      }
    }

    const period = {
      kind: 'month',
      key: monthKey,
      start: monthKey + '-01',
      end: nextY + '-' + pad2(nextM) + '-01',
      label_th: TH_MONTH_FULL[m - 1] + ' ' + (y + 543),
      partial: isPartial
    };
    if (isPartial) {
      period.data_through = lastDayKey;
    }

    const evalRes = evalTargets(totalAvg, sorted.every(d => isDayOff(d.period.key, holidays)));
    return {
      period: period,
      generated_at: sorted[sorted.length - 1].generated_at,
      kpi: Object.assign({
        visits: visits,
        people: people,
        new_people: newPeople,
        returning_people: returningPeople,
        unclassified_people: unclassified,
        er_visits: erVisits,
        total_avg_min: totalAvg,
        total_usable: totalUsable,
        within_2h: within2h,
        within_2h_pct: within2hPct,
        doctor_wait_avg_min: docWait,
        doctor_wait_usable: docUsable
      }, ...groups.map(g => groupKpi(g.who, g.visits, g.usable, g.within2h, g.usable > 0 ? round1(g.weighted / g.usable) : null))),
      steps: steps,
      flow: flow,
      departments: departments,
      department_wait: departments.slice(0, 5),
      rights: rights,
      diagnoses: diagnoses,
      hours: hourAcc,
      appointments: {
        booked: booked,
        attended: attended,
        attended_pct: booked > 0 ? round1((attended / booked) * 100) : null
      },
      peak_hour: peak,
      status: evalRes.status,
      alerts: evalRes.alerts,
      targets_info: evalRes.targets_info
    };
  }

  function syncDashboardData(data, targetDayKey) {
    if (!data || typeof data !== 'object') return { changed: false, through: null };
    if (!data.days) data.days = {};
    if (!data.months) data.months = {};
    if (!data.holidays) data.holidays = {};

    const todayKey = targetDayKey || getThailandTodayKey();
    const existingKeys = Object.keys(data.days).sort();
    const p = todayKey.split('-').map(Number);
    const latestExisting = existingKeys.length
      ? existingKeys[existingKeys.length - 1]
      // nothing at all: whole months only, from the 1st two months back (59 to 92 days)
      : addDaysKey(formatDateUTC(new Date(Date.UTC(p[0], p[1] - 3, 1))), -1);

    if (todayKey <= latestExisting) {
      return { changed: false, through: latestExisting };
    }

    const maxAllowed = addDaysKey(latestExisting, 400);
    const effectiveEnd = todayKey > maxAllowed ? maxAllowed : todayKey;

    const touchedMonths = {};
    let cur = addDaysKey(latestExisting, 1);
    while (cur <= effectiveEnd) {
      data.days[cur] = generateDaySnapshot(cur, data.holidays);
      touchedMonths[cur.slice(0, 7)] = true;
      cur = addDaysKey(cur, 1);
    }

    const existingMonthKeys = Object.keys(data.months);
    for (let i = 0; i < existingMonthKeys.length; i++) {
      const mk = existingMonthKeys[i];
      if (data.months[mk] && data.months[mk].period && data.months[mk].period.partial) {
        touchedMonths[mk] = true;
      }
    }

    const monthKeysToBuild = Object.keys(touchedMonths).sort();
    for (let i = 0; i < monthKeysToBuild.length; i++) {
      const mk = monthKeysToBuild[i];
      const prefix = mk + '-';
      const monthDays = [];
      const allDays = Object.keys(data.days).sort();
      for (let j = 0; j < allDays.length; j++) {
        if (allDays[j].startsWith(prefix)) {
          monthDays.push(data.days[allDays[j]]);
        }
      }
      if (monthDays.length > 0) {
        data.months[mk] = aggregateMonth(mk, monthDays, data.holidays);
      }
    }

    const finalDays = Object.keys(data.days).sort();
    if (finalDays.length > 92) {
      const dropCount = finalDays.length - 92;
      for (let i = 0; i < dropCount; i++) {
        delete data.days[finalDays[i]];
      }
    }
    const finalMonths = Object.keys(data.months).sort();
    if (finalMonths.length > 13) {
      const dropM = finalMonths.length - 13;
      for (let i = 0; i < dropM; i++) {
        delete data.months[finalMonths[i]];
      }
    }

    data.built_at = getThailandBuiltAt(effectiveEnd);
    data.auto_daily = true;
    return { changed: true, through: effectiveEnd };
  }

  function moveToToday() {
    const res = syncDashboardData(global.DASHBOARD_DATA);
    if (res.changed && typeof global.__opdRender === 'function') global.__opdRender();
  }

  global.OPD_DAILY_SYNC = {
    getThailandTodayKey: getThailandTodayKey,
    generateDaySnapshot: generateDaySnapshot,
    aggregateMonth: aggregateMonth,
    syncDashboardData: syncDashboardData
  };

  if (typeof document === 'undefined') return;  // under test in Node: only the functions above
  if (!global.DASHBOARD_DATA) global.DASHBOARD_DATA = { demo: true, days: {}, months: {} };
  syncDashboardData(global.DASHBOARD_DATA);
  // A look at the Thai date once a minute, and at once when the page is seen again. That covers a
  // screen left on overnight, a laptop that slept through midnight and a tab reopened from memory.
  global.setInterval(moveToToday, 60 * 1000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) moveToToday(); });
  global.addEventListener('pageshow', moveToToday);
})(typeof window !== 'undefined' ? window : globalThis);
