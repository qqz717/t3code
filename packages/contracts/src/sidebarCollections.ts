import * as Schema from "effect/Schema";

export const ThreadPriority = Schema.Literals([
  "important_urgent",
  "important_not_urgent",
  "not_important_urgent",
  "not_important_not_urgent",
]);
export type ThreadPriority = typeof ThreadPriority.Type;

// Keep Custom's other sidebar keys intact when reading or saving an existing settings file.
export const SidebarCollectionsState = Schema.StructWithRest(
  Schema.Struct({
    priorities: Schema.optionalKey(Schema.Record(Schema.String, ThreadPriority)),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

export const ThreadPriorityChange = Schema.Struct({
  key: Schema.NonEmptyString.check(Schema.isPattern(/^[^:]+:.+$/)),
  expected: Schema.NullOr(ThreadPriority),
  priority: Schema.NullOr(ThreadPriority),
});
