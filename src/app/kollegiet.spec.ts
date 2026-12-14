import {Timestamp} from 'firebase/firestore';
import {
  Battle, KEvent, Kudos, Post, Standing, Tally, addTick, badgeList, kudosSummary, battleState, burst, during, earnedAchievements, highfiveId, isInvited, kollegietNotices, newsNotices,
  canRenew, pastSeasons, seasonSummary, semesterOf, noteEndsAt, noteUp, notesUp, pollId, renewedUntil, rsvpCounts, saleUnits, score, scoreboard, sortNotices, threads,
} from './interfaces/kollegiet';
import {Proposal, proposalNotices, sortProposals} from './interfaces/proposal';

const T = (ms: number) => Timestamp.fromMillis(ms);
const NOW = Date.UTC(2026, 9, 2, 20, 0);
const H = 3600e3;

const battle = (extra: Partial<Battle> = {}): Battle => ({
  id: 'b', kitchenId: 'A', title: 'Fredagsøl', metric: 'beer', from: T(NOW - H), to: T(NOW + H), invited: 'all',
  participants: ['A', 'B', 'C'], createdAt: T(NOW - 2 * H), ...extra,
});
const tally = (id: string, value: number, ticks: [number, number][] = [], total?: number): Tally =>
  ({id, value, total, ticks: ticks.map(([at, n]) => ({at: T(at), n})), updatedAt: T(NOW)});

describe('kollegiet battles', () => {
  it('is upcoming, live or ended by the clock', () => {
    expect(battleState(battle(), NOW - 2 * H)).toBe('upcoming');
    expect(battleState(battle(), NOW)).toBe('live');
    expect(battleState(battle(), NOW + H)).toBe('ended');
    expect(during(battle(), NOW - H)).toBe(true);
    expect(during(battle(), NOW + H)).toBe(false);
  });

  it('ranks kitchens by score, ties share a rank, with the burst of the last 20 minutes', () => {
    const rows = scoreboard(battle(), [
      tally('A', 12, [[NOW - 5 * 60e3, 6], [NOW - 30 * 60e3, 6]]),
      tally('B', 20, [[NOW - 60e3, 20]]),
      tally('C', 12),
    ], NOW);
    expect(rows.map(r => [r.kitchenId, r.rank, r.burst])).toEqual([['B', 1, 20], ['A', 2, 6], ['C', 2, 0]]);
  });

  it('uses the settled result once there is one, and kitchens without a tally score 0', () => {
    const settled = battle({result: {scores: {A: 30, B: 10}, winners: ['A'], settledAt: T(NOW)}});
    expect(scoreboard(settled, [tally('B', 99)], NOW).map(r => [r.kitchenId, r.score])).toEqual([['A', 30], ['B', 10], ['C', 0]]);
  });

  it('scores plant-based dinners as a share', () => {
    expect(score('plantMeals', tally('A', 3, [], 4))).toBe(75);
    expect(score('plantMeals', tally('A', 0, [], 0))).toBe(0);
    expect(score('beer', undefined)).toBe(0);
  });

  it('counts a sale for drinks always and for beer only when it is beer', () => {
    expect(saleUnits('drinks', {category: 'soda'}, 3)).toBe(3);
    expect(saleUnits('beer', {category: 'beer'}, 3)).toBe(3);
    expect(saleUnits('beer', {category: 'soda'}, 3)).toBe(0);
    expect(saleUnits('beer', {}, 3)).toBe(0);
    expect(saleUnits('gym', {category: 'beer'}, 3)).toBe(0);
  });

  it('keeps the last 30 ticks', () => {
    let ticks = addTick(undefined, 1, T(NOW));
    for (let i = 0; i < 40; i++) {
      ticks = addTick(ticks, i, T(NOW + i));
    }
    expect(ticks.length).toBe(30);
    expect(ticks[29].n).toBe(39);
    expect(burst(ticks, NOW + 60e3)).toBe(Array.from({length: 30}, (_, i) => i + 10).reduce((a, b) => a + b, 0));
  });

  it('earns live achievements once, for the right metric', () => {
    expect(earnedAchievements({metric: 'beer'}, {value: 60}, new Set())).toEqual(['firstBattle', 'beer50']);
    expect(earnedAchievements({metric: 'beer'}, {value: 120}, new Set(['firstBattle', 'beer50']))).toEqual(['beer100']);
    expect(earnedAchievements({metric: 'gym'}, {value: 0}, new Set())).toEqual([]);
  });
});

describe('kollegiet board', () => {
  const post = (id: string, at: number, parentId: string | null = null): Post =>
    ({id, kitchenId: 'A', text: id, to: null, parentId, createdAt: T(at)});

  it('groups replies under their post, the thread with the newest activity first', () => {
    const t = threads([post('old', NOW - 3 * H), post('new', NOW - H), post('r2', NOW, 'old'), post('r1', NOW - 2 * H, 'old')]);
    expect(t.map(x => x.post.id)).toEqual(['old', 'new']);
    expect(t[0].replies.map(r => r.id)).toEqual(['r1', 'r2']);
  });

  it('takes a note down 14 days after the last word in it, unless its kitchen kept it up', () => {
    const D = 24 * H;
    const [quiet] = threads([post('n', NOW - 15 * D)]);
    expect(noteUp(quiet, NOW)).toBe(false);
    // A reply brings it back: 14 days from the reply.
    const [talked] = threads([post('n', NOW - 15 * D), post('r', NOW - 2 * D, 'n')]);
    expect(noteEndsAt(talked)).toBe(NOW + 12 * D);
    expect(noteUp(talked, NOW)).toBe(true);
    // Kept up ("Forlæng"): up to keepUntil, even with no word in it since.
    const [kept] = threads([{...post('n', NOW - 40 * D), keepUntil: T(NOW + 5 * D)}]);
    expect(noteUp(kept, NOW)).toBe(true);
    expect(noteEndsAt(kept)).toBe(NOW + 5 * D);
    // keepUntil never shortens it.
    const [fresh] = threads([{...post('n', NOW), keepUntil: T(NOW + D)}]);
    expect(noteEndsAt(fresh)).toBe(NOW + 14 * D);
  });

  it('counts only the notes a kitchen still has up, not its expired ones or its replies', () => {
    const D = 24 * H;
    const posts = [post('old', NOW - 20 * D), post('new', NOW - D), post('r', NOW, 'old'), {...post('b', NOW), kitchenId: 'B'}];
    // The reply brings "old" back up; B's note is B's.
    expect(notesUp(posts, 'A', NOW)).toBe(2);
    expect(notesUp([post('old', NOW - 20 * D), post('new', NOW - D)], 'A', NOW)).toBe(1);
    expect(notesUp(posts, 'C', NOW)).toBe(0);
  });

  it('offers Forlæng once 14 days or less are left, for a month from now', () => {
    const D = 24 * H;
    expect(canRenew(threads([post('n', NOW)])[0], NOW)).toBe(true);
    expect(canRenew(threads([{...post('n', NOW), keepUntil: T(renewedUntil(NOW))}])[0], NOW)).toBe(false);
    expect(canRenew(threads([{...post('n', NOW), keepUntil: T(NOW + 14 * D)}])[0], NOW)).toBe(true);
    expect(renewedUntil(NOW)).toBe(NOW + 30 * D);
  });

  it('counts the answers to an event', () => {
    expect(rsvpCounts({rsvp: {A: 'yes', B: 'yes', C: 'maybe'}})).toEqual({yes: 2, maybe: 1, no: 0});
  });

  it('invites everyone or a list, never the kitchen itself', () => {
    expect(isInvited({invited: 'all', kitchenId: 'A'}, 'B')).toBe(true);
    expect(isInvited({invited: 'all', kitchenId: 'A'}, 'A')).toBe(false);
    expect(isInvited({invited: ['B'], kitchenId: 'A'}, 'C')).toBe(false);
  });

  it('makes one poll a month and one high-five a day per pair', () => {
    expect(pollId('A', new Date(2026, 9, 31))).toBe('A_2026-10');
    expect(highfiveId('A', 'B', '2026-10-02')).toBe('A_B_2026-10-02');
  });
});

describe('kudos summary', () => {
  const k = (id: string, to: string, at: number, badge: Kudos['badge'] = null): Kudos =>
    ({id, from: 'Z', to, kind: badge ? 'badge' : 'highfive', badge, reason: '', createdAt: T(at)});
  const standing: Standing = {id: 'A', wins: 2, highfives: 3, badges: {bestParty: 1}, updatedAt: T(NOW), kudosThrough: T(NOW - 2 * H)};

  it('adds the kudos newer than the counts, not the ones in them', () => {
    const s = kudosSummary([standing], [k('old', 'A', NOW - 3 * H, 'bestParty'), k('new', 'A', NOW - H, 'bestParty'), k('hf', 'A', NOW - H), k('b', 'B', NOW, 'cosy')]);
    expect(s.get('A')).toEqual({wins: 2, highfives: 4, badges: {bestParty: 2}});
    expect(badgeList(s.get('B'))).toEqual([['cosy', 1]]);
  });

  it('falls back to updatedAt without kudosThrough', () => {
    const s = kudosSummary([{...standing, kudosThrough: undefined}], [k('new', 'A', NOW - H)]);
    expect(s.get('A')?.highfives).toBe(3);
  });
});

describe('semesters', () => {
  const k = (id: string, to: string, at: number, badge: Kudos['badge'] = null): Kudos =>
    ({id, from: 'Z', to, kind: badge ? 'badge' : 'highfive', badge, reason: '', createdAt: T(at)});

  it('names the semester, January in the autumn before it, and sorts by time', () => {
    expect(semesterOf(Date.UTC(2026, 0, 31))).toBe('2025-2');
    expect(semesterOf(Date.UTC(2026, 1, 1))).toBe('2026-1');
    expect(semesterOf(Date.UTC(2026, 6, 31))).toBe('2026-1');
    expect(semesterOf(Date.UTC(2026, 7, 1))).toBe('2026-2');
    expect(['2026-2', '2025-2', '2026-1'].sort()).toEqual(['2025-2', '2026-1', '2026-2']);
  });

  it('counts only this semester, plus its newest kudos', () => {
    const standing: Standing = {id: 'A', wins: 9, highfives: 40, badges: {bestParty: 12}, updatedAt: T(NOW), kudosThrough: T(NOW - 2 * H),
      seasons: {'2026-1': {wins: 7, highfives: 30}, '2026-2': {wins: 1, highfives: 2, badges: {cosy: 1}, titles: ['Bedste køkken']}}};
    const s = seasonSummary([standing], [k('new', 'A', NOW - H, 'cosy'), k('spring', 'A', Date.UTC(2026, 3, 1))], '2026-2');
    expect(s.get('A')).toEqual({wins: 1, highfives: 2, badges: {cosy: 2}});
    // A kitchen with nothing this semester starts at nothing.
    expect(seasonSummary([{...standing, seasons: undefined}], [], '2026-2').get('A')).toEqual({wins: 0, highfives: 0, badges: {}});
    expect(pastSeasons(standing, '2026-2')).toEqual([{season: '2026-1', counts: {wins: 7, highfives: 30}}]);
    expect(pastSeasons({...standing, seasons: {'2025-2': {}}}, '2026-2')).toEqual([]);
  });
});

describe('kollegiet notifications', () => {
  const event = (extra: Partial<KEvent>): KEvent => ({
    id: 'e', kitchenId: 'B', kind: 'party', title: 'Fest', text: '', place: '', startsAt: T(NOW + 24 * H), endsAt: T(NOW + 28 * H),
    invited: ['A'], rsvp: {}, createdAt: T(NOW - H), ...extra,
  });
  const kudos: Kudos = {id: 'k', from: 'C', to: 'A', kind: 'highfive', badge: null, reason: '', createdAt: T(NOW - H)};

  it('shows invitations, challenges, kudos and events for everyone soon, newer than the last look', () => {
    const notices = kollegietNotices('A', NOW - 2 * H, {
      events: [event({}), event({id: 'all', invited: 'all'}), event({id: 'far', invited: 'all', startsAt: T(NOW + 10 * 24 * H), endsAt: T(NOW + 11 * 24 * H)})],
      battles: [battle({kitchenId: 'B', participants: ['B'], createdAt: T(NOW - H)})],
      kudos: [kudos],
    }, NOW);
    expect(sortNotices(notices).map(n => n.kind)).toEqual(['invite', 'challenge', 'kudos', 'event']);
    expect(notices.find(n => n.kind === 'kudos')?.badge).toBeNull();
  });

  it('shows a live call until it ends or is answered, seen or not', () => {
    const live = event({id: 'live', kind: 'live', invited: 'all', startsAt: T(NOW - H), endsAt: T(NOW + H), createdAt: T(NOW - H)});
    const notices = sortNotices(kollegietNotices('A', NOW, {events: [live], battles: [], kudos: [kudos]}, NOW));
    expect(notices.map(n => [n.kind, n.eventId])).toEqual([['live', 'live']]);
    expect(kollegietNotices('A', NOW, {events: [{...live, rsvp: {A: 'no'}}], battles: [], kudos: []}, NOW)).toEqual([]);
    expect(kollegietNotices('A', NOW, {events: [live], battles: [], kudos: []}, NOW + 2 * H)).toEqual([]);
    expect(kollegietNotices('B', 0, {events: [live], battles: [], kudos: []}, NOW)).toEqual([]);
  });

  it('drops what was seen, answered or joined', () => {
    expect(kollegietNotices('A', NOW, {events: [event({})], battles: [], kudos: [kudos]}, NOW)).toEqual([]);
    expect(kollegietNotices('A', 0, {events: [event({rsvp: {A: 'no'}})], battles: [battle({createdAt: T(NOW)})], kudos: []}, NOW)).toEqual([]);
  });
});

describe('news on Aktuelt', () => {
  const news = (id: string, at: number) => ({id, title: `Nyt ${id}`, createdAt: T(at)});

  it('is each post since the last look, at most two weeks back, after a message from Toke', () => {
    const list = [news('new', NOW - H), news('seen', NOW - 3 * H), news('old', NOW - 20 * 24 * H)];
    expect(newsNotices(list, NOW - 2 * H, NOW).map(n => n.text)).toEqual(['Nyt new']);
    expect(newsNotices(list, 0, NOW).map(n => n.text)).toEqual(['Nyt new', 'Nyt seen']);
    expect(newsNotices(list, 0, NOW)[0].link).toEqual({path: '/aktuelt', fragment: 'news-new'});
    const maker = {id: 'maker', kind: 'maker' as const, from: null, text: 'Hej', at: NOW - 5 * H, link: {path: '/aktuelt'}};
    const invite = {id: 'event:x', kind: 'invite' as const, from: 'B', text: 'Fest', at: NOW, link: {path: '/kollegiet'}};
    expect(sortNotices([invite, ...newsNotices(list, NOW - 2 * H, NOW), maker]).map(n => n.kind)).toEqual(['maker', 'news', 'invite']);
  });
});

describe('proposals', () => {
  const p = (id: string, extra: Partial<Proposal>): Proposal => ({id, title: id, body: '', images: [], status: 'open', votes: {},
    createdAt: T(NOW - 30 * 24 * H), updatedAt: T(NOW - 30 * 24 * H), statusAt: T(NOW - 30 * 24 * H), ...extra});

  it('puts open and planned ones first, most wanted first, then done, then dropped', () => {
    const list = [p('dropped', {status: 'dropped'}), p('done', {status: 'done'}), p('few', {votes: {A: true}}),
      p('many', {status: 'planned', votes: {A: true, B: true}})];
    expect(sortProposals(list).map(x => x.id)).toEqual(['many', 'few', 'done', 'dropped']);
  });

  it('tells the kitchen about a new one, or one implemented, since it last looked', () => {
    const list = [p('new', {createdAt: T(NOW - H)}), p('done', {status: 'done', statusAt: T(NOW - H)}), p('old', {})];
    expect(proposalNotices(list, NOW - 2 * H, NOW).map(n => [n.text, !!n.done])).toEqual([['new', false], ['done', true]]);
    expect(proposalNotices(list, NOW, NOW)).toEqual([]);
  });
});

