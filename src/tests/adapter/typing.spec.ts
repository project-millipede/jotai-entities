import { describe, expect, expectTypeOf, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import {
  createRegistryBoundGraphAdapter,
  createSchemaBoundGraphAdapter
} from '../../adapter';
import { schema } from '../../normalizer';

/**
 * Type-level regression tests for the adapter surface.
 *
 * The `expectTypeOf` and `@ts-expect-error` lines are enforced by
 * `pnpm typecheck`, not by vitest.
 */

type Comment = { id: string; body: string };

type Post = { id: string; title: string; comments: Comment[] };

type NormalizedPost = { id: string; title: string; comments: string[] };

const createSchemas = () => {
  const comment = schema<Comment>().entity('comments');
  const post = schema<Post>().entity('posts', { comments: [comment] });

  return { comment, post };
};

const createPost = (): Post => ({
  id: 'p1',
  title: 'Post 1',
  comments: [{ id: 'c1', body: 'first' }]
});

describe('adapter typing', () => {
  test('result is undefined before the first ingest', () => {
    const { post } = createSchemas();
    const bound = createSchemaBoundGraphAdapter({
      store: createStore(),
      schema: [post]
    });

    expect(bound.graph.query.result()).toBeUndefined();

    bound.ingest([createPost()]);

    expect(bound.graph.query.result()).toEqual(['p1']);
  });

  test('schema-bound adapter derives entity types from the schema', () => {
    const { post } = createSchemas();
    const bound = createSchemaBoundGraphAdapter({
      store: createStore(),
      schema: [post]
    });

    const normalized = bound.ingest([createPost()]);
    const posts = bound.graph.query.bucket('posts');

    expectTypeOf(normalized.result).toEqualTypeOf<string[]>();
    expectTypeOf(bound.graph.query.result()).toEqualTypeOf<
      string[] | undefined
    >();
    expectTypeOf(posts.entityRecord('p1')).toEqualTypeOf<
      NormalizedPost | undefined
    >();

    expect(bound.graph.query.result()).toEqual(['p1']);
    expect(posts.entityRecord('p1')).toEqual({
      id: 'p1',
      title: 'Post 1',
      comments: ['c1']
    });
    expect(posts.relationIdList('p1', 'comments')).toEqual(['c1']);
    expect(bound.graph.query.bucket('comments').entityRecord('c1')).toEqual({
      id: 'c1',
      body: 'first'
    });
  });

  test('bound adapters type nested list relations by their dotted path', () => {
    type Reviewer = { id: string; name: string };
    type Article = {
      id: string;
      tags: string[];
      meta: { reviewers: Reviewer[]; editor: Reviewer };
      comments: Comment[];
    };

    const reviewer = schema<Reviewer>().entity('reviewers');
    const comment = schema<Comment>().entity('comments');
    const article = schema<Article>().entity('articles', {
      comments: [comment],
      meta: { reviewers: [reviewer], editor: reviewer }
    });

    const bound = createSchemaBoundGraphAdapter({
      store: createStore(),
      schema: [article]
    });
    const registryBound = createRegistryBoundGraphAdapter({
      store: createStore(),
      registry: { articles: article, reviewers: reviewer },
      rootKey: 'articles'
    });

    const articles = bound.graph.query.bucket('articles');

    // Not `tags` (plain data) and not `meta.editor` (a single relation).
    expectTypeOf(articles.relationIdList)
      .parameter(1)
      .toEqualTypeOf<'comments' | 'meta.reviewers'>();
    expectTypeOf(registryBound.query.bucket('articles').relationIdList)
      .parameter(1)
      .toEqualTypeOf<'comments' | 'meta.reviewers'>();
    expectTypeOf(registryBound.query.bucket('reviewers').relationIdList)
      .parameter(1)
      .toEqualTypeOf<never>();

    bound.ingest([
      {
        id: 'a1',
        tags: ['x', 'x'],
        meta: {
          reviewers: [{ id: 'r1', name: 'Ada' }],
          editor: { id: 'r2', name: 'Grace' }
        },
        comments: [{ id: 'c1', body: 'first' }]
      }
    ]);

    expect(articles.relationIdList('a1', 'meta.reviewers')).toEqual(['r1']);
    expect(articles.relationIdList('a1', 'comments')).toEqual(['c1']);
    expect(articles.entityRecord('a1')?.tags).toEqual(['x', 'x']);
  });

  test('registry-bound adapter derives entity types from the registry', () => {
    const { comment, post } = createSchemas();
    const bound = createRegistryBoundGraphAdapter({
      store: createStore(),
      registry: { posts: post, comments: comment },
      rootKey: 'posts'
    });

    const normalized = bound.ingest.root(createPost());
    const posts = bound.query.bucket('posts');

    expectTypeOf(normalized.result).toEqualTypeOf<string>();
    expectTypeOf(bound.query.result()).toEqualTypeOf<string | undefined>();
    expectTypeOf(posts.entityRecord('p1')).toEqualTypeOf<
      NormalizedPost | undefined
    >();
    expectTypeOf(posts.relationIdList).parameter(1).toEqualTypeOf<'comments'>();

    // @ts-expect-error `users` is not in the registry.
    bound.query.bucket('users');

    expect(posts.entityRecord('p1')).toEqual({
      id: 'p1',
      title: 'Post 1',
      comments: ['c1']
    });
    expect(bound.query.result()).toBe('p1');
  });
});
