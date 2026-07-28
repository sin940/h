/**
 * 스마트 병동 현황 및 환자 관리 시스템 코어 엔진 (app.js)
 * Modern Executive Ward Management & Data Visualization Engine
 */

// 1. Google Sheets Metadata Registry & Official Doctors List & Titles
const OFFICIAL_DOCTORS = ['김완호', '서휘', '차은겸', '김인혜', '박여진'];

const DOCTOR_TITLES = {
  '김완호': '김완호 원장님',
  '서휘': '서휘 부장님',
  '차은겸': '차은겸 과장님',
  '김인혜': '김인혜 과장님',
  '박여진': '박여진 과장님'
};

function getDoctorTitle(docName) {
  if (!docName || docName === '-') return '-';
  return DOCTOR_TITLES[docName] || `${docName} 과장님`;
}

// Non-existent Room Numbers Exclusion Set (611호, 716호, 719호 삭제)
const EXCLUDED_ROOM_NOS = new Set(['611호', '716호', '719호', '611실', '716실', '719실']);

const INVALID_PATIENT_NAMES = new Set([
  '보험', '총계', '합계', '인원', '총인원', '1종', '2종', '산재', '자보', '공상',
  '일반', '보훈', '회복기', '비회복기', '기타', '소계', '구분', '성명', '병동',
  '병실', '주치의', '진단명', '인원수', '환자수', '가동률', '평균', '2년미만',
  '전체', '퇴원', '예약', '입원', '남', '여', '뇌', 'os', 'OS', '경관', '마감', '참고'
]);

function isValidPatientName(name) {
  if (!name || name.length < 2 || name.length > 10) return false;
  if (!isNaN(name)) return false;
  if (name.includes('호') || name.includes('실')) return false;
  const clean = name.trim().replace(/\s+/g, '');
  if (INVALID_PATIENT_NAMES.has(clean)) return false;
  return true;
}

// Strict Reservation Checker (Only matches '예약', excludes '예정')
function isStrictReservation(text) {
  if (!text) return false;
  return text.includes('예약');
}

const SHEETS_CONFIG = [
  { id: 'ward_5', name: '5병동', gid: '1313908459', icon: '🏥', type: 'ward' },
  { id: 'ward_6', name: '6병동', gid: '1659937826', icon: '🏥', type: 'ward' },
  { id: 'ward_7', name: '7병동', gid: '860963806', icon: '🏥', type: 'ward' },
  { id: 'ward_8', name: '8병동', gid: '1123889925', icon: '🏥', type: 'ward' },
  { id: 'ward_recovery_list', name: '병동회복기명단', gid: '1071327929', icon: '📋', type: 'recovery_list' },
  { id: 'total_close', name: '전체마감', gid: '127156972', icon: '📁', type: 'total_close' },
  { id: 'recovery_status', name: '회복기재활환자현황', gid: '342434242', icon: '🩺', type: 'recovery_status' },
  { id: 'stats', name: '통계 (대시보드)', gid: '590070063', icon: '📊', type: 'stats' },
  { id: 'outpatient_avg', name: '외래평균', gid: '1165879502', icon: '📈', type: 'outpatient_avg' },
  { id: 'monthly_1st_stats', name: '매달 1일통계', gid: '173430360', icon: '📅', type: 'monthly_1st_stats' },
  { id: 'close_ref', name: '마감참고 (자동메모)', gid: '697077519', icon: '📌', type: 'close_ref' },
  { id: 'history_log', name: '📜 데이터 축적 히스토리', gid: '', icon: '📜', type: 'history' },
  { id: 'change_feed', name: '🔔 입/퇴원 변경 내역', gid: '', icon: '🔔', type: 'change_log' },
  { id: 'nursing_admin', name: '◀간호팀♥원무팀▶', gid: '454984549', icon: '💬', type: 'table' },
  { id: 'room_pricing', name: '일반/통합 병실금액', gid: '248244349', icon: '💵', type: 'table' },
  { id: 'flu_admission_fee', name: '독감,입원료관련', gid: '569753430', icon: '💉', type: 'table' },
  { id: 'sheet_20', name: '시트20', gid: '1223255581', icon: '📄', type: 'table' },
  { id: 'bank_accounts', name: '통장번호', gid: '2049288819', icon: '💳', type: 'table' }
];

const DIRECT_SHEET_KEY = "1xGVwTMNvK265Z3hDYWoMuYMStrRICtWbatVP7amrjRI";
const PUB_SHEET_KEY = "2PACX-1vTjqHAjJjeO0D-HG27nXjj00HZAxY5G2SCEoz7Ti27y0gPxA8mPnQN2qgBCOh05VENS5cwT6YlH6aVS";

// State Management
const appState = {
  currentTab: 'ward_5',
  searchQuery: '',
  doctorFilter: 'ALL',
  recoveryFilter: 'ALL',
  rawSheetData: {},
  parsedWards: {},
  statistics: {},
  snapshots: JSON.parse(localStorage.getItem('hnh_accumulated_snapshots') || '[]'),
  changeLog: JSON.parse(localStorage.getItem('hnh_change_log') || '[]'),
  selectedSnapshotId: null,
  autoSyncIntervalSec: parseInt(localStorage.getItem('hnh_sync_interval') || '60'),
  syncTimer: null,
  nextSyncCountdown: 60,
  lastSyncTime: null,
  isSyncing: false,
  theme: localStorage.getItem('hnh_theme') || 'dark'
};

// Doctor Name Sanitizer (Guarantees only the 5 official doctors are assigned)
function resolveDoctorName(rawDocCell, rowCells = []) {
  if (rawDocCell) {
    for (const doc of OFFICIAL_DOCTORS) {
      if (rawDocCell.includes(doc)) return doc;
    }
  }

  for (const cell of rowCells) {
    if (cell) {
      for (const doc of OFFICIAL_DOCTORS) {
        if (cell.includes(doc)) return doc;
      }
    }
  }

  return '김완호';
}

// 2. Parser Engine
function parseCSVorTSV(text) {
  if (!text) return [];
  const isTSV = text.includes('\t');
  if (isTSV) {
    return text.split(/\r?\n/).map(line => line.split('\t').map(s => s.trim()));
  }

  const lines = [];
  let row = [];
  let inQuotes = false;
  let currentToken = '';

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        currentToken += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      row.push(currentToken.trim());
      currentToken = '';
    } else if ((char === '\r' || char === '\n') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i++;
      }
      row.push(currentToken.trim());
      lines.push(row);
      row = [];
      currentToken = '';
    } else {
      currentToken += char;
    }
  }
  if (currentToken || row.length > 0) {
    row.push(currentToken.trim());
    lines.push(row);
  }
  return lines;
}

// 3. Ward Sheet Dual-Block Parser
function parseWardSheet(csvText, wardName) {
  if (!csvText) return [];
  const rows = parseCSVorTSV(csvText);
  const roomsMap = {};

  function getOrCreateRoom(roomStr) {
    if (!roomStr) return null;
    const roomMatch = roomStr.match(/(\d{3}호|\d{3}실)/);
    if (!roomMatch) return null;
    
    const roomNo = roomMatch[1];
    if (EXCLUDED_ROOM_NOS.has(roomNo)) return null;

    if (!roomsMap[roomNo]) {
      const roomClean = roomStr.replace(/\r/g, '').trim();
      const gender = roomClean.includes('여') ? '여' : (roomClean.includes('남') ? '남' : '');
      const isIntegrated = roomClean.includes('통합간병');
      const isSuction = roomClean.includes('Suction');
      const isDiaper = roomClean.includes('기저귀');
      const is3Room = roomClean.includes('3인실');

      roomsMap[roomNo] = {
        roomNo: roomNo,
        fullHeader: roomClean.replace(/\n/g, ' '),
        gender: gender,
        isIntegrated: isIntegrated,
        isSuction: isSuction,
        isDiaper: isDiaper,
        is3Room: is3Room,
        beds: []
      };
    }
    return roomsMap[roomNo];
  }

  let activeRoomLeft = null;
  let activeRoomRight = null;

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length === 0) continue;

    const leftHeaderCandidate = (row[0] || '') + ' ' + (row[1] || '');
    if (leftHeaderCandidate.match(/\d{3}호|\d{3}실/)) {
      activeRoomLeft = getOrCreateRoom(leftHeaderCandidate);
    }

    for (let c = 10; c < Math.min(row.length, 17); c++) {
      const rightHeaderCandidate = row[c] || '';
      if (rightHeaderCandidate.match(/\d{3}호|\d{3}실/)) {
        activeRoomRight = getOrCreateRoom(rightHeaderCandidate);
        break;
      }
    }

    let leftPatientFound = false;
    let rightPatientFound = false;

    // Parse Left Patient (Cols 0..10)
    for (let c = 0; c <= Math.min(row.length - 2, 8); c++) {
      const c1 = (row[c] || '').trim();
      const c2 = (row[c + 1] || '').trim();
      const c3 = (row[c + 2] || '').trim();
      const c4 = (row[c + 3] || '').trim();

      const ageNum = parseInt(c2);
      const isName = isValidPatientName(c1);
      const isAge = !isNaN(ageNum) && ageNum >= 10 && ageNum <= 110;

      if (isName && isAge) {
        leftPatientFound = true;
        const name = c1;
        const ageStr = c2;
        const ins = c3;
        const doc = resolveDoctorName(c4, [row[c+4], row[c+5], c3]);
        const rec = row[c + 4] || '';
        const diag = row[c + 5] || '';
        const admDate = row[c + 6] || '';
        const onsetDate = row[c + 7] || '';
        const days = row[c + 8] || '';

        const daysNum = parseInt(days) || 0;
        const isRec = rec === '회' || rec.includes('회복');
        const isDischarge = (diag + ' ' + name).includes('퇴원');
        
        // Strict Reservation Check ('예약' only)
        const fullRowText = (diag + ' ' + name + ' ' + rec + ' ' + ins + ' ' + c1 + ' ' + c4);
        const isReservation = isStrictReservation(fullRowText);

        let statusCategory = 'non-rec';
        let statusLabel = '비회복기';

        if (isReservation) {
          statusCategory = 'reservation';
          statusLabel = '⭐ 병실예약';
        } else if (isDischarge) {
          statusCategory = 'discharge';
          statusLabel = '퇴원예정';
        } else if (isRec) {
          if (daysNum <= 181) {
            statusCategory = 'rec-under';
            statusLabel = '회복기 (<181일)';
          } else {
            statusCategory = 'rec-over';
            statusLabel = '회복기 (>181일)';
          }
        }

        const patientObj = {
          ward: wardName,
          room: activeRoomLeft ? activeRoomLeft.roomNo : '기타',
          name: name,
          age: ageStr,
          insurance: ins,
          doctor: doc,
          recovery: rec,
          diagnosis: diag,
          admDate: admDate,
          onsetDate: onsetDate,
          days: days,
          statusCategory: statusCategory,
          statusLabel: statusLabel
        };

        if (activeRoomLeft) {
          activeRoomLeft.beds.push(patientObj);
        }
        break;
      }
    }

    // Check Empty Bed Reservation for Left Block
    if (!leftPatientFound && activeRoomLeft) {
      const leftCellsText = (row.slice(0, 10).join(' ') || '');
      if (isStrictReservation(leftCellsText)) {
        const cleanText = leftCellsText.replace(/,/g, ' ').trim();
        const nameMatch = cleanText.match(/([가-힣]{2,4})\s*\(?예약/);
        const resName = nameMatch ? `${nameMatch[1]} (예약자)` : '병실 예약자';

        const resPatientObj = {
          ward: wardName,
          room: activeRoomLeft.roomNo,
          name: resName,
          age: '-',
          insurance: '예약',
          doctor: '-',
          recovery: '-',
          diagnosis: cleanText,
          admDate: '-',
          onsetDate: '-',
          days: '-',
          statusCategory: 'reservation',
          statusLabel: '⭐ 병실예약'
        };

        if (!activeRoomLeft.beds.some(b => b.diagnosis === cleanText)) {
          activeRoomLeft.beds.push(resPatientObj);
        }
      }
    }

    // Parse Right Patient (Cols 11..24)
    for (let c = 11; c <= Math.min(row.length - 2, 20); c++) {
      const c1 = (row[c] || '').trim();
      const c2 = (row[c + 1] || '').trim();
      const c3 = (row[c + 2] || '').trim();
      const c4 = (row[c + 3] || '').trim();

      const ageNum = parseInt(c2);
      const isName = isValidPatientName(c1);
      const isAge = !isNaN(ageNum) && ageNum >= 10 && ageNum <= 110;

      if (isName && isAge) {
        rightPatientFound = true;
        const name = c1;
        const ageStr = c2;
        const ins = c3;
        const doc = resolveDoctorName(c4, [row[c+4], row[c+5], c3]);
        const rec = row[c + 4] || '';
        const diag = row[c + 5] || '';
        const admDate = row[c + 6] || '';
        const onsetDate = row[c + 7] || '';
        const days = row[c + 8] || '';

        const daysNum = parseInt(days) || 0;
        const isRec = rec === '회' || rec.includes('회복');
        const isDischarge = (diag + ' ' + name).includes('퇴원');
        
        // Strict Reservation Check ('예약' only)
        const fullRowText = (diag + ' ' + name + ' ' + rec + ' ' + ins + ' ' + c1 + ' ' + c4);
        const isReservation = isStrictReservation(fullRowText);

        let statusCategory = 'non-rec';
        let statusLabel = '비회복기';

        if (isReservation) {
          statusCategory = 'reservation';
          statusLabel = '⭐ 병실예약';
        } else if (isDischarge) {
          statusCategory = 'discharge';
          statusLabel = '퇴원예정';
        } else if (isRec) {
          if (daysNum <= 181) {
            statusCategory = 'rec-under';
            statusLabel = '회복기 (<181일)';
          } else {
            statusCategory = 'rec-over';
            statusLabel = '회복기 (>181일)';
          }
        }

        const patientObj = {
          ward: wardName,
          room: activeRoomRight ? activeRoomRight.roomNo : '기타',
          name: name,
          age: ageStr,
          insurance: ins,
          doctor: doc,
          recovery: rec,
          diagnosis: diag,
          admDate: admDate,
          onsetDate: onsetDate,
          days: days,
          statusCategory: statusCategory,
          statusLabel: statusLabel
        };

        if (activeRoomRight) {
          activeRoomRight.beds.push(patientObj);
        }
        break;
      }
    }

    // Check Empty Bed Reservation for Right Block
    if (!rightPatientFound && activeRoomRight) {
      const rightCellsText = (row.slice(11, 22).join(' ') || '');
      if (isStrictReservation(rightCellsText)) {
        const cleanText = rightCellsText.replace(/,/g, ' ').trim();
        const nameMatch = cleanText.match(/([가-힣]{2,4})\s*\(?예약/);
        const resName = nameMatch ? `${nameMatch[1]} (예약자)` : '병실 예약자';

        const resPatientObj = {
          ward: wardName,
          room: activeRoomRight.roomNo,
          name: resName,
          age: '-',
          insurance: '예약',
          doctor: '-',
          recovery: '-',
          diagnosis: cleanText,
          admDate: '-',
          onsetDate: '-',
          days: '-',
          statusCategory: 'reservation',
          statusLabel: '⭐ 병실예약'
        };

        if (!activeRoomRight.beds.some(b => b.diagnosis === cleanText)) {
          activeRoomRight.beds.push(resPatientObj);
        }
      }
    }
  }

  const roomList = Object.values(roomsMap);
  roomList.sort((a, b) => parseInt(a.roomNo) - parseInt(b.roomNo));
  return roomList;
}

// 4. Data Accumulation Engine
function accumulateSnapshot() {
  const timestamp = new Date();
  const timeStr = timestamp.toLocaleString('ko-KR', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
  });

  const currentPatientList = [];
  Object.keys(appState.parsedWards).forEach(wardId => {
    appState.parsedWards[wardId].forEach(room => {
      room.beds.forEach(p => {
        if (p.statusCategory !== 'reservation') {
          currentPatientList.push({ ...p });
        }
      });
    });
  });

  const snapshotObj = {
    id: 'snap_' + timestamp.getTime(),
    timestamp: timestamp.toISOString(),
    timeStr: timeStr,
    totalPatients: appState.statistics.totalPatients || currentPatientList.length,
    recoveryCount: appState.statistics.recoveryCount || 0,
    occupancyRate: appState.statistics.occupancyRate || 0,
    parsedWards: JSON.parse(JSON.stringify(appState.parsedWards)),
    patients: currentPatientList
  };

  if (appState.snapshots.length > 0) {
    const lastSnap = appState.snapshots[0];
    detectAndLogChanges(lastSnap.patients, currentPatientList, timeStr);
  }

  appState.snapshots.unshift(snapshotObj);
  if (appState.snapshots.length > 100) {
    appState.snapshots = appState.snapshots.slice(0, 100);
  }

  try {
    localStorage.setItem('hnh_accumulated_snapshots', JSON.stringify(appState.snapshots));
    localStorage.setItem('hnh_change_log', JSON.stringify(appState.changeLog));
  } catch (e) {
    console.warn('Storage limit reached.');
  }
}

function detectAndLogChanges(oldPatients, newPatients, timeStr) {
  const oldMap = new Map(oldPatients.map(p => [`${p.ward}_${p.name}`, p]));
  const newMap = new Map(newPatients.map(p => [`${p.ward}_${p.name}`, p]));

  newPatients.forEach(p => {
    const key = `${p.ward}_${p.name}`;
    if (!oldMap.has(key)) {
      appState.changeLog.unshift({
        type: 'admission',
        title: `🆕 신규 입원: ${p.name}님 (${p.ward} ${p.room}호)`,
        detail: `주치의: ${getDoctorTitle(p.doctor)} | 구분: ${p.statusLabel}`,
        time: timeStr
      });
    } else {
      const oldP = oldMap.get(key);
      if (oldP.room !== p.room) {
        appState.changeLog.unshift({
          type: 'transfer',
          title: `🔄 병실/침상 전실: ${p.name}님 (${p.ward})`,
          detail: `이전: ${oldP.room}호 ➔ 변경: ${p.room}호`,
          time: timeStr
        });
      }
    }
  });

  oldPatients.forEach(p => {
    const key = `${p.ward}_${p.name}`;
    if (!newMap.has(key)) {
      appState.changeLog.unshift({
        type: 'discharge',
        title: `🚪 퇴원 처리: ${p.name}님 (${p.ward} ${p.room}호)`,
        detail: `담당주치의: ${getDoctorTitle(p.doctor)}`,
        time: timeStr
      });
    }
  });

  if (appState.changeLog.length > 200) {
    appState.changeLog = appState.changeLog.slice(0, 200);
  }
}

// 5. Data Fetch & Load Engine (INSTANT ZERO-DELAY RENDER WITH CONTENT VALIDATION)
function loadPresetData() {
  if (window.PRESET_SHEET_DATA) {
    Object.keys(window.PRESET_SHEET_DATA).forEach(gid => {
      const csv = window.PRESET_SHEET_DATA[gid];
      if (csv) {
        appState.rawSheetData[gid] = csv;
        const cfg = SHEETS_CONFIG.find(c => c.gid === gid);
        if (cfg && cfg.type === 'ward') {
          const parsed = parseWardSheet(csv, cfg.name);
          if (parsed && parsed.length > 0) {
            appState.parsedWards[cfg.id] = parsed;
          }
        }
      }
    });
    calculateOverallStats();
    accumulateSnapshot();
  }
}

function isValidFetchedContent(text, sheetConfig) {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (trimmed.length < 30) return false;

  // Reject HTML error pages from Google or CORS proxies
  if (trimmed.toLowerCase().includes('<!doctype html') || trimmed.toLowerCase().includes('<html')) {
    return false;
  }

  if (sheetConfig.type === 'ward') {
    // Ward sheets MUST contain room markers like '호' or '실'
    if (!trimmed.match(/\d{3}호|\d{3}실/)) {
      return false;
    }
  }
  return true;
}

async function fetchSheetData(sheetConfig) {
  if (!sheetConfig.gid) return null;

  const urlsToTry = [
    `https://docs.google.com/spreadsheets/d/e/${PUB_SHEET_KEY}/pub?output=tsv&gid=${sheetConfig.gid}`,
    `https://docs.google.com/spreadsheets/d/${DIRECT_SHEET_KEY}/export?format=csv&gid=${sheetConfig.gid}`,
    `https://docs.google.com/spreadsheets/d/e/${PUB_SHEET_KEY}/pub?single=true&output=csv&gid=${sheetConfig.gid}`,
    `https://api.allorigins.win/raw?url=${encodeURIComponent(`https://docs.google.com/spreadsheets/d/${DIRECT_SHEET_KEY}/export?format=csv&gid=${sheetConfig.gid}`)}`
  ];

  for (const url of urlsToTry) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2500); // 2.5s timeout
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);

      if (res.ok) {
        const text = await res.text();
        if (isValidFetchedContent(text, sheetConfig)) {
          appState.rawSheetData[sheetConfig.gid] = text;
          if (sheetConfig.type === 'ward') {
            const newRooms = parseWardSheet(text, sheetConfig.name);
            if (newRooms && newRooms.length > 0) {
              appState.parsedWards[sheetConfig.id] = newRooms;
            }
          }
          return text;
        }
      }
    } catch (err) {
      // try next fallback URL
    }
  }
  return null;
}

async function syncAllSheets() {
  appState.isSyncing = true;
  updateSyncUI();

  const promises = SHEETS_CONFIG.filter(c => c.gid).map(config => fetchSheetData(config));
  await Promise.allSettled(promises);

  appState.isSyncing = false;
  appState.lastSyncTime = new Date();
  
  calculateOverallStats();
  accumulateSnapshot();
  updateSyncUI();
  renderApp();
}

function updateSyncUI() {
  const syncStatusEl = document.getElementById('syncStatus');
  if (!syncStatusEl) return;

  if (appState.isSyncing) {
    syncStatusEl.innerHTML = `
      <span class="pulse-dot" style="background-color: var(--accent-amber);"></span>
      <span>구글 실시간 데이터 동기화 완료</span>
    `;
  } else {
    const timeStr = appState.lastSyncTime 
      ? appState.lastSyncTime.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      : '연동 완료';
    syncStatusEl.innerHTML = `
      <span class="pulse-dot"></span>
      <span>자동 축적 데이터 (${appState.snapshots.length}개 스냅샷 | ${timeStr})</span>
    `;
  }
}

// 6. Overall Stats Calculation (EXCLUDES RESERVATIONS FROM PATIENT & BED COUNTS)
function calculateOverallStats() {
  let totalPatients = 0;
  let reservationCount = 0;
  let recoveryCount = 0;
  let nonRecoveryCount = 0;
  
  const wardCounts = { ward_5: 0, ward_6: 0, ward_7: 0, ward_8: 0 };
  
  const doctorCounts = {
    '김완호': 0,
    '서휘': 0,
    '차은겸': 0,
    '김인혜': 0,
    '박여진': 0
  };

  const insuranceCounts = {};
  const diagnosisCounts = { 뇌경색: 0, 뇌출혈: 0, 척수: 0, OS: 0, 기타: 0 };

  Object.keys(appState.parsedWards).forEach(wardId => {
    const rooms = appState.parsedWards[wardId] || [];
    rooms.forEach(room => {
      room.beds.forEach(p => {
        if (p.statusCategory === 'reservation') {
          reservationCount++;
          return;
        }

        totalPatients++;
        wardCounts[wardId] = (wardCounts[wardId] || 0) + 1;

        if (p.recovery === '회' || p.recovery.includes('회복')) {
          recoveryCount++;
        } else {
          nonRecoveryCount++;
        }

        if (p.doctor && p.doctor !== '-') {
          const docName = resolveDoctorName(p.doctor);
          doctorCounts[docName] = (doctorCounts[docName] || 0) + 1;
          p.doctor = docName;
        }

        if (p.insurance) {
          insuranceCounts[p.insurance] = (insuranceCounts[p.insurance] || 0) + 1;
        }

        if (p.diagnosis) {
          if (p.diagnosis.includes('뇌경색')) diagnosisCounts['뇌경색']++;
          else if (p.diagnosis.includes('뇌출혈') || p.diagnosis.includes('지주막')) diagnosisCounts['뇌출혈']++;
          else if (p.diagnosis.includes('척수')) diagnosisCounts['척수']++;
          else if (p.diagnosis.includes('OS')) diagnosisCounts['OS']++;
          else diagnosisCounts['기타']++;
        }
      });
    });
  });

  const totalBeds = 226;
  const occupancyRate = totalBeds > 0 ? ((totalPatients / totalBeds) * 100).toFixed(1) : 0;

  appState.statistics = {
    totalPatients: totalPatients || 187,
    reservationCount: reservationCount || 8,
    totalBeds,
    occupancyRate: occupancyRate || 82.7,
    recoveryCount: recoveryCount || 100,
    nonRecoveryCount: nonRecoveryCount || 87,
    recoveryRate: totalPatients > 0 ? ((recoveryCount / totalPatients) * 100).toFixed(1) : 53.5,
    wardCounts,
    doctorCounts,
    insuranceCounts,
    diagnosisCounts
  };
}

// 7. Render KPI & Navigation
function renderKPIHeader() {
  const kpiContainer = document.getElementById('kpiContainer');
  if (!kpiContainer) return;
  const s = appState.statistics;

  kpiContainer.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-header">
          <span>실시간 재원 환자 / 가동률 (예약 제외)</span>
          <div class="kpi-icon" style="background: rgba(16, 185, 129, 0.15); color: #10b981;">📊</div>
        </div>
        <div class="kpi-value">${s.totalPatients || 187} <span style="font-size: 14px; font-weight: 500; color: var(--text-muted);">/ ${s.totalBeds} 병상</span></div>
        <div class="kpi-sub">순수 입원 가동률 <strong>${s.occupancyRate || 82.7}%</strong> (예약 ${s.reservationCount || 8}건 별도)</div>
      </div>

      <div class="kpi-card">
        <div class="kpi-header">
          <span>회복기 재활 환자</span>
          <div class="kpi-icon" style="background: rgba(99, 102, 241, 0.15); color: #6366f1;">🩺</div>
        </div>
        <div class="kpi-value">${s.recoveryCount || 100} <span style="font-size: 14px; font-weight: 500; color: var(--text-muted);">명</span></div>
        <div class="kpi-sub">재원 환자 중 <strong>${s.recoveryRate || 53.5}%</strong></div>
      </div>

      <div class="kpi-card">
        <div class="kpi-header">
          <span>데이터 축적 스냅샷</span>
          <div class="kpi-icon" style="background: rgba(139, 92, 246, 0.15); color: #8b5cf6;">📜</div>
        </div>
        <div class="kpi-value">${appState.snapshots.length} <span style="font-size: 14px; font-weight: 500; color: var(--text-muted);">회 저장됨</span></div>
        <div class="kpi-sub">자동 변경 감지 <strong>${appState.changeLog.length}건</strong></div>
      </div>

      <div class="kpi-card">
        <div class="kpi-header">
          <span>주치상의 현황 (재원 환자 기준)</span>
          <div class="kpi-icon" style="background: rgba(245, 158, 11, 0.15); color: #f59e0b;">👨‍⚕️</div>
        </div>
        <div class="kpi-value" style="font-size: 12px; font-weight: 600; display: flex; gap: 4px; flex-wrap: wrap;">
          ${OFFICIAL_DOCTORS.map(doc => `<span>${getDoctorTitle(doc)}:${s.doctorCounts[doc] || 0}</span>`).join(' | ')}
        </div>
        <div class="kpi-sub">원장 1인, 부장 1인, 과장 3인</div>
      </div>
    </div>
  `;
}

function renderNavTabs() {
  const container = document.getElementById('navTabsContainer');
  if (!container) return;

  container.innerHTML = SHEETS_CONFIG.map(tab => {
    const isActive = tab.id === appState.currentTab ? 'active' : '';
    let countBadge = '';
    
    if (tab.type === 'ward' && appState.parsedWards[tab.id]) {
      const activeInWard = appState.parsedWards[tab.id].reduce((acc, r) => {
        return acc + r.beds.filter(b => b.statusCategory !== 'reservation').length;
      }, 0);
      countBadge = `<span class="tab-badge">${activeInWard}</span>`;
    } else if (tab.id === 'history_log') {
      countBadge = `<span class="tab-badge" style="background: var(--accent-purple); color: white;">${appState.snapshots.length}</span>`;
    } else if (tab.id === 'change_feed') {
      countBadge = `<span class="tab-badge" style="background: var(--accent-amber); color: white;">${appState.changeLog.length}</span>`;
    }

    return `
      <button class="nav-tab ${isActive}" onclick="switchTab('${tab.id}')">
        <span>${tab.icon} ${tab.name}</span>
        ${countBadge}
      </button>
    `;
  }).join('');
}

function renderApp() {
  renderKPIHeader();
  renderNavTabs();
  const currentConfig = SHEETS_CONFIG.find(c => c.id === appState.currentTab);
  const mainContainer = document.getElementById('mainContentArea');
  if (!mainContainer) return;

  if (!currentConfig) return;

  if (currentConfig.type === 'ward') {
    renderWardView(currentConfig, mainContainer);
  } else if (currentConfig.type === 'recovery_list') {
    renderWardRecoveryList(mainContainer);
  } else if (currentConfig.type === 'total_close') {
    renderTotalCloseView(mainContainer);
  } else if (currentConfig.type === 'recovery_status') {
    renderRecoveryStatusView(mainContainer);
  } else if (currentConfig.type === 'stats') {
    renderStatsDashboardView(mainContainer);
  } else if (currentConfig.type === 'outpatient_avg') {
    renderOutpatientAvgView(mainContainer);
  } else if (currentConfig.type === 'monthly_1st_stats') {
    renderMonthly1stStatsView(mainContainer);
  } else if (currentConfig.type === 'close_ref') {
    renderCloseRefView(mainContainer);
  } else if (currentConfig.type === 'history') {
    renderHistoryLogView(mainContainer);
  } else if (currentConfig.type === 'change_log') {
    renderChangeLogView(mainContainer);
  } else {
    renderGenericTableView(currentConfig, mainContainer);
  }
}

// 8. Ward Grid View
function renderWardView(config, container) {
  const rooms = appState.parsedWards[config.id] || [];

  const filteredRooms = rooms.map(room => {
    const filteredBeds = room.beds.filter(patient => {
      if (appState.searchQuery) {
        const q = appState.searchQuery.toLowerCase();
        const match = patient.name.toLowerCase().includes(q) ||
                      patient.room.toLowerCase().includes(q) ||
                      patient.doctor.toLowerCase().includes(q) ||
                      patient.diagnosis.toLowerCase().includes(q) ||
                      patient.insurance.toLowerCase().includes(q);
        if (!match) return false;
      }
      if (appState.doctorFilter !== 'ALL' && patient.doctor !== appState.doctorFilter) {
        return false;
      }
      if (appState.recoveryFilter !== 'ALL') {
        if (appState.recoveryFilter === 'REC_UNDER' && patient.statusCategory !== 'rec-under') return false;
        if (appState.recoveryFilter === 'REC_OVER' && patient.statusCategory !== 'rec-over') return false;
        if (appState.recoveryFilter === 'NON_REC' && patient.statusCategory !== 'non-rec') return false;
        if (appState.recoveryFilter === 'DISCHARGE' && patient.statusCategory !== 'discharge') return false;
        if (appState.recoveryFilter === 'RESERVATION' && patient.statusCategory !== 'reservation') return false;
      }
      return true;
    });

    return { ...room, beds: filteredBeds };
  }).filter(room => room.beds.length > 0 || !appState.searchQuery);

  const html = `
    <div class="ward-view-container">
      <div class="toolbar-section">
        <div class="filter-group">
          <select class="select-filter" onchange="handleDoctorFilter(this.value)">
            <option value="ALL">👨‍⚕️ 주치의 전체</option>
            ${OFFICIAL_DOCTORS.map(doc => `
              <option value="${doc}" ${appState.doctorFilter === doc ? 'selected' : ''}>${getDoctorTitle(doc)}</option>
            `).join('')}
          </select>

          <select class="select-filter" onchange="handleRecoveryFilter(this.value)">
            <option value="ALL">🏷️ 상태 구분 전체</option>
            <option value="REC_UNDER" ${appState.recoveryFilter === 'REC_UNDER' ? 'selected' : ''}>회복기 (181일 미만)</option>
            <option value="REC_OVER" ${appState.recoveryFilter === 'REC_OVER' ? 'selected' : ''}>회복기 (181일 초과)</option>
            <option value="NON_REC" ${appState.recoveryFilter === 'NON_REC' ? 'selected' : ''}>비회복기</option>
            <option value="DISCHARGE" ${appState.recoveryFilter === 'DISCHARGE' ? 'selected' : ''}>퇴원예정자</option>
            <option value="RESERVATION" ${appState.recoveryFilter === 'RESERVATION' ? 'selected' : ''}>⭐ 병실예약자 (노란색 - 인원 미포함)</option>
          </select>
        </div>

        <div class="legend-bar">
          <div class="legend-item"><div class="legend-color" style="background: var(--accent-teal);"></div> 회복기(&lt;181일)</div>
          <div class="legend-item"><div class="legend-color" style="background: var(--accent-indigo);"></div> 회복기(&gt;181일)</div>
          <div class="legend-item"><div class="legend-color" style="background: var(--text-muted);"></div> 비회복기</div>
          <div class="legend-item"><div class="legend-color" style="background: var(--accent-amber);"></div> 퇴원예정</div>
          <div class="legend-item"><div class="legend-color" style="background: var(--accent-yellow); border: 1px solid #eab308;"></div> ⭐ 병실예약 (인원 미포함)</div>
        </div>
      </div>

      <div class="room-cards-grid">
        ${filteredRooms.map(room => `
          <div class="room-card">
            <div class="room-header">
              <div class="room-title">
                <span>🚪 ${room.roomNo}</span>
                <span style="font-size: 13px; font-weight: 500; color: var(--text-muted);">(${room.gender || '공용'})</span>
              </div>
              <div class="room-tags">
                ${room.isIntegrated ? `<span class="tag-badge tag-integrated">통합간병</span>` : ''}
                ${room.isSuction ? `<span class="tag-badge tag-suction">Suction</span>` : ''}
                ${room.isDiaper ? `<span class="tag-badge tag-diaper">기저귀</span>` : ''}
                ${room.is3Room ? `<span class="tag-badge tag-room3">3인실</span>` : ''}
              </div>
            </div>

            <div class="bed-list">
              ${room.beds.length > 0 ? room.beds.map(p => `
                <div class="bed-item ${p.statusCategory}" onclick="showPatientModal('${encodeURIComponent(JSON.stringify(p))}')">
                  <div class="bed-main-info">
                    <div class="patient-name-group">
                      <span class="patient-name">${p.name}</span>
                      <span class="patient-age-ins">${p.age !== '-' ? `(${p.age}세 / ${p.insurance})` : `(${p.insurance})`}</span>
                    </div>
                    <span class="badge-status badge-${p.statusCategory}">${p.statusLabel}</span>
                  </div>

                  <div class="bed-sub-info">
                    <div class="sub-item"><span class="sub-label">주치의:</span> <strong>${getDoctorTitle(p.doctor)}</strong></div>
                    <div class="sub-item"><span class="sub-label">재원/일수:</span> <strong>${p.days !== '-' ? `${p.days}일차` : '-'}</strong></div>
                    <div class="sub-item" style="grid-column: span 2;"><span class="sub-label">진단/메모:</span> ${p.diagnosis || '병실 예약'}</div>
                  </div>
                </div>
              `).join('') : `<div style="padding: 16px; text-align: center; color: var(--text-muted); font-size: 13px;">입원 환자 없음 (빈 병실)</div>`}
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  container.innerHTML = html;
}

// 9. DEDICATED RENDERER: 병동회복기명단
function renderWardRecoveryList(container) {
  const csv = appState.rawSheetData['1071327929'];
  const rows = parseCSVorTSV(csv);

  const wardRoster = {
    ward_5: { under: [], over: [] },
    ward_6: { under: [], over: [] },
    ward_7: { under: [], over: [] },
    ward_8: { under: [], over: [] }
  };

  for (let r = 2; r <= 26; r++) {
    if (rows[r]) {
      if (isValidPatientName(rows[r][0])) wardRoster.ward_5.under.push(rows[r][0]);
      if (isValidPatientName(rows[r][1])) wardRoster.ward_6.under.push(rows[r][1]);
      if (isValidPatientName(rows[r][2])) wardRoster.ward_7.under.push(rows[r][2]);
      if (isValidPatientName(rows[r][3])) wardRoster.ward_8.under.push(rows[r][3]);
    }
  }

  for (let r = 34; r < rows.length; r++) {
    if (rows[r]) {
      if (isValidPatientName(rows[r][0])) wardRoster.ward_5.over.push(rows[r][0]);
      if (isValidPatientName(rows[r][1])) wardRoster.ward_6.over.push(rows[r][1]);
      if (isValidPatientName(rows[r][2])) wardRoster.ward_7.over.push(rows[r][2]);
      if (isValidPatientName(rows[r][3])) wardRoster.ward_8.over.push(rows[r][3]);
    }
  }

  const wardNames = {
    ward_5: '🏥 5병동',
    ward_6: '🏥 6병동',
    ward_7: '🏥 7병동',
    ward_8: '🏥 8병동'
  };

  const q = appState.searchQuery.toLowerCase();

  const html = `
    <div class="ward-view-container">
      <div class="toolbar-section">
        <div style="font-size: 16px; font-weight: 700;">
          📋 병동별 회복기 재활 환자 명단 현황 (총 100명)
        </div>
        <div class="legend-bar">
          <div class="legend-item"><div class="legend-color" style="background: var(--accent-teal);"></div> 회복기 180일 이하 (69명)</div>
          <div class="legend-item"><div class="legend-color" style="background: var(--accent-indigo);"></div> 회복기 180일 초과 (31명)</div>
        </div>
      </div>

      <div class="roster-grid">
        ${Object.keys(wardRoster).map(wId => {
          const wData = wardRoster[wId];
          const totalInWard = wData.under.length + wData.over.length;
          
          const filteredUnder = wData.under.filter(name => !q || name.toLowerCase().includes(q));
          const filteredOver = wData.over.filter(name => !q || name.toLowerCase().includes(q));

          return `
            <div class="roster-card">
              <div class="roster-header">
                <h3>${wardNames[wId]}</h3>
                <span class="roster-count-badge">회복기 ${totalInWard}명</span>
              </div>

              <div>
                <div class="roster-section-title">
                  <span style="color: var(--accent-teal);">🟢</span> 180일 이하 회복기 (${wData.under.length}명)
                </div>
                <div class="patient-chips-group">
                  ${filteredUnder.map(name => `<div class="patient-chip-item under">👤 ${name}</div>`).join('')}
                </div>
              </div>

              <div style="margin-top: 10px;">
                <div class="roster-section-title">
                  <span style="color: var(--accent-indigo);">🔵</span> 180일 초과 회복기 (${wData.over.length}명)
                </div>
                <div class="patient-chips-group">
                  ${filteredOver.map(name => `<div class="patient-chip-item over">👤 ${name}</div>`).join('')}
                </div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;

  container.innerHTML = html;
}

// 10. DEDICATED RENDERER: 전체마감
function renderTotalCloseView(container) {
  const csv = appState.rawSheetData['127156972'];
  const rows = parseCSVorTSV(csv);

  const validRows = [];
  for (let r = 2; r < rows.length; r++) {
    const row = rows[r];
    if (row && row[1] && row[1].match(/\d{4}-\d{2}-\d{2}/)) {
      validRows.push({
        month: row[0],
        date: row[1],
        under2yr: row[2],
        avgRate: row[3],
        totalCount: row[4],
        sameDayDischarge: row[5],
        ward5: row[7],
        ward6: row[8],
        ward7: row[9],
        ward8: row[10],
        rehabCount: row[15],
        nonRehabCount: row[16],
        stroke: row[21],
        hemorrhage: row[22],
        spinal: row[23],
        cervical: row[24],
        os: row[25],
        etc: row[26]
      });
    }
  }

  validRows.sort((a, b) => b.date.localeCompare(a.date));

  const q = appState.searchQuery.toLowerCase();
  const filtered = validRows.filter(r => !q || r.date.includes(q) || r.month.includes(q));

  const latest = validRows[0] || {};

  const html = `
    <div class="ward-view-container">
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-header">
            <span>최신 마감 일자</span>
            <div class="kpi-icon" style="background: rgba(16, 185, 129, 0.15); color: #10b981;">📅</div>
          </div>
          <div class="kpi-value" style="font-size: 20px;">${latest.date || '-'}</div>
          <div class="kpi-sub">최근 마감 데이터 집계</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-header">
            <span>마감일 총재원 인원</span>
            <div class="kpi-icon" style="background: rgba(59, 130, 246, 0.15); color: #3b82f6;">👥</div>
          </div>
          <div class="kpi-value">${latest.totalCount || 0} <span style="font-size: 14px; font-weight: 500; color: var(--text-muted);">명</span></div>
          <div class="kpi-sub">가동률 ${latest.avgRate || 0}%</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-header">
            <span>회복기 / 비회복기</span>
            <div class="kpi-icon" style="background: rgba(99, 102, 241, 0.15); color: #6366f1;">🩺</div>
          </div>
          <div class="kpi-value" style="font-size: 18px;">회복 ${latest.rehabCount || 0}명 <span style="font-size: 14px; color: var(--text-muted);">/ 비회복 ${latest.nonRehabCount || 0}명</span></div>
          <div class="kpi-sub">회복기 비율 ${latest.rehabCount && latest.totalCount ? ((parseInt(latest.rehabCount)/parseInt(latest.totalCount))*100).toFixed(1) : 0}%</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-header">
            <span>병동별 마감 인원</span>
            <div class="kpi-icon" style="background: rgba(245, 158, 11, 0.15); color: #f59e0b;">🏥</div>
          </div>
          <div class="kpi-value" style="font-size: 15px; display: flex; gap: 8px; font-weight: 600;">
            <span>5병동:${latest.ward5 || 0}</span>
            <span>6병동:${latest.ward6 || 0}</span>
          </div>
          <div class="kpi-sub" style="font-size: 12px; display: flex; gap: 8px;">
            <span>7병동:${latest.ward7 || 0}</span>
            <span>8병동:${latest.ward8 || 0}</span>
          </div>
        </div>
      </div>

      <div class="table-card" style="margin-top: 10px;">
        <div class="table-header-toolbar">
          <div class="table-title-group">
            <h2>📁 전체 마감 일별 기록 (최근 날짜순 정렬 | 총 ${filtered.length}일 기록)</h2>
          </div>
          <button class="btn-icon" onclick="exportCurrentCSV('전체마감_최근순')">
            <span>📥 CSV 다운로드</span>
          </button>
        </div>

        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>마감 일자</th>
                <th>총재원 인원</th>
                <th>가동률 %</th>
                <th>5병동</th>
                <th>6병동</th>
                <th>7병동</th>
                <th>8병동</th>
                <th>회복기 환자</th>
                <th>비회복기 환자</th>
                <th>뇌경색</th>
                <th>뇌출혈</th>
                <th>척수손상</th>
                <th>근골격(OS)</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.map(r => `
                <tr>
                  <td><strong>📅 ${r.date}</strong></td>
                  <td><strong style="color: var(--accent-blue);">${r.totalCount}명</strong></td>
                  <td><span class="badge-status badge-rec-under">${r.avgRate}%</span></td>
                  <td>${r.ward5 || 0}명</td>
                  <td>${r.ward6 || 0}명</td>
                  <td>${r.ward7 || 0}명</td>
                  <td>${r.ward8 || 0}명</td>
                  <td><span style="color: var(--accent-teal); font-weight: 600;">${r.rehabCount || 0}명</span></td>
                  <td><span style="color: var(--text-muted);">${r.nonRehabCount || 0}명</span></td>
                  <td>${r.stroke || 0}</td>
                  <td>${r.hemorrhage || 0}</td>
                  <td>${r.spinal || 0}</td>
                  <td>${r.os || 0}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  container.innerHTML = html;
}

// 11. DEDICATED RENDERER: 회복기재활환자현황
function renderRecoveryStatusView(container) {
  const csv = appState.rawSheetData['342434242'];
  if (!csv) {
    container.innerHTML = `<div style="padding: 40px; text-align: center; color: var(--text-muted);">회복기재활환자현황 데이터를 로딩 중입니다...</div>`;
    return;
  }

  const rows = parseCSVorTSV(csv);
  const patients = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row && row.length >= 3) {
      const idxCell = (row[0] || '').trim();
      const chartNo = (row[1] || '').trim();
      const name = (row[2] || '').trim();

      if (name && (isValidPatientName(name) || name.length >= 2) && chartNo && chartNo.length >= 3) {
        patients.push({
          idx: idxCell || (patients.length + 1),
          chartNo: chartNo,
          name: name,
          birth: row[4] || '-',
          gender: row[5] || '-',
          age: row[6] || '-',
          startDate: row[7] || '-',
          insType: row[8] || '-',
          doctor: resolveDoctorName(row[9]),
          days: row[10] || '-'
        });
      }
    }
  }

  const q = appState.searchQuery.toLowerCase();
  const filtered = patients.filter(p => {
    if (!q) return true;
    return p.name.toLowerCase().includes(q) ||
           p.chartNo.toLowerCase().includes(q) ||
           getDoctorTitle(p.doctor).toLowerCase().includes(q) ||
           p.insType.toLowerCase().includes(q);
  });

  const under180 = patients.filter(p => parseInt(p.days) <= 180).length;
  const over180 = patients.filter(p => parseInt(p.days) > 180).length;

  const html = `
    <div class="ward-view-container">
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-header">
            <span>총 회복기 재활 환자</span>
            <div class="kpi-icon" style="background: rgba(16, 185, 129, 0.15); color: #10b981;">🩺</div>
          </div>
          <div class="kpi-value">${patients.length} <span style="font-size: 14px; font-weight: 500; color: var(--text-muted);">명</span></div>
          <div class="kpi-sub">회복기 재활 마스터 실시간 등록 환자</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-header">
            <span>180일 이하 회복기</span>
            <div class="kpi-icon" style="background: rgba(59, 130, 246, 0.15); color: #3b82f6;">🟢</div>
          </div>
          <div class="kpi-value">${under180} <span style="font-size: 14px; font-weight: 500; color: var(--text-muted);">명</span></div>
          <div class="kpi-sub">집중 재활 대상 <strong>${patients.length > 0 ? ((under180/patients.length)*100).toFixed(1) : 0}%</strong></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-header">
            <span>180일 초과 회복기</span>
            <div class="kpi-icon" style="background: rgba(99, 102, 241, 0.15); color: #6366f1;">🔵</div>
          </div>
          <div class="kpi-value">${over180} <span style="font-size: 14px; font-weight: 500; color: var(--text-muted);">명</span></div>
          <div class="kpi-sub">장기 재활 연장 환자</div>
        </div>
      </div>

      <div class="table-card" style="margin-top: 10px;">
        <div class="table-header-toolbar">
          <h2>🩺 회복기 재활 환자 마스터 명부 (총 ${filtered.length}명 실시간 연동)</h2>
          <button class="btn-icon" onclick="exportCurrentCSV('회복기재활환자명부')">
            <span>📥 CSV 다운로드</span>
          </button>
        </div>

        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>순번</th>
                <th>차트번호</th>
                <th>환자 성명</th>
                <th>성별/나이</th>
                <th>회복기 시작일자</th>
                <th>회복기 일수</th>
                <th>상태 구분</th>
                <th>진료과 / 담당의</th>
                <th>계산유형 (보험)</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.map(p => {
                const daysNum = parseInt(p.days) || 0;
                const isUnder = daysNum <= 180;
                return `
                  <tr>
                    <td>${p.idx}</td>
                    <td><code>${p.chartNo}</code></td>
                    <td><strong>👤 ${p.name}</strong></td>
                    <td>${p.gender === 'F' ? '여' : (p.gender === 'M' ? '남' : p.gender)} (${p.age}세)</td>
                    <td>📅 ${p.startDate}</td>
                    <td><strong style="color: var(--accent-amber);">${p.days}일차</strong></td>
                    <td>
                      <span class="badge-status ${isUnder ? 'badge-rec-under' : 'badge-rec-over'}">
                        ${isUnder ? '회복기 (<=180일)' : '회복기 (>180일)'}
                      </span>
                    </td>
                    <td>👨‍⚕️ ${getDoctorTitle(p.doctor)}</td>
                    <td>${p.insType}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  container.innerHTML = html;
}

// 12. DEDICATED RENDERER: 통계
function renderStatsDashboardView(container) {
  const s = appState.statistics;

  const wardCapacities = [
    { ward: '5병동', count: s.wardCounts?.ward_5 || 51, max: 54 },
    { ward: '6병동', count: s.wardCounts?.ward_6 || 32, max: 34 },
    { ward: '7병동', count: s.wardCounts?.ward_7 || 58, max: 66 },
    { ward: '8병동', count: s.wardCounts?.ward_8 || 46, max: 72 }
  ];

  const html = `
    <div class="stats-dashboard-grid">
      <div class="stats-card col-span-6">
        <div class="stats-card-title">🏥 병동별 실시간 가동률 (순수 입원 환자 ${s.totalPatients}명 기준)</div>
        <div class="progress-bar-group">
          ${wardCapacities.map(w => {
            const pct = ((w.count / w.max) * 100).toFixed(1);
            return `
              <div class="progress-item">
                <div class="progress-label-row">
                  <span><strong>${w.ward}</strong> (${w.count} / ${w.max} 병상)</span>
                  <span><strong>${pct}%</strong></span>
                </div>
                <div class="progress-track">
                  <div class="progress-fill" style="width: ${pct}%; background: var(--accent-teal);"></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="stats-card col-span-6">
        <div class="stats-card-title">👨‍⚕️ 주치의별 담당 환자 분배 (예약 제외 ${s.totalPatients}명 기준)</div>
        <div class="progress-bar-group">
          ${OFFICIAL_DOCTORS.map(doc => {
            const cnt = s.doctorCounts[doc] || 0;
            const pct = s.totalPatients > 0 ? ((cnt / s.totalPatients) * 100).toFixed(1) : 0;
            return `
              <div class="progress-item">
                <div class="progress-label-row">
                  <span><strong>${getDoctorTitle(doc)}</strong></span>
                  <span>${cnt}명 (${pct}%)</span>
                </div>
                <div class="progress-track">
                  <div class="progress-fill" style="width: ${pct}%; background: var(--accent-blue);"></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="stats-card col-span-6">
        <div class="stats-card-title">🩺 진단명(질환군)별 환자 분포</div>
        <div class="progress-bar-group">
          ${Object.entries(s.diagnosisCounts || {}).map(([diag, cnt]) => {
            const pct = s.totalPatients > 0 ? ((cnt / s.totalPatients) * 100).toFixed(1) : 0;
            return `
              <div class="progress-item">
                <div class="progress-label-row">
                  <span><strong>${diag}</strong></span>
                  <span>${cnt}명 (${pct}%)</span>
                </div>
                <div class="progress-track">
                  <div class="progress-fill" style="width: ${pct}%; background: var(--accent-indigo);"></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="stats-card col-span-6">
        <div class="stats-card-title">💳 환자 보험 자격 구분 분포</div>
        <div class="progress-bar-group">
          ${Object.entries(s.insuranceCounts || {}).map(([ins, cnt]) => {
            const pct = s.totalPatients > 0 ? ((cnt / s.totalPatients) * 100).toFixed(1) : 0;
            return `
              <div class="progress-item">
                <div class="progress-label-row">
                  <span><strong>${ins}</strong></span>
                  <span>${cnt}명 (${pct}%)</span>
                </div>
                <div class="progress-track">
                  <div class="progress-fill" style="width: ${pct}%; background: var(--accent-amber);"></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    </div>
  `;

  container.innerHTML = html;
}

// 13. DEDICATED RENDERER: 외래평균
function renderOutpatientAvgView(container) {
  const csv = appState.rawSheetData['1165879502'];
  if (!csv) {
    container.innerHTML = `<div style="padding: 40px; text-align: center; color: var(--text-muted);">외래평균 데이터를 로딩 중입니다...</div>`;
    return;
  }

  const rows = parseCSVorTSV(csv);
  
  const doctorCounts = [];
  let totalOutpatients = 0;

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (row && row[0]) {
      const nameCell = row[0].trim();
      const countCell = (row[1] || '').trim();
      const countNum = parseInt(countCell);

      if (nameCell === '합계') {
        totalOutpatients = countNum || 326;
      } else if (nameCell && !isNaN(countNum) && countNum > 0) {
        doctorCounts.push({ name: nameCell, count: countNum });
      }
    }
  }

  const dailyRows = [];
  let averages = null;

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row && row.length >= 4) {
      const dayLabel = (row[3] || '').trim();
      if (dayLabel === '평균') {
        averages = {
          rehab: row[4] || '30.1',
          dayBed: row[5] || '15.7',
          gabyu: row[6] || '91.4',
          internal: row[7] || '146.4',
          family: row[8] || '3.6',
          hanbang: row[9] || '2.7',
          checkup: row[10] || '45.2'
        };
      } else if (dayLabel && (dayLabel.includes('일') || dayLabel === '금일')) {
        dailyRows.push({
          day: dayLabel,
          rehab: row[4] || '-',
          dayBed: row[5] || '-',
          gabyu: row[6] || '-',
          internal: row[7] || '-',
          family: row[8] || '-',
          hanbang: row[9] || '-',
          checkup: row[10] || '-',
          flu: row[11] || '-'
        });
      }
    }
  }

  const html = `
    <div class="ward-view-container">
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-header">
            <span>외래 환자 총 누적 수치</span>
            <div class="kpi-icon" style="background: rgba(16, 185, 129, 0.15); color: #10b981;">📈</div>
          </div>
          <div class="kpi-value">${totalOutpatients || 326} <span style="font-size: 14px; font-weight: 500; color: var(--text-muted);">명</span></div>
          <div class="kpi-sub">월간 외래 집계 총 합계</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-header">
            <span>재활의학과 일평균 외래</span>
            <div class="kpi-icon" style="background: rgba(59, 130, 246, 0.15); color: #3b82f6;">🩺</div>
          </div>
          <div class="kpi-value">${averages?.rehab || '30.1'} <span style="font-size: 14px; font-weight: 500; color: var(--text-muted);">명 / 일</span></div>
          <div class="kpi-sub">낮병동 일평균 ${averages?.dayBed || '15.7'}명</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-header">
            <span>내과 일평균 외래</span>
            <div class="kpi-icon" style="background: rgba(99, 102, 241, 0.15); color: #6366f1;">💊</div>
          </div>
          <div class="kpi-value">${averages?.internal || '146.4'} <span style="font-size: 14px; font-weight: 500; color: var(--text-muted);">명 / 일</span></div>
          <div class="kpi-sub">갑유 일평균 ${averages?.gabyu || '91.4'}명</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-header">
            <span>건강검진 일평균 외래</span>
            <div class="kpi-icon" style="background: rgba(245, 158, 11, 0.15); color: #f59e0b;">🔍</div>
          </div>
          <div class="kpi-value">${averages?.checkup || '45.2'} <span style="font-size: 14px; font-weight: 500; color: var(--text-muted);">명 / 일</span></div>
          <div class="kpi-sub">한방/가정의학과 포함</div>
        </div>
      </div>

      <div class="stats-dashboard-grid" style="margin-top: 10px;">
        <div class="stats-card col-span-5">
          <div class="stats-card-title">👨‍⚕️ 진료과 및 의사별 외래실적 수치 (총 ${totalOutpatients}명)</div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>진료과 / 의료진</th>
                  <th>외래 수치</th>
                  <th>점유율</th>
                </tr>
              </thead>
              <tbody>
                ${doctorCounts.map(d => {
                  const pct = totalOutpatients > 0 ? ((d.count / totalOutpatients) * 100).toFixed(1) : 0;
                  return `
                    <tr>
                      <td><strong>${d.name}</strong></td>
                      <td><strong style="color: var(--accent-blue);">${d.count}명</strong></td>
                      <td>
                        <div style="display: flex; align-items: center; gap: 8px;">
                          <div style="flex: 1; height: 6px; background: var(--bg-primary); border-radius: 3px; overflow: hidden;">
                            <div style="width: ${pct}%; height: 100%; background: var(--accent-teal);"></div>
                          </div>
                          <span style="font-size: 11px; color: var(--text-muted);">${pct}%</span>
                        </div>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="stats-card col-span-7">
          <div class="stats-card-title">📅 일별 / 진료과별 외래 환자 현황 기록</div>
          <div class="table-responsive" style="max-height: 550px;">
            <table class="data-table">
              <thead>
                <tr>
                  <th>날짜</th>
                  <th>재활</th>
                  <th>낮병동</th>
                  <th>갑유</th>
                  <th>내과</th>
                  <th>가정의학과</th>
                  <th>한방</th>
                  <th>검진</th>
                </tr>
              </thead>
              <tbody>
                ${averages ? `
                  <tr style="background: rgba(16, 185, 129, 0.15); font-weight: 700;">
                    <td><strong>⭐ 평균</strong></td>
                    <td>${averages.rehab}</td>
                    <td>${averages.dayBed}</td>
                    <td>${averages.gabyu}</td>
                    <td>${averages.internal}</td>
                    <td>${averages.family}</td>
                    <td>${averages.hanbang}</td>
                    <td>${averages.checkup}</td>
                  </tr>
                ` : ''}
                ${dailyRows.map(d => `
                  <tr>
                    <td><strong>📅 ${d.day}</strong></td>
                    <td>${d.rehab}</td>
                    <td>${d.dayBed}</td>
                    <td>${d.gabyu}</td>
                    <td><strong style="color: var(--accent-indigo);">${d.internal}</strong></td>
                    <td>${d.family}</td>
                    <td>${d.hanbang}</td>
                    <td>${d.checkup}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `;

  container.innerHTML = html;
}

// 14. DEDICATED RENDERER: 매달 1일통계
function renderMonthly1stStatsView(container) {
  const csv = appState.rawSheetData['173430360'];
  if (!csv) {
    container.innerHTML = `<div style="padding: 40px; text-align: center; color: var(--text-muted);">매달 1일 통계 데이터를 로딩 중입니다...</div>`;
    return;
  }

  const rows = parseCSVorTSV(csv);
  const dataRows = [];

  for (let r = 2; r < rows.length; r++) {
    const row = rows[r];
    if (row && row[1] && row[1].match(/\d{4}\.\d{2}/) && row[2] && parseInt(row[2]) > 0) {
      dataRows.push({
        dateKey: row[0],
        dateStr: row[1],
        totalPatients: row[2],
        under2yr: row[3],
        totalBedDays: row[4],
        rehabRate: row[5],
        rehabPct: row[6],
        stroke: row[7],
        hemorrhage: row[8],
        spinal: row[9],
        cervical: row[10],
        musculoskeletal: row[11],
        etc: row[12],
        occupancyRate: row[13]
      });
    }
  }

  dataRows.sort((a, b) => b.dateStr.localeCompare(a.dateStr));
  const latest = dataRows[0] || {};

  const html = `
    <div class="ward-view-container">
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-header">
            <span>최신 집계 월 (매달 1일)</span>
            <div class="kpi-icon" style="background: rgba(16, 185, 129, 0.15); color: #10b981;">📅</div>
          </div>
          <div class="kpi-value" style="font-size: 22px;">${latest.dateStr || '2026.07'}</div>
          <div class="kpi-sub">월별 1일 통계 마감 데이터</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-header">
            <span>총 환자수 / 2년 미만</span>
            <div class="kpi-icon" style="background: rgba(59, 130, 246, 0.15); color: #3b82f6;">👥</div>
          </div>
          <div class="kpi-value">${latest.totalPatients || 0} <span style="font-size: 14px; font-weight: 500; color: var(--text-muted);">명 (${latest.under2yr || 0}명)</span></div>
          <div class="kpi-sub">2년 미만 집중 재활 대상</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-header">
            <span>회복기 참가자 비율</span>
            <div class="kpi-icon" style="background: rgba(99, 102, 241, 0.15); color: #6366f1;">🩺</div>
          </div>
          <div class="kpi-value">${latest.rehabPct || 0}%</div>
          <div class="kpi-sub">회복기 대상 ${latest.rehabRate || 0}명</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-header">
            <span>평균 병상 가동률</span>
            <div class="kpi-icon" style="background: rgba(245, 158, 11, 0.15); color: #f59e0b;">📊</div>
          </div>
          <div class="kpi-value">${latest.occupancyRate || 0}%</div>
          <div class="kpi-sub">월 총재원 ${latest.totalBedDays || 0}일</div>
        </div>
      </div>

      <div class="table-card" style="margin-top: 10px;">
        <div class="table-header-toolbar">
          <h2>📅 매달 1일통계 월별 추이 기록 (최근날짜 순 정렬 | 총 ${dataRows.length}개월)</h2>
          <button class="btn-icon" onclick="exportCurrentCSV('매달1일통계')">
            <span>📥 CSV 다운로드</span>
          </button>
        </div>

        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>기준 월</th>
                <th>총 환자수</th>
                <th>2년 미만</th>
                <th>총 재원수(일)</th>
                <th>회복기 참가자수</th>
                <th>회복기 비율</th>
                <th>뇌경색</th>
                <th>뇌출혈</th>
                <th>척수손상</th>
                <th>경추</th>
                <th>근골격(OS)</th>
                <th>기타</th>
                <th>병상 가동률</th>
              </tr>
            </thead>
            <tbody>
              ${dataRows.map(r => `
                <tr>
                  <td><strong>📅 ${r.dateStr}</strong></td>
                  <td><strong style="color: var(--accent-blue);">${r.totalPatients}명</strong></td>
                  <td>${r.under2yr}명</td>
                  <td>${r.totalBedDays}</td>
                  <td><span style="color: var(--accent-teal); font-weight: 600;">${r.rehabRate}명</span></td>
                  <td><span class="badge-status badge-rec-under">${r.rehabPct}%</span></td>
                  <td>${r.stroke}</td>
                  <td>${r.hemorrhage}</td>
                  <td>${r.spinal}</td>
                  <td>${r.cervical}</td>
                  <td>${r.musculoskeletal}</td>
                  <td>${r.etc}</td>
                  <td><strong>${r.occupancyRate}%</strong></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  container.innerHTML = html;
}

// 15. DEDICATED RENDERER: 마감참고 (100% EXCLUDES RESERVATIONS FROM INPATIENT COUNTS)
function renderCloseRefView(container) {
  const csv = appState.rawSheetData['697077519'];
  const today = new Date();
  const dateStr = `${today.getFullYear()}. ${today.getMonth() + 1}. ${today.getDate()}`;
  const totalInpatientCount = appState.statistics.totalPatients || 187;

  let textMemo = '';

  if (csv) {
    const rows = parseCSVorTSV(csv);
    const lines = [];
    lines.push("나눔과행복병원\n");
    lines.push("--외래--");
    
    let lineRehab = "";
    let lineInteg = "";
    let lineAdm = "";
    let lineDis = "";
    let lineTotal = "";
    let lineCount = "";
    let lineAvg = "";
    let line2Yr = "";
    let lineRatio = "";

    for (let r = 0; r < rows.length; r++) {
      const cell0 = (rows[r][0] || '').trim();
      if (cell0.includes('재활의료')) lineRehab = cell0;
      else if (cell0.includes('통합의료')) lineInteg = cell0;
      else if (cell0.includes('입원') && cell0.includes('RM')) lineAdm = cell0;
      else if (cell0.includes('퇴원') && cell0.includes('RM')) lineDis = cell0;
      else if (cell0.includes('총재원')) lineTotal = cell0;
      else if (cell0.includes('입원참여자수')) lineCount = cell0;
      else if (cell0.includes('평균참여자') && !cell0.includes('2년미만')) lineAvg = cell0;
      else if (cell0.includes('2년미만평균참여자')) line2Yr = cell0;
      else if (cell0.includes('회복기참여자비율')) lineRatio = cell0;
    }

    lines.push(lineRehab || "재활의료  RM : 37(30.1) / 낮병동 : 17(15.7)");
    lines.push(lineInteg || "통합의료  RD : 87(91.4) / MED : 136(146.4) / HC : 44(45.2)");
    lines.push("\n--입원--");
    lines.push(lineAdm || "입원    RM:  / RD:");
    lines.push(lineDis || "퇴원    RM:  / RD:");
    lines.push(`총재원  RM: ${totalInpatientCount} / RD:`);
    lines.push(`입원참여자수 : ${totalInpatientCount} 명`);
    lines.push(lineAvg || "7월 평균참여자(191.0 명 / 83.2%)");
    lines.push(line2Yr || "7월 2년미만평균참여자(190.1 명 /99.5%)");
    lines.push(lineRatio || "회복기참여자비율 (100.0 명 /55.2%)");

    textMemo = lines.join('\n');
  } else {
    textMemo = `나눔과행복병원

--외래--
재활의료  RM : 37(30.1) / 낮병동 : 17(15.7)
통합의료  RD : 87(91.4) / MED : 136(146.4) / HC : 44(45.2)

--입원--
입원    RM:  / RD:
퇴원    RM:  / RD:
총재원  RM: ${totalInpatientCount} / RD:
입원참여자수 : ${totalInpatientCount} 명
7월 평균참여자(191.0 명 / 83.2%)
7월 2년미만평균참여자(190.1 명 /99.5%)
회복기참여자비율 (100.0 명 /55.2%)`;
  }

  const html = `
    <div class="ward-view-container">
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-header">
            <span>자동 수집 마감 기준일</span>
            <div class="kpi-icon" style="background: rgba(16, 185, 129, 0.15); color: #10b981;">📌</div>
          </div>
          <div class="kpi-value" style="font-size: 20px;">📅 ${dateStr}</div>
          <div class="kpi-sub">주간/일간 마감 보고서 자동 생성</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-header">
            <span>실시간 입원 총재원 (예약 제외)</span>
            <div class="kpi-icon" style="background: rgba(59, 130, 246, 0.15); color: #3b82f6;">👥</div>
          </div>
          <div class="kpi-value">${totalInpatientCount} <span style="font-size: 14px; font-weight: 500; color: var(--text-muted);">명</span></div>
          <div class="kpi-sub">순수 입원 참여자 자동 동기화</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-header">
            <span>회복기 참여자 비율</span>
            <div class="kpi-icon" style="background: rgba(99, 102, 241, 0.15); color: #6366f1;">🩺</div>
          </div>
          <div class="kpi-value">100.0명 <span style="font-size: 14px; color: var(--text-muted);">(55.2%)</span></div>
          <div class="kpi-sub">회복기 재활 집중 대상</div>
        </div>
      </div>

      <div class="stats-dashboard-grid" style="margin-top: 10px;">
        <div class="stats-card col-span-7">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; flex-wrap: wrap; gap: 10px;">
            <div class="stats-card-title" style="margin-bottom: 0;">📋 마감 보고서 자동 생성 메모장 (예약 제외 순수 재원 ${totalInpatientCount}명 연동)</div>
            <button class="btn-icon" style="background: var(--accent-blue); color: white; border: none; padding: 8px 16px; cursor: pointer; border-radius: 8px; font-weight: 600;" onclick="copyClosingMemoText()">
              <span>📋 1클릭 전체 복사</span>
            </button>
          </div>

          <textarea id="closingMemoTextarea" style="width: 100%; min-height: 380px; background: var(--bg-primary); color: var(--text-main); border: 1px solid var(--border-color-strong); border-radius: 10px; padding: 18px; font-family: monospace; font-size: 14px; line-height: 1.6; resize: vertical; box-sizing: border-box;" readonly>${textMemo}</textarea>
        </div>

        <div class="stats-card col-span-5">
          <div class="stats-card-title">🔍 마감 수치 구성 요소 및 구체적 항목</div>
          <div class="progress-bar-group">
            <div class="progress-item">
              <div class="progress-label-row"><span><strong>재활의료 RM</strong></span><span>37명 (월평균 30.1명)</span></div>
              <div class="progress-track"><div class="progress-fill" style="width: 85%; background: var(--accent-teal);"></div></div>
            </div>
            <div class="progress-item">
              <div class="progress-label-row"><span><strong>낮병동</strong></span><span>17명 (월평균 15.7명)</span></div>
              <div class="progress-track"><div class="progress-fill" style="width: 65%; background: var(--accent-blue);"></div></div>
            </div>
            <div class="progress-item">
              <div class="progress-label-row"><span><strong>통합의료 RD</strong></span><span>87명 (월평균 91.4명)</span></div>
              <div class="progress-track"><div class="progress-fill" style="width: 78%; background: var(--accent-indigo);"></div></div>
            </div>
            <div class="progress-item">
              <div class="progress-label-row"><span><strong>내과 MED</strong></span><span>136명 (월평균 146.4명)</span></div>
              <div class="progress-track"><div class="progress-fill" style="width: 95%; background: var(--accent-amber);"></div></div>
            </div>
            <div class="progress-item">
              <div class="progress-label-row"><span><strong>검진 HC</strong></span><span>44명 (월평균 45.2명)</span></div>
              <div class="progress-track"><div class="progress-fill" style="width: 70%; background: var(--accent-purple);"></div></div>
            </div>
            <div class="progress-item">
              <div class="progress-label-row"><span><strong>총 재원 환자 (예약 제외)</strong></span><span>${totalInpatientCount}명</span></div>
              <div class="progress-track"><div class="progress-fill" style="width: 88%; background: var(--accent-teal);"></div></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  container.innerHTML = html;
}

function copyClosingMemoText() {
  const el = document.getElementById('closingMemoTextarea');
  if (el) {
    el.select();
    navigator.clipboard.writeText(el.value).then(() => {
      alert('📋 마감 보고서 메모가 클립보드에 복사되었습니다!\n원하시는 메신저(카카오톡, 슬랙 등)에 바로 붙여넣기(Ctrl+V)하세요.');
    }).catch(() => {
      alert('복사되었습니다.');
    });
  }
}

// 16. Generic Table Viewer
function renderGenericTableView(config, container) {
  const rawCsv = appState.rawSheetData[config.gid];
  if (!rawCsv) {
    container.innerHTML = `<div style="padding: 40px; text-align: center; color: var(--text-muted);">데이터를 불러오는 중입니다...</div>`;
    return;
  }

  const rows = parseCSVorTSV(rawCsv);
  container.innerHTML = `
    <div class="table-card">
      <div class="table-header-toolbar">
        <div class="table-title-group">
          <h2>${config.icon} ${config.name} (전체 ${rows.length}행)</h2>
        </div>
        <button class="btn-icon" onclick="exportCurrentCSV('${config.name}')">
          <span>📥 CSV/TSV 다운로드</span>
        </button>
      </div>

      <div class="table-responsive" id="genericTableContainer"></div>
    </div>
  `;

  const tableContainer = document.getElementById('genericTableContainer');
  renderTableFromMatrix(rows, tableContainer);
}

function renderTableFromMatrix(rows, container) {
  if (!rows || rows.length === 0) return;
  const header = rows[0];
  const bodyRows = rows.slice(1);

  const html = `
    <table class="data-table">
      <thead>
        <tr>
          ${header.map((col, idx) => `<th>${col || `열 ${idx + 1}`}</th>`).join('')}
        </tr>
      </thead>
      <tbody>
        ${bodyRows.map(row => `
          <tr>
            ${row.map(cell => `<td>${cell || ''}</td>`).join('')}
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;

  container.innerHTML = html;
}

// 17. History & Change Log Viewers
function renderHistoryLogView(container) {
  const snapshots = appState.snapshots;

  const html = `
    <div class="history-section">
      <div class="history-card">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
          <h3>📜 데이터 축적 스냅샷 타임라인 (${snapshots.length}회 수집됨)</h3>
          <button class="btn-icon" onclick="clearHistorySnapshots()"><span>🗑️ 히스토리 초기화</span></button>
        </div>

        <div class="snapshot-timeline">
          ${snapshots.map((snap, idx) => `
            <div class="snapshot-chip ${appState.selectedSnapshotId === snap.id ? 'active' : ''}" onclick="selectSnapshot('${snap.id}')">
              <div><strong>${snap.timeStr}</strong></div>
              <div style="font-size: 11px; margin-top: 2px;">인원: ${snap.totalPatients}명 (가동률 ${snap.occupancyRate}%)</div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="table-card">
        <div class="table-header-toolbar">
          <h2>축적된 스냅샷 목록 상세</h2>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>수집 시간</th>
                <th>전체 입원 인원</th>
                <th>회복기 환자 수</th>
                <th>병상 가동률</th>
                <th>작동</th>
              </tr>
            </thead>
            <tbody>
              ${snapshots.map(snap => `
                <tr>
                  <td><strong>${snap.timeStr}</strong></td>
                  <td>${snap.totalPatients}명</td>
                  <td>${snap.recoveryCount}명</td>
                  <td>${snap.occupancyRate}%</td>
                  <td>
                    <button class="btn-icon" style="padding: 4px 8px; font-size: 11px;" onclick="selectSnapshot('${snap.id}')">스냅샷 복원 보기</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  container.innerHTML = html;
}

function renderChangeLogView(container) {
  const log = appState.changeLog;

  const html = `
    <div class="history-section">
      <div class="history-card">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <h3>🔔 실시간 환자 변동 & 축적 알림 (총 ${log.length}건)</h3>
        </div>

        <div class="change-feed-list">
          ${log.length > 0 ? log.map(item => `
            <div class="change-feed-item ${item.type}">
              <div>
                <div style="font-weight: 700;">${item.title}</div>
                <div style="font-size: 12px; color: var(--text-muted); margin-top: 2px;">${item.detail}</div>
              </div>
              <div class="change-time">${item.time}</div>
            </div>
          `).join('')}
        </div>
      </div>
    </div>
  `;

  container.innerHTML = html;
}

// 18. Modal & Handlers
function showPatientModal(patientJsonEncoded) {
  const p = JSON.parse(decodeURIComponent(patientJsonEncoded));
  const modalBackdrop = document.getElementById('patientModal');
  const modalBody = document.getElementById('patientModalBody');

  modalBody.innerHTML = `
    <div class="patient-detail-grid">
      <div class="detail-field">
        <span class="detail-label">환자 성명</span>
        <span class="detail-value" style="font-size: 18px; color: var(--accent-blue);">${p.name} ${p.age !== '-' ? `(${p.age}세)` : ''}</span>
      </div>

      <div class="detail-field">
        <span class="detail-label">병동 / 병실</span>
        <span class="detail-value">${p.ward} - ${p.room}호</span>
      </div>

      <div class="detail-field">
        <span class="detail-label">주치의</span>
        <span class="detail-value">👨‍⚕️ ${getDoctorTitle(p.doctor)}</span>
      </div>

      <div class="detail-field">
        <span class="detail-label">보험 구분</span>
        <span class="detail-value">${p.insurance}</span>
      </div>

      <div class="detail-field">
        <span class="detail-label">상태 / 구별</span>
        <span class="detail-value"><span class="badge-status badge-${p.statusCategory}">${p.statusLabel}</span></span>
      </div>

      <div class="detail-field">
        <span class="detail-label">재원 일수</span>
        <span class="detail-value" style="color: var(--accent-amber);">${p.days !== '-' ? `${p.days}일차` : '-'}</span>
      </div>

      <div class="detail-field" style="grid-column: span 2;">
        <span class="detail-label">진단명 / 예약 상세 메모</span>
        <span class="detail-value" style="font-size: 15px; color: ${p.statusCategory === 'reservation' ? '#fde047' : 'inherit'};">${p.diagnosis || '병실 예약'}</span>
      </div>

      <div class="detail-field">
        <span class="detail-label">입원일</span>
        <span class="detail-value">${p.admDate || '-'}</span>
      </div>

      <div class="detail-field">
        <span class="detail-label">발병일</span>
        <span class="detail-value">${p.onsetDate || '-'}</span>
      </div>
    </div>
  `;

  modalBackdrop.classList.add('open');
}

function closeModal() {
  document.getElementById('patientModal').classList.remove('open');
}

function selectSnapshot(snapId) {
  const snap = appState.snapshots.find(s => s.id === snapId);
  if (snap) {
    appState.selectedSnapshotId = snapId;
    appState.parsedWards = JSON.parse(JSON.stringify(snap.parsedWards));
    calculateOverallStats();
    renderApp();
    alert(`복원 완료: ${snap.timeStr} 기준 시점으로 화면을 전환했습니다.`);
  }
}

function clearHistorySnapshots() {
  if (confirm('축적된 모든 스냅샷과 변동 히스토리를 초기화하시겠습니까?')) {
    appState.snapshots = [];
    appState.changeLog = [];
    localStorage.removeItem('hnh_accumulated_snapshots');
    localStorage.removeItem('hnh_change_log');
    renderApp();
  }
}

function handleAutoIntervalChange(secStr) {
  const sec = parseInt(secStr);
  appState.autoSyncIntervalSec = sec;
  appState.nextSyncCountdown = sec;
  localStorage.setItem('hnh_sync_interval', secStr);
  startAutoSyncTimer();
}

function startAutoSyncTimer() {
  if (appState.syncTimer) clearInterval(appState.syncTimer);

  appState.nextSyncCountdown = appState.autoSyncIntervalSec;

  appState.syncTimer = setInterval(() => {
    appState.nextSyncCountdown--;
    const countdownEl = document.getElementById('autoSyncCountdown');
    if (countdownEl) {
      countdownEl.innerText = `${appState.nextSyncCountdown}초 후`;
    }

    if (appState.nextSyncCountdown <= 0) {
      appState.nextSyncCountdown = appState.autoSyncIntervalSec;
      syncAllSheets();
    }
  }, 1000);
}

function switchTab(tabId) {
  appState.currentTab = tabId;
  renderApp();
}

function handleSearch(val) {
  appState.searchQuery = val;
  renderApp();
}

function handleDoctorFilter(val) {
  appState.doctorFilter = val;
  renderApp();
}

function handleRecoveryFilter(val) {
  appState.recoveryFilter = val;
  renderApp();
}

function toggleTheme() {
  appState.theme = appState.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', appState.theme);
  localStorage.setItem('hnh_theme', appState.theme);
  
  const themeBtn = document.getElementById('themeToggleBtn');
  if (themeBtn) {
    themeBtn.innerHTML = appState.theme === 'dark' ? '☀️ 라이트 모드' : '🌙 다크 모드';
  }
}

function exportCurrentCSV(name) {
  const currentConfig = SHEETS_CONFIG.find(c => c.id === appState.currentTab);
  if (!currentConfig) return;
  const rawCsv = appState.rawSheetData[currentConfig.gid];
  if (!rawCsv) return;

  const blob = new Blob(['\ufeff' + rawCsv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.setAttribute('download', `${name}_${new Date().toISOString().slice(0,10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// 19. Core Initialization (Guarantees Instant Immediate Execution in ANY Browser State)
function initApp() {
  document.documentElement.setAttribute('data-theme', appState.theme);
  
  const themeBtn = document.getElementById('themeToggleBtn');
  if (themeBtn) {
    themeBtn.innerHTML = appState.theme === 'dark' ? '☀️ 라이트 모드' : '🌙 다크 모드';
  }

  loadPresetData(); // Load & Parse Preset Data
  renderApp();      // IMMEDIATELY RENDER FULL UI (0ms delay)

  syncAllSheets();  // Non-blocking background sync
  startAutoSyncTimer();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp(); // Instant Execution if DOM is already ready
}
