const fs = require('fs');
const path = require('path');

function anonymizeRoster(srcFile, dstFile, windowVar) {
  const content = fs.readFileSync(srcFile, 'utf8');
  const prefix = `window.${windowVar} = `;
  if (!content.startsWith(prefix)) {
    throw new Error(`File ${srcFile} does not start with expected prefix ${prefix}`);
  }
  const jsonStr = content.slice(prefix.length).replace(/;\s*$/, '');
  const departments = JSON.parse(jsonStr);

  let empCount = 0;
  for (const dept of departments) {
    if (!Array.isArray(dept.employees)) continue;
    for (const emp of dept.employees) {
      empCount++;
      const id = emp.punc || emp.sl || empCount;
      emp.name = `Staff Member ${id}`;
      emp.phone = `980000${String(id).padStart(4, '0')}`.slice(0, 10);
      emp.email = `emp${id}@demo.yashhonda.local`;
      emp.emePerson = '';
      emp.emeContact = '';
      if (emp.dob) emp.dob = '01-01-1990';
    }
  }

  const output = `${prefix}${JSON.stringify(departments)};\n`;
  fs.writeFileSync(dstFile, output, 'utf8');
  console.log(`[ANONYMIZED] ${srcFile} -> ${dstFile} (${empCount} employees processed)`);
}

const yashRosterPath = path.resolve(__dirname, '../frontend/public/data/seed-roster.js');
anonymizeRoster(yashRosterPath, yashRosterPath, 'DEFAULT_YASH_DEPARTMENTS');

const hairportRosterPath = path.resolve(__dirname, '../frontend/public/data/hairport-seed.js');
anonymizeRoster(hairportRosterPath, hairportRosterPath, 'DEFAULT_HAIRPORT_DEPARTMENTS');
