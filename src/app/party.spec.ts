import {Timestamp} from 'firebase/firestore';
import {
  GUESTS_ID, Party, autoEnd, canClose, guestMessage, guestName, guestRow, hostGroups, isGuestMove, isGuestPurchase, isSettled, liveGuests, moveLines,
  newGuestId, openOnParties, partySums, partyState, partyUnused, reopenEnd,
} from './interfaces/party';

const NOW = Date.UTC(2026, 11, 31, 21);
const party = (extra: Partial<Party> = {}): Party => ({
  id: 'p1', title: 'Nytårsfest', from: Timestamp.fromMillis(NOW - 3600e3), to: Timestamp.fromMillis(NOW + 9 * 3600e3),
  guests: {e1: {name: 'Emil', hostId: 'a'}, s1: {name: 'Sofie', hostId: 'a'}, j1: {name: 'Jonas', hostId: 'b'}},
  tally: {e1: {units: 14, kr: 90}, j1: {units: 11, kr: 72}}, settled: {}, createdAt: Timestamp.fromMillis(NOW - 7200e3), ...extra,
});
const residents = [{id: 'b', name: 'Bo', room: '334'}, {id: 'a', name: 'Anna', room: '328'}];

describe('parties with guests', () => {
  it('is on between its times, and only then are its guests on the buy page', () => {
    expect(partyState(party(), NOW)).toBe('live');
    expect(partyState(party(), NOW - 3600e3 - 1)).toBe('upcoming');
    expect(partyState(party(), NOW + 9 * 3600e3)).toBe('ended');
    expect(liveGuests([party()], NOW).map(g => g.name)).toEqual(['Emil', 'Jonas', 'Sofie']);
    expect(liveGuests([party()], NOW + 10 * 3600e3)).toEqual([]);
    expect(liveGuests([party({id: 'p2', from: Timestamp.fromMillis(NOW + 3600e3)})], NOW)).toEqual([]);
  });

  it('lists the guests under their hosts, hosts by room and guests by name', () => {
    const groups = hostGroups(party(), residents);
    expect(groups.map(g => [g.host?.room, g.guests.map(r => r.name)])).toEqual([['328', ['Emil', 'Sofie']], ['334', ['Jonas']]]);
    // A host who has moved out comes last, with the guests still there.
    const gone = hostGroups(party(), residents.filter(r => r.id !== 'a'));
    expect(gone.map(g => g.host?.room ?? null)).toEqual(['334', null]);
    expect(gone[1].guests).toHaveLength(2);
  });

  it('adds up what the guests bought, paid and still owe', () => {
    expect(partySums(party())).toEqual({guests: 3, units: 25, kr: 162, paid: 0, moved: 0, open: 162});
    const settled = party({settled: {e1: {how: 'paid', kr: 90, at: null}, j1: {how: 'host', kr: 72, at: null}}});
    expect(partySums(settled)).toEqual({guests: 3, units: 25, kr: 162, paid: 90, moved: 72, open: 0});
    expect(openOnParties([party(), settled])).toBe(162);
  });

  it('shows a purchase after settling as a difference, and one taken back as a negative one', () => {
    const p = party({settled: {e1: {how: 'paid', kr: 84, at: null}, j1: {how: 'paid', kr: 78, at: null}}});
    expect(guestRow(p, 'e1').open).toBe(6);
    expect(guestRow(p, 'j1').open).toBe(-6);
    expect(isSettled(guestRow(p, 'e1'))).toBe(false);
    // Nothing bought is nothing to settle.
    expect(guestRow(p, 's1')).toMatchObject({units: 0, kr: 0, open: 0, settled: null});
    expect(isSettled(guestRow(p, 's1'))).toBe(true);
  });

  it('can be closed only when every guest is settled; one nobody bought at always', () => {
    expect(canClose(party())).toBe(false);
    expect(canClose(party({settled: {e1: {how: 'paid', kr: 90, at: null}}}))).toBe(false);
    expect(canClose(party({settled: {e1: {how: 'paid', kr: 90, at: null}, j1: {how: 'host', kr: 72, at: null}}}))).toBe(true);
    expect(canClose(party({tally: {}}))).toBe(true);
    // Prices that are not whole øre still settle.
    expect(canClose(party({tally: {e1: {units: 3, kr: 0.1 + 0.2}}, settled: {e1: {how: 'paid', kr: 0.3, at: null}}}))).toBe(true);
  });

  it('moves a guest to the host as a pair of lines that add up to nothing', () => {
    const [host, guests] = moveLines('p1', 'j1', 72, {id: 'b', name: 'Bo', room: '334'});
    expect(host).toMatchObject({productId: 'fest-p1-j1', amount: 1, price: 72, userId: 'b', userName: 'Bo', userRoom: '334'});
    expect(guests).toMatchObject({productId: 'fest-p1-j1', amount: 0, price: -72, userId: GUESTS_ID, userRoom: null});
    expect(host.price + guests.price).toBe(0);
    expect(isGuestMove(host)).toBe(true);
    expect(isGuestMove({productId: 'madklub-2026-12-31'})).toBe(false);
    expect(isGuestMove({productId: 'abc'})).toBe(false);
  });

  it('tells a guest\'s own purchase from a resident\'s and from a move line', () => {
    expect(isGuestPurchase({userId: GUESTS_ID, party: 'p1'})).toBe(true);
    expect(isGuestPurchase({userId: GUESTS_ID})).toBe(false);
    expect(isGuestPurchase({userId: 'a', party: 'p1'})).toBe(false);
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

  it('counts a party as unused when nothing bought still counts and nobody is settled', () => {
    expect(partyUnused({tally: {}, settled: {}})).toBe(true);
    expect(partyUnused({tally: {a: {units: 0, kr: 0}}, settled: {}})).toBe(true);
    expect(partyUnused({tally: {a: {units: 1, kr: 7}}, settled: {}})).toBe(false);
    expect(partyUnused({tally: {a: {units: 0, kr: 0}}, settled: {a: {how: 'paid', kr: 7, at: Timestamp.now()}}})).toBe(false);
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

  it('writes the message to a guest, with the number only when the kitchen has one', () => {
    const texts: Record<string, string> = {
      PARTY_MESSAGE_OWE: 'Hej {name}. Tak for sidst til {party}. Du købte {units} stk. for {kr} kr.',
      PARTY_MESSAGE_PAY: 'Send beløbet på MobilePay til {number}.', PARTY_MESSAGE_THANKS: 'Tak!',
    };
    const row = guestRow(party(), 'j1');
    expect(guestMessage(row, 'Nytårsfest', ' 12 34 56 78 ', k => texts[k]))
      .toBe('Hej Jonas. Tak for sidst til Nytårsfest. Du købte 11 stk. for 72,00 kr. Send beløbet på MobilePay til 12 34 56 78. Tak!');
    expect(guestMessage(row, 'Nytårsfest', '', k => texts[k])).toBe('Hej Jonas. Tak for sidst til Nytårsfest. Du købte 11 stk. for 72,00 kr. Tak!');
  });
});
