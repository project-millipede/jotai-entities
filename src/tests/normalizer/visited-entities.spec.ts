import { assert, describe, expect, test } from 'vitest';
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

describe('denormalize: what counts as already visited', () => {
  test('data that points at itself ends, pointing at itself again', () => {
    const personSchema = createPersonSchema();
    const ada: Person = { id: 'u1', name: 'Ada' };
    ada.friends = [ada];
    const { result, entities } = normalize(ada, personSchema);

    const back = denormalize(result, personSchema, entities);

    /*
     * 1. What the round trip guarantees
     *    `result` is Ada's ID, `'u1'`, and `normalize` stored her record
     *    at `entities.people[result]`.
     *
     * 2. Why the assertion is needed
     *    `result` has type `string`. TypeScript cannot prove that the bucket
     *    contains that key, so `back` has type `Person | undefined`.
     *    The assertion narrows `back` to `Person` before the cycle check.
     */
    assert.isDefined(back);
    const { friends = [] } = back;
    const [firstFriend] = friends;
    expect(back.name).toBe('Ada');
    expect(firstFriend).toBe(back);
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
});
