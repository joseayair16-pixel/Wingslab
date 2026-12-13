const mexicoTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Mexico_City',
  year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric',
  hour12: false,
});

const mexicoDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Mexico_City',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function getMexicoCityTimeInfo(date: Date) {
  const parts = mexicoTimeFormatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }

  const year = parseInt(map.year, 10);
  const month = parseInt(map.month, 10) - 1;
  const day = parseInt(map.day, 10);
  const hour = parseInt(map.hour, 10) % 24;
  const minute = parseInt(map.minute, 10);

  const mxDate = new Date(year, month, day, hour, minute);
  const currentDay = mxDate.getDay();
  const currentTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const nowMins = hour * 60 + minute;

  return { currentDay, currentTime, nowMins };
}

export function getMexicoDateKey(date: Date): string {
  return mexicoDateFormatter.format(date);
}
