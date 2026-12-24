// Days and times as the office sees them. Everything in the database is an instant or a plain date.
const timeZone = process.env.OFFICE_TIME_ZONE || Intl.DateTimeFormat().resolvedOptions().timeZone

export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
export const clock = (at: Date) => at.toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' })
export const dateAndClock = (at: Date) => at.toLocaleString('en-GB', { timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// A route date has no time zone, so these two count in UTC.
export const longDay = (date: string) => new Date(date).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })
export const shiftDay = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10)
