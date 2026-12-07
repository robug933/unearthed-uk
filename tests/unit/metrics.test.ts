import { describe, expect, it } from 'vitest';
import { daysBetween, listingMetrics, maxDate, median, minDate } from '../../src/lib/metrics.ts';

describe('dates', () => {
  it('counts whole UTC days, across month, year and DST boundaries', () => {
    expect(daysBetween('2026-01-01', '2026-01-01')).toBe(0);
    expect(daysBetween('2026-01-31', '2026-02-01')).toBe(1);
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2); // UK clocks change 29 March
    expect(daysBetween('2025-12-31', '2026-01-01')).toBe(1);
    expect(daysBetween('2026-01-10', '2026-01-01')).toBe(-9);
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2); // leap year
  });
  it('rejects bad dates', () => {
    expect(() => daysBetween('2026-13-01', '2026-01-01')).toThrow();
  });
  it('finds min and max dates, skipping blanks', () => {
    expect(minDate(['2026-05-01', undefined, '2026-01-02'])).toBe('2026-01-02');
    expect(maxDate([undefined, '2026-05-01', '2026-01-02'])).toBe('2026-05-01');
    expect(minDate([])).toBeUndefined();
  });
});

describe('median', () => {
  it('handles odd, even and empty lists', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([7])).toBe(7);
    expect(median([])).toBeUndefined();
  });
});

describe('listingMetrics', () => {
  const live = (date: string) => ({ date, status: 'live' as const });
  const removed = (date: string) => ({ date, status: 'removed' as const });

  it('counts days on sale since first reported while live', () => {
    const m = listingMetrics([live('2026-11-01'), live('2026-10-01')], '2026-09-15', '2026-12-01');
    expect(m).toMatchObject({ status: 'live', lastChecked: '2026-11-01', lastConfirmedLive: '2026-11-01', daysOnSaleSinceReported: 77 });
    expect(m.daysToRemoval).toBeUndefined();
  });

  it('has no counter if never reported', () => {
    expect(listingMetrics([live('2026-11-01')], undefined, '2026-12-01').daysOnSaleSinceReported).toBeUndefined();
  });

  it('measures days to removal from first report to the first check that saw it gone', () => {
    const m = listingMetrics([live('2026-09-10'), removed('2026-09-20'), removed('2026-10-20')], '2026-09-09', '2026-12-01');
    expect(m).toMatchObject({ status: 'removed', removedOn: '2026-09-20', daysToRemoval: 11 });
    expect(m.daysOnSaleSinceReported).toBeUndefined();
  });

  it('uses the latest removal after a relisting', () => {
    const m = listingMetrics([removed('2026-09-20'), live('2026-10-01'), removed('2026-10-15')], '2026-09-01', '2026-12-01');
    expect(m).toMatchObject({ status: 'removed', removedOn: '2026-10-15', daysToRemoval: 44 });
  });

  it('treats unavailable as neither live nor removed', () => {
    const m = listingMetrics([live('2026-10-01'), { date: '2026-11-01', status: 'unavailable' }], '2026-09-01', '2026-12-01');
    expect(m.status).toBe('unavailable');
    expect(m.daysOnSaleSinceReported).toBeUndefined();
    expect(m.daysToRemoval).toBeUndefined();
  });

  it('is unknown with no checks', () => {
    expect(listingMetrics([], '2026-09-01', '2026-12-01').status).toBe('unknown');
  });
});
