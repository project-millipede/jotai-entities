import { describe, expect, expectTypeOf, test } from 'vitest';
import { createStore, type Atom } from 'jotai/vanilla';
import {
  createSchemaBoundGraphAdapter,
  type GraphAdapterMutationEvent
} from '../../../adapter';
import { schema } from '../../../normalizer';

/**
 * An entity is kept as separate slices, each stored exactly once:
 *
 * 1. its own fields (everything that is not a list relation), and
 * 2. one list of ids per list relation.
 *
 * The whole entity is derived from them. So a reader of the fields is left
 * alone when a list changes, a reader of a list is left alone when a field
 * changes, and writing values that are already stored notifies nobody.
 */

type User = { id: string; name: string };

type Comment = { id: string; body: string };

type Post = {
  id: string;
  title: string;
  tags: string[];
  meta: { note: string; editors: User[] };
  comments: Comment[];
};

/** A post as it is stored: relations are ids. */
type StoredPost = {
  id: string;
  title: string;
  tags: string[];
  meta: { note: string; editors: string[] };
  comments: string[];
};

const createPostP1 = (): StoredPost => ({
  id: 'p1',
  title: 'Post 1',
  tags: ['a', 'a'],
  meta: { note: 'n', editors: ['u1'] },
  comments: ['c1']
});

const createAdapter = () => {
  const user = schema<User>().entity('users');
  const comment = schema<Comment>().entity('comments');
  const post = schema<Post>().entity('posts', {
    comments: [comment],
    meta: { editors: [user] }
  });
  const events: GraphAdapterMutationEvent[] = [];
  const { graph, ingestPayload } = createSchemaBoundGraphAdapter({
    store: createStore(),
    schema: [post],
    options: {
      onMutation: event => {
        events.push(event);
      }
    }
  });

  ingestPayload({
    entities: { posts: { p1: createPostP1() }, comments: {}, users: {} },
    result: ['p1']
  });
  events.length = 0;

  return { graph, events, ingestPayload };
};

type SliceCounts = {
  whole: number;
  fields: number;
  comments: number;
  editors: number;
  paths: number;
};

/** Subscribes to every slice of posts/p1 and counts the notifications. */
const watchP1 = (graph: ReturnType<typeof createAdapter>['graph']) => {
  const { store, selectors } = graph;
  const atoms = {
    whole: selectors.entityAtom('posts', 'p1'),
    fields: selectors.entityFieldsAtom('posts', 'p1'),
    comments: selectors.relationIdListAtom('posts', 'p1', 'comments'),
    editors: selectors.relationIdListAtom('posts', 'p1', 'meta.editors'),
    paths: selectors.relationPathListAtom('posts', 'p1')
  };
  const counts: SliceCounts = {
    whole: 0,
    fields: 0,
    comments: 0,
    editors: 0,
    paths: 0
  };

  store.sub(atoms.whole, () => {
    counts.whole += 1;
  });
  store.sub(atoms.fields, () => {
    counts.fields += 1;
  });
  store.sub(atoms.comments, () => {
    counts.comments += 1;
  });
  store.sub(atoms.editors, () => {
    counts.editors += 1;
  });
  store.sub(atoms.paths, () => {
    counts.paths += 1;
  });

  return { atoms, counts };
};

const nobody: SliceCounts = {
  whole: 0,
  fields: 0,
  comments: 0,
  editors: 0,
  paths: 0
};

describe('the slices of an entity', () => {
  test('the fields atom holds the entity without its lists', () => {
    const { graph } = createAdapter();
    const { atoms } = watchP1(graph);

    expect(graph.store.get(atoms.fields)).toEqual({
      id: 'p1',
      title: 'Post 1',
      // Plain data that looks like ids stays with the fields, duplicates too.
      tags: ['a', 'a'],
      // A list inside a plain object leaves the rest of that object behind.
      meta: { note: 'n' }
    });
  });

  test('the whole entity is the fields joined with the lists', () => {
    const { graph } = createAdapter();
    const { atoms } = watchP1(graph);

    expect(graph.store.get(atoms.whole)).toEqual(createPostP1());
  });

  test('a list is stored once: the whole entity holds the very array of the list atom', () => {
    const { graph } = createAdapter();
    const { atoms } = watchP1(graph);
    const { store } = graph;

    const wholeAfterIngest = store.get(atoms.whole);
    expect(wholeAfterIngest?.comments).toBe(store.get(atoms.comments));
    expect(wholeAfterIngest?.meta.editors).toBe(store.get(atoms.editors));

    graph.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { comments: ['c1', 'c2'] }
    });
    expect(store.get(atoms.whole)?.comments).toBe(store.get(atoms.comments));

    graph.relationOps.appendIds({
      bucketKey: 'posts',
      id: 'p1',
      relationPath: 'comments',
      ids: ['c3']
    });
    expect(store.get(atoms.whole)?.comments).toBe(store.get(atoms.comments));
    expect(store.get(atoms.comments)).toEqual(['c1', 'c2', 'c3']);
  });

  test('the fields atom is the same atom for the same entity, and typed without the lists', () => {
    const { graph } = createAdapter();
    const { selectors } = graph;

    expect(selectors.entityFieldsAtom('posts', 'p1')).toBe(
      selectors.entityFieldsAtom('posts', 'p1')
    );
    expect(selectors.entityFieldsAtom('posts', 'p1')).not.toBe(
      selectors.entityFieldsAtom('posts', 'p2')
    );
    expect(
      graph.store.get(selectors.entityFieldsAtom('posts', 'missing'))
    ).toBeUndefined();

    type PostFields = {
      id: string;
      title: string;
      tags: string[];
      meta: { note: string };
    };
    expectTypeOf(selectors.entityFieldsAtom('posts', 'p1')).toEqualTypeOf<
      Atom<PostFields | undefined>
    >();
  });
});

describe('what is stored for a slice', () => {
  test('duplicate ids in a list are stored once, in the list and in the whole entity', () => {
    const { graph, ingestPayload } = createAdapter();
    const { atoms } = watchP1(graph);
    const { store } = graph;

    ingestPayload({
      entities: {
        posts: { p1: { ...createPostP1(), comments: ['c1', 'c1', 'c2'] } },
        comments: {},
        users: {}
      },
      result: ['p1']
    });

    expect(store.get(atoms.comments)).toEqual(['c1', 'c2']);
    expect(store.get(atoms.whole)?.comments).toEqual(['c1', 'c2']);

    graph.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { comments: ['c3', 'c3'] }
    });

    expect(store.get(atoms.comments)).toEqual(['c3']);
    expect(store.get(atoms.whole)?.comments).toEqual(['c3']);
  });

  test('an entity created with nothing but its id exists afterwards', () => {
    const { graph, events } = createAdapter();
    const { store, selectors } = graph;

    expect(
      graph.crud.create({ bucketKey: 'posts', id: 'p9', entity: {} })
    ).toBe(true);

    expect(graph.crud.read({ bucketKey: 'posts', id: 'p9' })).toEqual({
      id: 'p9'
    });
    expect(store.get(selectors.entityFieldsAtom('posts', 'p9'))).toEqual({
      id: 'p9'
    });
    expect(store.get(selectors.orderAtom('posts'))).toEqual(['p1', 'p9']);
    // Nothing but the id was stored, so the write reports no change of data.
    expect(events).toEqual([
      { kind: 'entity.merge', bucketKey: 'posts', id: 'p9', changed: false }
    ]);
  });
});

describe('a write notifies the slices it changes, and only those', () => {
  test('a change of a plain field: the fields and the whole entity', () => {
    const { graph } = createAdapter();
    const { counts } = watchP1(graph);

    graph.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { title: 'Post 1 updated' }
    });

    expect(counts).toEqual({ ...nobody, whole: 1, fields: 1 });
  });

  test('a change of a plain field inside an object that also holds a list', () => {
    const { graph } = createAdapter();
    const { atoms, counts } = watchP1(graph);

    graph.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { meta: { note: 'changed', editors: ['u1'] } }
    });

    expect(counts).toEqual({ ...nobody, whole: 1, fields: 1 });
    expect(graph.store.get(atoms.whole)?.meta).toEqual({
      note: 'changed',
      editors: ['u1']
    });
  });

  test('ids appended to a list: that list and the whole entity', () => {
    const { graph } = createAdapter();
    const { atoms, counts } = watchP1(graph);
    const fieldsBefore = graph.store.get(atoms.fields);

    graph.relationOps.appendIds({
      bucketKey: 'posts',
      id: 'p1',
      relationPath: 'comments',
      ids: ['c2']
    });

    expect(counts).toEqual({ ...nobody, whole: 1, comments: 1 });
    expect(graph.store.get(atoms.fields)).toBe(fieldsBefore);
  });

  test('a list replaced through crud: that list and the whole entity', () => {
    const { graph } = createAdapter();
    const { counts } = watchP1(graph);

    graph.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { meta: { note: 'n', editors: ['u1', 'u2'] } }
    });

    expect(counts).toEqual({ ...nobody, whole: 1, editors: 1 });
  });

  test('a field and a list in one write: the whole entity once, never half written', () => {
    const { graph, ingestPayload } = createAdapter();
    const { atoms, counts } = watchP1(graph);
    const seen: unknown[] = [];
    graph.store.sub(atoms.whole, () => {
      seen.push(graph.store.get(atoms.whole));
    });

    ingestPayload({
      entities: {
        posts: { p1: { ...createPostP1(), title: 'New', comments: ['c9'] } },
        comments: {},
        users: {}
      },
      result: ['p1']
    });

    expect(counts).toEqual({ ...nobody, whole: 1, fields: 1, comments: 1 });
    expect(seen).toEqual([{ ...createPostP1(), title: 'New', comments: ['c9'] }]);
  });

  test('a new entity with a list: every slice of it once', () => {
    const { graph } = createAdapter();
    const { store, selectors } = graph;
    const counts = { whole: 0, fields: 0, comments: 0, paths: 0 };
    store.sub(selectors.entityAtom('posts', 'p2'), () => {
      counts.whole += 1;
    });
    store.sub(selectors.entityFieldsAtom('posts', 'p2'), () => {
      counts.fields += 1;
    });
    store.sub(selectors.relationIdListAtom('posts', 'p2', 'comments'), () => {
      counts.comments += 1;
    });
    store.sub(selectors.relationPathListAtom('posts', 'p2'), () => {
      counts.paths += 1;
    });

    graph.crud.create({
      bucketKey: 'posts',
      id: 'p2',
      entity: {
        title: 'Post 2',
        tags: [],
        meta: { note: 'm', editors: [] },
        comments: ['c5']
      }
    });

    expect(counts).toEqual({ whole: 1, fields: 1, comments: 1, paths: 1 });
  });

  test('removing the entity: every slice of it once', () => {
    const { graph } = createAdapter();
    const { atoms, counts } = watchP1(graph);

    graph.crud.remove({ bucketKey: 'posts', id: 'p1' });

    expect(counts).toEqual({
      whole: 1,
      fields: 1,
      comments: 1,
      editors: 1,
      paths: 1
    });
    expect(graph.store.get(atoms.whole)).toBeUndefined();
    expect(graph.store.get(atoms.fields)).toBeUndefined();
  });
});

describe('values that are already stored notify nobody, on every way in', () => {
  test('ingest of the stored entity', () => {
    const { graph, ingestPayload } = createAdapter();
    const { counts } = watchP1(graph);

    ingestPayload({
      entities: { posts: { p1: createPostP1() }, comments: {}, users: {} },
      result: ['p1']
    });

    expect(counts).toEqual(nobody);
  });

  test('crud.update with an equal field and an equal list', () => {
    const { graph, events } = createAdapter();
    const { counts } = watchP1(graph);

    graph.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: {
        title: 'Post 1',
        comments: ['c1'],
        meta: { note: 'n', editors: ['u1'] }
      }
    });

    expect(counts).toEqual(nobody);
    expect(events).toEqual([
      { kind: 'entity.merge', bucketKey: 'posts', id: 'p1', changed: false }
    ]);
  });

  test('a relation operation that changes no id, straight after an ingest', () => {
    const { graph, events } = createAdapter();
    const { counts } = watchP1(graph);

    graph.relationOps.appendIds({
      bucketKey: 'posts',
      id: 'p1',
      relationPath: 'comments',
      ids: ['c1']
    });

    expect(counts).toEqual(nobody);
    expect(events).toEqual([
      {
        kind: 'relation.ops',
        bucketKey: 'posts',
        id: 'p1',
        relationPath: 'comments',
        changed: false
      }
    ]);
  });
});
