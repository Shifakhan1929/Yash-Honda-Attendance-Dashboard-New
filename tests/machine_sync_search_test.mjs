import assert from 'node:assert/strict';
import {
  evaluateSyncSearch,
  formatPastedSyncQuery,
  normalizeNumericPin,
  parseSyncSearchQuery
} from '../frontend/src/utils/machineSyncSearch.js';

const MOCK_USERS = [
  { pin: '1', name: 'Aarav Patel', alreadyExists: true },
  { pin: '2', name: 'Bhavna Shah', alreadyExists: true },
  { pin: '14', name: 'Charan Singh', alreadyExists: false },
  { pin: '45', name: 'Deepak Verma', alreadyExists: false },
  { pin: '51', name: 'Esha Gupta', alreadyExists: false },
  { pin: '389', name: 'Farhan Khan', alreadyExists: false },
  { pin: '0736', name: 'Gaurav Mehta', alreadyExists: false },
  { pin: '1736', name: 'Harsh Joshi', alreadyExists: false },
  { pin: '3447', name: 'Ishaan Rao', alreadyExists: true },
  { pin: '6378', name: 'Jaya Nair', alreadyExists: false },
  { pin: '73602', name: 'Karan Malhotra', alreadyExists: false },
  { pin: '2001', name: 'Anita Rai', alreadyExists: false },
  { pin: '2002', name: 'Rahul Kumar', alreadyExists: false }
];

// 1. Random comma-separated Punch IDs must match exact normalized IDs (no substring false positives like 736 -> 1736/73602)
{
  const res = evaluateSyncSearch(MOCK_USERS, '3447, 673002, 736, 389, 6378');
  assert.equal(res.isBulkMode, true);
  assert.deepEqual(
    res.matchedUsers.map((u) => u.pin).sort(),
    ['0736', '3447', '389', '6378']
  );
  assert.equal(res.requestedPinCount, 5);
  assert.equal(res.matchedPinCount, 4);
  assert.deepEqual(res.missingPins, ['673002']);
}

// 2. Space-separated random IDs & # prefixes
{
  const res = evaluateSyncSearch(MOCK_USERS, '#3447 389 #736');
  assert.equal(res.isBulkMode, true);
  assert.deepEqual(
    res.matchedUsers.map((u) => u.pin).sort(),
    ['0736', '3447', '389']
  );
  assert.deepEqual(res.missingPins, []);
}

// 3. Numeric ranges (1-51) + mixed range/ID/name
{
  const rangeRes = evaluateSyncSearch(MOCK_USERS, '1-51');
  assert.equal(rangeRes.isBulkMode, true);
  assert.deepEqual(
    rangeRes.matchedUsers.map((u) => u.pin),
    ['1', '2', '14', '45', '51']
  );
  assert.equal(rangeRes.requestedPinCount, 51);
  assert.equal(rangeRes.matchedPinCount, 5);
  assert.equal(rangeRes.missingPins.length, 46);

  const mixedRes = evaluateSyncSearch(MOCK_USERS, '1-15, 45, rahul');
  assert.equal(mixedRes.isBulkMode, true);
  assert.deepEqual(
    mixedRes.matchedUsers.map((u) => u.pin),
    ['1', '2', '14', '45', '2002']
  );
  // 1..15 (15) + 45 (1) = 16 numeric IDs; 4 matched (1, 2, 14, 45)
  assert.equal(mixedRes.requestedPinCount, 16);
  assert.equal(mixedRes.matchedPinCount, 4);
}

// 4. Multi-word employee name search stays together instead of splitting on space
{
  const parsed = parseSyncSearchQuery('anita rai');
  assert.equal(parsed.isBulkMode, false);
  assert.deepEqual(parsed.textTokens, ['anita rai']);
  const nameRes = evaluateSyncSearch(MOCK_USERS, 'anita rai');
  assert.deepEqual(
    nameRes.matchedUsers.map((u) => u.pin),
    ['2001']
  );
  assert.deepEqual(nameRes.missingPins, []);
}

// 5. Excel vertical column paste normalization
{
  const formatted = formatPastedSyncQuery('3447\r\n673002\r\n736\r\n389\r\n6378\r\n');
  assert.equal(formatted, '3447, 673002, 736, 389, 6378');
  assert.equal(formatPastedSyncQuery('3447\r\n'), null);
  assert.equal(normalizeNumericPin('#00736'), '736');
  assert.equal(normalizeNumericPin('000'), '0');
}

// 6. Reverse & oversized range guard (no OOM, safe bounds)
{
  const rev = evaluateSyncSearch(MOCK_USERS, '51-40');
  assert.deepEqual(
    rev.matchedUsers.map((u) => u.pin),
    ['45', '51']
  );
  const huge = evaluateSyncSearch(MOCK_USERS, '1-999999');
  assert.ok(huge.matchedUsers.length >= 1);
  assert.equal(huge.missingPins.length, 0);
}

console.log('machine_sync_search_test: ALL ASSERTIONS PASSED');
