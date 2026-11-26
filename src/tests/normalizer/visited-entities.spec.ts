import { describe, expect, test } from 'vitest';
import { denormalize, normalize, schema } from '../../normalizer';

/**
 * `normalize` and `denormalize` both remember what they have already
 * visited, so that data which points at itself ends and nothing is done
 * twice. The rule for both:
 *
 * 1. A visit is a schema together with an item. The item is the input
 *    object in `normalize` and the id in `denormalize`.
 * 2. Only the same schema with the same item counts as already visited.
 *    The same item under another schema is a visit of its own.
 */

type Person = { id: string; name: string; friends?: Person[] };

const createPersonSchema = () =>
  schema<Person>()
    .entity('people')
    .define(self => ({ friends: [self] }));

describe('normalize: what counts as already visited', () => {
  test('data that points at itself ends', () => {
    const ada: Person = { id: 'u1', name: 'Ada' };
    ada.friends = [ada];

    const { result, entities } = normalize(ada, createPersonSchema());

    expect(result).toBe('u1');
    expect(entities).toEqual({
      people: { u1: { id: 'u1', name: 'Ada', friends: ['u1'] } }
    });
  });

  test('one object reached through two schemas is stored by both', () => {
    type Page = { id: string; author: Person; reviewer: Person };

    const author = schema<Person>().entity('authors');
    const reviewer = schema<Person>().entity('reviewers');
    const page = schema<Page>().entity('pages', { author, reviewer });

    // The same object in both fields, not two equal ones.
    const ada: Person = { id: 'u1', name: 'Ada' };

    const { entities } = normalize(
      { id: 'p1', author: ada, reviewer: ada },
      page
    );

    expect(entities).toEqual({
      authors: { u1: { id: 'u1', name: 'Ada' } },
      reviewers: { u1: { id: 'u1', name: 'Ada' } },
      pages: { p1: { id: 'p1', author: 'u1', reviewer: 'u1' } }
    });
  });

  test('two schemas for one bucket each apply their own relations', () => {
    type Badge = { id: string; label: string };
    type Member = { id: string; name: string; badges?: Badge[] };
    type Page = { id: string; owner: Member; editor: Member };

    const badge = schema<Badge>().entity('badges');
    // Both describe the bucket `members`; only the second knows the badges.
    const memberWithoutBadges = schema<Member>().entity('members');
    const memberWithBadges = schema<Member>().entity('members', {
      badges: [badge]
    });
    const page = schema<Page>().entity('pages', {
      owner: memberWithoutBadges,
      editor: memberWithBadges
    });

    const bob: Member = {
      id: 'm1',
      name: 'Bob',
      badges: [{ id: 'b1', label: 'Founder' }]
    };

    const { entities } = normalize({ id: 'p1', owner: bob, editor: bob }, page);

    expect(entities).toEqual({
      badges: { b1: { id: 'b1', label: 'Founder' } },
      members: { m1: { id: 'm1', name: 'Bob', badges: ['b1'] } },
      pages: { p1: { id: 'p1', owner: 'm1', editor: 'm1' } }
    });
  });
});

describe('denormalize: what counts as already visited', () => {
  test('data that points at itself ends, pointing at itself again', () => {
    const personSchema = createPersonSchema();
    const ada: Person = { id: 'u1', name: 'Ada' };
    ada.friends = [ada];
    const { result, entities } = normalize(ada, personSchema);

    const back = denormalize(result, personSchema, entities);

    const { friends = [] } = back;
    const [firstFriend] = friends;
    expect(back.name).toBe('Ada');
    expect(firstFriend).toBe(back);
  });

  test('an entity used in two places is one object', () => {
    type Page = { id: string; author: Person; reviewer: Person };

    const person = schema<Person>().entity('people');
    const page = schema<Page>().entity('pages', {
      author: person,
      reviewer: person
    });
    const { result, entities } = normalize(
      {
        id: 'p1',
        author: { id: 'u1', name: 'Ada' },
        reviewer: { id: 'u1', name: 'Ada' }
      },
      page
    );

    const back = denormalize(result, page, entities);

    expect(back.author).toEqual({ id: 'u1', name: 'Ada' });
    expect(back.reviewer).toBe(back.author);
  });

  test('a dash in a bucket name or an id does not mix two entities up', () => {
    type Team = { id: string; name: string };
    type Member = { id: string; name: string };
    type Page = { id: string; team: Team; member: Member };

    // 'team' + 'member-7' and 'team-member' + '7' read the same when they
    // are joined with a dash.
    const team = schema<Team>().entity('team');
    const member = schema<Member>().entity('team-member');
    const page = schema<Page>().entity('pages', { team, member });
    const input: Page = {
      id: 'p1',
      team: { id: 'member-7', name: 'The team' },
      member: { id: '7', name: 'The member' }
    };
    const { result, entities } = normalize(input, page);

    const back = denormalize(result, page, entities);

    expect(back).toEqual(input);
  });

  test('two schemas for one bucket each apply their own relations', () => {
    type Badge = { id: string; label: string };
    type Member = { id: string; name: string; badges?: Badge[] };
    type Page = { id: string; owner: Member; editor: Member };

    const badge = schema<Badge>().entity('badges');
    const memberWithoutBadges = schema<Member>().entity('members');
    const memberWithBadges = schema<Member>().entity('members', {
      badges: [badge]
    });
    const page = schema<Page>().entity('pages', {
      owner: memberWithoutBadges,
      editor: memberWithBadges
    });
    const { result, entities } = normalize(
      {
        id: 'p1',
        owner: { id: 'm1', name: 'Bob' },
        editor: {
          id: 'm1',
          name: 'Bob',
          badges: [{ id: 'b1', label: 'Founder' }]
        }
      },
      page
    );

    const back = denormalize(result, page, entities);

    // The owner's schema does not know the badges: they stay ids.
    expect(back.owner).toEqual({ id: 'm1', name: 'Bob', badges: ['b1'] });
    // The editor's schema does: they are entities again.
    expect(back.editor).toEqual({
      id: 'm1',
      name: 'Bob',
      badges: [{ id: 'b1', label: 'Founder' }]
    });
  });
});
