export type RelationId = string;

export type IdArrayOperations = {
  add?: readonly RelationId[];
  remove?: readonly RelationId[];
};

export type MergeFieldPolicies = Record<string, boolean | undefined>;

export type MergeOptions = {
  /**
   * Relation-id operation flags keyed by dotted path (e.g. "comments", "author.profile").
   *
   * true => apply id-array operations on this path
   * false/undefined => do not apply id-array operations on this path
   */
  fieldPolicies?: MergeFieldPolicies;
};
