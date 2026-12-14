// A Danish semester as a key: "2027-1" (forår, February to July) or "2026-2" (efterår, August to
// January), so they sort by time. January belongs to the autumn before it. By UTC month, the same as the app's semesterOf
// (src/app/interfaces/kollegiet.ts): keep the two alike.
function semesterOf(ms) {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  if (m === 0) return `${y - 1}-2`;
  return m >= 7 ? `${y}-2` : `${y}-1`;
}

module.exports = { semesterOf };
