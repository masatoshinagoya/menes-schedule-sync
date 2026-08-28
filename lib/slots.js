/**
 * Convert a per-therapist array of 30-min slot booleans (true = available)
 * into contiguous { start, end } ranges, using the site's own slot labels
 * for `times` (so labels like "24:00" pass through unchanged).
 *
 * times:  ["10:00", "10:30", ..., "23:30"]  (slot start labels, in order)
 * slots:  [false, false, true, true, ...]   (same length as times)
 */
function slotsToRanges(times, slots) {
  if (times.length !== slots.length) {
    throw new Error(`times/slots length mismatch: ${times.length} vs ${slots.length}`);
  }

  const ranges = [];
  let start = null;

  for (let i = 0; i < slots.length; i++) {
    if (slots[i] && start === null) {
      start = times[i];
    }
    const runEndsHere = slots[i] && (i === slots.length - 1 || !slots[i + 1]);
    if (runEndsHere) {
      const end = times[i + 1] ?? addMinutes(times[i], 30);
      ranges.push({ start, end });
      start = null;
    }
  }

  return ranges;
}

function addMinutes(hhmm, minutes) {
  const [h, m] = hhmm.split(':').map(Number);
  const total = h * 60 + m + minutes;
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

module.exports = { slotsToRanges, addMinutes };
