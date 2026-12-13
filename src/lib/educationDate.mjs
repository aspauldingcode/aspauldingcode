const monthYear = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** Graduation is the only date on the public education entry. */
export function expectedGraduation(iso = '') {
  if (!/^\d{4}-(?:0[1-9]|1[0-2])-\d{2}$/.test(iso)) return '';
  const date = new Date(iso);
  return Number.isNaN(date.valueOf()) ? '' : `Expected ${monthYear.format(date)}`;
}
