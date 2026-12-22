import type { Id } from "./id.js";

/**
 * Insert one character directly after the character `after`.
 * `after === null` means "at the very start of the document".
 * Note there is no index here: inserts point at an Id, which never moves.
 */
export interface InsertOp {
  readonly type: "insert";
  readonly id: Id;
  readonly after: Id | null;
  readonly value: string;
}

/** Mark one character as deleted (it stays in the structure as a tombstone). */
export interface DeleteOp {
  readonly type: "delete";
  readonly id: Id;
}

export type Op = InsertOp | DeleteOp;
