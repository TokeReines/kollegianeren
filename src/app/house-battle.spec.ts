import {Timestamp} from 'firebase/firestore';
import {HouseBattle, canSignUp, houseBoard, houseMoves, takesPart} from './interfaces/house-battle';

const NOW = Date.UTC(2026, 11, 31, 21);
const battle = (extra: Partial<HouseBattle> = {}): HouseBattle => ({
  id: 'b', title: 'Nytår', category: 'beer', who: 'all', participants: [], scores: {},
  from: Timestamp.fromMillis(NOW - 3600e3), to: Timestamp.fromMillis(NOW + 3600e3), createdAt: Timestamp.fromMillis(NOW - 7200e3), ...extra,
});
const residents = [{id: 'a', name: 'Anna', room: '101'}, {id: 'b', name: 'Bo', room: '102'}, {id: 'c', name: 'Carl', room: '103'}];

describe('battles inside the kitchen', () => {
  it('counts a sale for the buyers who take part, while it is on and for what it counts', () => {
    const open = battle({id: 'open', who: 'open', participants: ['a']});
    const moves = houseMoves([battle(), open], {category: 'beer'}, 2, ['a', 'b'], NOW);
    expect(moves.map(m => [m.battle.id, m.userIds])).toEqual([['b', ['a', 'b']], ['open', ['a']]]);
    expect(houseMoves([battle()], {category: 'soda'}, 1, ['a'], NOW)).toEqual([]);
    expect(houseMoves([battle({category: 'all'})], {category: null}, 1, ['a'], NOW)).toHaveLength(1);
    expect(houseMoves([battle()], {category: 'beer'}, 1, ['a'], NOW + 3600e3)).toEqual([]);
    expect(houseMoves([battle()], {category: 'beer'}, 1, ['a'], NOW - 3600e3 - 1)).toEqual([]);
    expect(houseMoves([battle({who: 'chosen', participants: ['c']})], {category: 'beer'}, 1, ['a', 'b'], NOW)).toEqual([]);
  });

  it('takes a purchase back for the one who bought it, at the time it was bought', () => {
    const moves = houseMoves([battle()], {category: 'beer'}, -1, ['a'], NOW - 60e3);
    expect(moves.map(m => m.userIds)).toEqual([['a']]);
  });

  it('shows everyone taking part, also at 0, and only buyers when everyone is in', () => {
    const chosen = houseBoard(battle({who: 'chosen', participants: ['c', 'a'], scores: {a: 3, b: 9}}), residents);
    expect(chosen.map(r => [r.resident.name, r.score, r.rank])).toEqual([['Anna', 3, 1], ['Carl', 0, 2]]);
    const all = houseBoard(battle({scores: {a: 2, b: 2, c: 0}}), residents);
    expect(all.map(r => [r.resident.name, r.rank])).toEqual([['Anna', 1], ['Bo', 1]]);
  });

  it('leaves out a resident who is no longer on the buy page, and never shows less than 0', () => {
    const rows = houseBoard(battle({who: 'open', participants: ['a', 'gone'], scores: {a: -1, gone: 5}}), residents);
    expect(rows.map(r => [r.userId, r.score])).toEqual([['a', 0]]);
  });

  it('lets residents sign up for an open one until it ends', () => {
    const open = battle({who: 'open', participants: ['a']});
    expect(canSignUp(open, residents, NOW)).toEqual(['b', 'c']);
    expect(canSignUp(open, residents, NOW + 3600e3)).toEqual([]);
    expect(canSignUp(battle({who: 'chosen', participants: ['a']}), residents, NOW)).toEqual([]);
    expect(takesPart(open, 'b')).toBe(false);
    expect(takesPart(battle(), 'b')).toBe(true);
  });
});
