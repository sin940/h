const fs = require('fs');

// Mock window
global.window = {};
require('./preset_data.js');

const data = window.PRESET_SHEET_DATA;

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

const wardGids = {
  '5병동': '1313908459',
  '6병동': '1659937826',
  '7병동': '860963806',
  '8병동': '1123889925'
};

let totalPatients = 0;
const results = [];

Object.keys(wardGids).forEach(wardName => {
  const gid = wardGids[wardName];
  const tsv = data[gid] || '';
  const lines = tsv.split('\n').map(line => line.split('\t').map(s => s.trim()));

  let count = 0;
  lines.forEach(row => {
    // Left side
    for (let c = 0; c <= Math.min(row.length - 2, 8); c++) {
      const c1 = (row[c] || '').trim();
      const c2 = (row[c + 1] || '').trim();
      const ageNum = parseInt(c2);
      if (isValidPatientName(c1) && !isNaN(ageNum) && ageNum >= 10 && ageNum <= 110) {
        count++;
        break;
      }
    }
    // Right side
    for (let c = 11; c <= Math.min(row.length - 2, 20); c++) {
      const c1 = (row[c] || '').trim();
      const c2 = (row[c + 1] || '').trim();
      const ageNum = parseInt(c2);
      if (isValidPatientName(c1) && !isNaN(ageNum) && ageNum >= 10 && ageNum <= 110) {
        count++;
        break;
      }
    }
  });

  totalPatients += count;
  results.push(`${wardName}: ${count}명`);
});

const output = `TOTAL INPATIENT COUNT: ${totalPatients}명\n` + results.join(' | ');
fs.writeFileSync('node_counts_report.txt', output, 'utf8');
console.log('NODE PARSE COMPLETE!');
