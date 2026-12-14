import {Timestamp} from 'firebase/firestore';
import {
  PARTY_STALE_DAYS, Party, autoEnd, guestMessage, guestName, guestRow, hasBought, hostGroups, isGuestPurchase, liveGuests, newGuestId, partyStale,
  partyState, partySums, partySummary, reopenEnd,
} from './interfaces/party';

const NOW = Date.UTC(2026, 11, 31, 21);
const party = (extra: Partial<Party> = {}): Party => ({
  id: 'p1', title: 'Nytårsfest', from: Timestamp.fromMillis(NOW - 3600e3), to: Timestamp.fromMillis(NOW + 9 * 3600e3),
  guests: {e1: {name: 'Emil', hostId: 'a'}, s1: {name: 'Sofie', hostId: 'a'}, j1: {name: 'Jonas', hostId: 'b'}},
  tally: {e1: {units: 14, kr: 90}, j1: {units: 11, kr: 72}}, paid: {}, createdAt: Timestamp.fromMillis(NOW - 7200e3), ...extra,
});
const residents = [{id: 'b', name: 'Bo', room: '334'}, {id: 'a', name: 'Anna', room: '328'}];

describe('parties with guests', () => {
  it('is on until it ends, and only then are its guests on the buy page', () => {
    expect(partyState(party(), NOW)).toBe('live');
    expect(partyState(party(), NOW + 9 * 3600e3)).toBe('ended');
    expect(liveGuests([party()], NOW).map(g => g.name)).toEqual(['Emil', 'Jonas', 'Sofie']);
    expect(liveGuests([party()], NOW + 10 * 3600e3)).toEqual([]);
    // Started by the server's clock: a screen whose clock is behind still has the guests at once.
    expect(partyState(party(), NOW - 3600e3 - 1)).toBe('live');
    expect(liveGuests([party({id: 'p2', from: Timestamp.fromMillis(NOW + 60e3)})], NOW).map(g => g.name)).toEqual(['Emil', 'Jonas', 'Sofie']);
  });

  it('lists the guests under their hosts, hosts by room and guests by name', () => {
    const groups = hostGroups(party(), residents);
    expect(groups.map(g => [g.host?.room, g.guests.map(r => r.name)])).toEqual([['328', ['Emil', 'Sofie']], ['334', ['Jonas']]]);
    // A host who has moved out comes last, with the guests still there.
    const gone = hostGroups(party(), residents.filter(r => r.id !== 'a'));
    expect(gone.map(g => g.host?.room ?? null)).toEqual(['334', null]);
    expect(gone[1].guests).toHaveLength(2);
  });

  it('adds up what the guests bought, and what they have paid their hosts back', () => {
    expect(partySums(party())).toEqual({guests: 3, units: 25, kr: 162, paid: 0, owed: 162});
    const ticked = party({paid: {e1: null}});
    expect(partySums(ticked)).toEqual({guests: 3, units: 25, kr: 162, paid: 90, owed: 72});
    expect(guestRow(ticked, 'e1')).toMatchObject({name: 'Emil', units: 14, kr: 90, paid: true});
    // Per host too.
    expect(hostGroups(ticked, residents).map(g => [g.host?.room, g.sums.kr, g.sums.owed])).toEqual([['328', 90, 0], ['334', 72, 72]]);
    // Prices that are not whole øre add up to the øre.
    expect(partySums(party({tally: {e1: {units: 3, kr: 0.1 + 0.2}}})).kr).toBe(0.3);
  });

  it('counts a guest as having bought only what still counts', () => {
    expect(hasBought(guestRow(party(), 'e1'))).toBe(true);
    expect(hasBought(guestRow(party(), 's1'))).toBe(false);
    expect(hasBought(guestRow(party({tally: {s1: {units: 0, kr: 0}}}), 's1'))).toBe(false);
  });

  it('tells a guest\'s purchase on the host by the party and the guest on it', () => {
    expect(isGuestPurchase({party: 'p1', guest: 'e1'})).toBe(true);
    expect(isGuestPurchase({party: 'p1'})).toBe(false);
    expect(isGuestPurchase({})).toBe(false);
  });

  it('hands the buy page each guest with their party and host', () => {
    expect(liveGuests([party()], NOW)[0]).toEqual({partyId: 'p1', partyTitle: 'Nytårsfest', guestId: 'e1', name: 'Emil', hostId: 'a'});
  });

  it('reminds about a party stopped more than three months ago, and only then', () => {
    const stopped = (daysAgo: number) => ({to: Timestamp.fromMillis(NOW - daysAgo * 864e5)});
    expect(partyStale(stopped(PARTY_STALE_DAYS + 1), NOW)).toBe(true);
    expect(partyStale(stopped(PARTY_STALE_DAYS - 1), NOW)).toBe(false);
  });

  it('takes a guest\'s name trimmed, and not one already at the party', () => {
    expect(guestName(party(), '  Maja   Holm ')).toBe('Maja Holm');
    expect(guestName(party(), 'emil')).toBeNull();
    expect(guestName(party(), '   ')).toBeNull();
    expect(guestName(null, 'Emil')).toBe('Emil');
    expect(guestName(null, 'x'.repeat(60))).toHaveLength(40);
  });

  it('makes guest ids of letters and digits only', () => {
    for (let i = 0; i < 20; i++) {
      expect(newGuestId()).toMatch(/^[a-z0-9]{8}$/);
    }
    expect(newGuestId(() => 0.999999)).toBe('99999999');
  });

  it('runs until stopped, and only stops by itself at the first noon at least 12 hours on', () => {
    const local = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
    // A night's party, started in the evening or after midnight: the next noon.
    expect(autoEnd(local(31, 19))).toBe(local(32, 12));
    expect(autoEnd(local(32, 1, 30))).toBe(local(33, 12));
    // Started in the morning: not two hours later, but the day after.
    expect(autoEnd(local(31, 10))).toBe(local(32, 12));
    expect(autoEnd(local(31, 0))).toBe(local(31, 12));
  });

  it('opens again until the next noon, within 72 hours of the start', () => {
    const local = (d: number, h: number) => new Date(2026, 11, d, h).getTime();
    const started = (ms: number) => ({from: Timestamp.fromMillis(ms)});
    expect(reopenEnd(started(local(31, 19)), local(31, 23))).toBe(local(32, 12));
    expect(reopenEnd(started(local(29, 10)), local(31, 23))).toBe(local(29, 10) + 72 * 3600e3);
    expect(reopenEnd(started(local(28, 19)), local(31, 23))).toBeNull();
  });

  it('writes the host\'s message to a guest, by first name', () => {
    const one: Record<string, string> = {PARTY_MESSAGE: 'Hej {name}.'};
    expect(guestMessage({name: 'Mads Ravn', units: 1, kr: 14}, 'Fest', k => one[k])).toBe('Hej Mads.');
    const texts: Record<string, string> = {PARTY_MESSAGE: 'Hej {name}. Tak for sidst til {party}. Du købte {units} stk. for {kr} kr. på min regning.'};
    expect(guestMessage(guestRow(party(), 'j1'), 'Nytårsfest', k => texts[k]))
      .toBe('Hej Jonas. Tak for sidst til Nytårsfest. Du købte 11 stk. for 72,00 kr. på min regning.');
  });

  it('sums the party up as text, per host or for all, with who has paid', () => {
    const texts: Record<string, string> = {
      PARTY_SUMMARY_HOST: 'Vært: {host}', PARTY_SUMMARY_GUEST: '{name}: {units} stk., {kr} kr.', PARTY_SUMMARY_SUM: 'I alt: {units} stk., {kr} kr.',
      PARTY_SUMMARY_OWED: 'mangler {kr} kr.', PARTY_SUMMARY_ALL_PAID: 'alle har betalt', PARTY_SUMMARY_TOTAL: 'Hele festen.', PARTY_PAID_ME: 'betalt',
      PARTY_NOTHING: 'Intet købt endnu', PARTY_HOST_GONE: 'en beboer, der er flyttet',
    };
    const groups = hostGroups(party({paid: {e1: null}}), residents);
    expect(partySummary('Nytårsfest', 'tor. 31/12', [groups[0]], k => texts[k])).toBe([
      '🎉 Nytårsfest, tor. 31/12', '', 'Vært: 328 Anna', '', 'Emil: 14 stk., 90,00 kr. ✅ betalt', '', 'I alt: 14 stk., 90,00 kr. · alle har betalt',
    ].join('\n'));
    const all = partySummary('Nytårsfest', 'tor. 31/12', groups, k => texts[k]);
    expect(all).toContain('Vært: 334 Bo\n\nJonas: 11 stk., 72,00 kr.\n\nI alt: 11 stk., 72,00 kr. · mangler 72,00 kr.');
    expect(all.endsWith('Hele festen. I alt: 25 stk., 162,00 kr. · mangler 72,00 kr.')).toBe(true);
    // Sofie bought nothing and is left out.
    expect(all).not.toContain('Sofie');
  });
});
