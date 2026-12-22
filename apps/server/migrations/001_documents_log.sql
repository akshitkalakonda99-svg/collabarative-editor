-- Day 5: document content as an append-only op log plus periodic snapshots.

-- Every accepted batch of CRDT ops, numbered per document (seq = 1, 2, 3...).
-- The primary key makes a duplicate sequence number impossible.
CREATE TABLE doc_ops (
  doc_id     text        NOT NULL,
  seq        bigint      NOT NULL CHECK (seq > 0),
  site       text        NOT NULL,
  ops        jsonb       NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (doc_id, seq)
);

-- Full document state (as replayable ops) up to and including upto_seq.
-- Loading = latest snapshot + doc_ops rows after it.
CREATE TABLE doc_snapshots (
  doc_id     text        NOT NULL,
  upto_seq   bigint      NOT NULL CHECK (upto_seq >= 0),
  ops        jsonb       NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (doc_id, upto_seq)
);
