import { describe, expect, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import { createSeedGraphAdapter } from '../shared/graph-schema';
import type { TestScenario } from '../shared/types';

type CreateScenarioInput = {
  bucketKey: string;
  id: string;
  entity: Record<string, unknown>;
};

type CreateScenarioExpected = {
  createResult: boolean;
  entityAfterCreate: Record<string, unknown>;
};

type UpdateScenarioInput = {
  bucketKey: string;
  id: string;
  seedEntity?: Record<string, unknown>;
  partial: Record<string, unknown>;
};

type UpdateScenarioExpected = {
  updateResult: boolean;
  entityAfterUpdate: Record<string, unknown> | undefined;
};

type DeleteScenarioInput = {
  bucketKey: string;
  id: string;
  seedEntity?: Record<string, unknown>;
};

type DeleteScenarioExpected = {
  deleteResult: boolean;
  entityAfterDelete: undefined;
};

type UpsertScenarioInput = {
  bucketKey: string;
  id: string;
  seedEntity?: Record<string, unknown>;
  partial: Record<string, unknown>;
};

type UpsertScenarioExpected = {
  created: boolean;
  entityAfterUpsert: Record<string, unknown>;
};

describe('adapter CRUD utils', () => {
  describe('create', () => {
    const scenarios: TestScenario<CreateScenarioInput, CreateScenarioExpected>[] = [
      {
        id: 'create-post',
        description: 'create returns true and stores entity with injected id',
        input: {
          bucketKey: 'posts',
          id: 'p1',
          entity: { title: 'Post 1', comments: ['c1'] }
        },
        expected: {
          createResult: true,
          entityAfterCreate: {
            id: 'p1',
            title: 'Post 1',
            comments: ['c1']
          }
        }
      }
    ];

    test.for(scenarios)('[$id] $description', ({ input, expected }) => {
      const { crud } = createSeedGraphAdapter(createStore());

      const result = crud.create({
        bucketKey: input.bucketKey,
        id: input.id,
        entity: input.entity
      });

      expect(result).toBe(expected.createResult);
      expect(crud.read({ bucketKey: input.bucketKey, id: input.id })).toEqual(
        expected.entityAfterCreate
      );
    });
  });

  describe('update', () => {
    const scenarios: TestScenario<UpdateScenarioInput, UpdateScenarioExpected>[] = [
      {
        id: 'update-existing-entity',
        description: 'update returns true and applies partial merge to existing entity',
        input: {
          bucketKey: 'posts',
          id: 'p1',
          seedEntity: { title: 'Post 1', comments: [] },
          partial: { title: 'Post 1 updated' }
        },
        expected: {
          updateResult: true,
          entityAfterUpdate: {
            id: 'p1',
            title: 'Post 1 updated',
            comments: []
          }
        }
      },
      {
        id: 'update-missing-entity',
        description: 'update returns false when target entity does not exist',
        input: {
          bucketKey: 'posts',
          id: 'missing',
          partial: { title: 'Never applied' }
        },
        expected: {
          updateResult: false,
          entityAfterUpdate: undefined
        }
      }
    ];

    test.for(scenarios)('[$id] $description', ({ input, expected }) => {
      const { crud } = createSeedGraphAdapter(createStore());

      if (input.seedEntity) {
        crud.create({
          bucketKey: input.bucketKey,
          id: input.id,
          entity: input.seedEntity
        });
      }

      const result = crud.update({
        bucketKey: input.bucketKey,
        id: input.id,
        partial: input.partial
      });

      expect(result).toBe(expected.updateResult);
      expect(crud.read({ bucketKey: input.bucketKey, id: input.id })).toEqual(
        expected.entityAfterUpdate
      );
    });
  });

  describe('delete', () => {
    const scenarios: TestScenario<DeleteScenarioInput, DeleteScenarioExpected>[] = [
      {
        id: 'delete-existing-entity',
        description: 'remove returns true and entity becomes undefined',
        input: {
          bucketKey: 'posts',
          id: 'p1',
          seedEntity: { title: 'Post 1', comments: [] }
        },
        expected: {
          deleteResult: true,
          entityAfterDelete: undefined
        }
      },
      {
        id: 'delete-missing-entity',
        description: 'remove returns false for non-existing entity',
        input: {
          bucketKey: 'posts',
          id: 'missing'
        },
        expected: {
          deleteResult: false,
          entityAfterDelete: undefined
        }
      }
    ];

    test.for(scenarios)('[$id] $description', ({ input, expected }) => {
      const { crud } = createSeedGraphAdapter(createStore());

      if (input.seedEntity) {
        crud.create({
          bucketKey: input.bucketKey,
          id: input.id,
          entity: input.seedEntity
        });
      }

      const result = crud.remove({
        bucketKey: input.bucketKey,
        id: input.id
      });

      expect(result).toBe(expected.deleteResult);
      expect(crud.read({ bucketKey: input.bucketKey, id: input.id })).toBe(
        expected.entityAfterDelete
      );
    });
  });

  describe('upsert', () => {
    const scenarios: TestScenario<UpsertScenarioInput, UpsertScenarioExpected>[] = [
      {
        id: 'upsert-creates-when-missing',
        description: 'upsert returns created=true for missing entity',
        input: {
          bucketKey: 'users',
          id: 'u1',
          partial: { name: 'Ada' }
        },
        expected: {
          created: true,
          entityAfterUpsert: {
            id: 'u1',
            name: 'Ada'
          }
        }
      },
      {
        id: 'upsert-updates-when-existing',
        description: 'upsert returns created=false for existing entity',
        input: {
          bucketKey: 'users',
          id: 'u1',
          seedEntity: { name: 'Ada' },
          partial: { name: 'Ada Lovelace' }
        },
        expected: {
          created: false,
          entityAfterUpsert: {
            id: 'u1',
            name: 'Ada Lovelace'
          }
        }
      }
    ];

    test.for(scenarios)('[$id] $description', ({ input, expected }) => {
      const { crud } = createSeedGraphAdapter(createStore());

      if (input.seedEntity) {
        crud.create({
          bucketKey: input.bucketKey,
          id: input.id,
          entity: input.seedEntity
        });
      }

      const result = crud.upsert({
        bucketKey: input.bucketKey,
        id: input.id,
        partial: input.partial
      });

      expect(result).toEqual({ created: expected.created });
      expect(crud.read({ bucketKey: input.bucketKey, id: input.id })).toEqual(
        expected.entityAfterUpsert
      );
    });
  });
});
