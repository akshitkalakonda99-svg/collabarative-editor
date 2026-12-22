-- Day 6: users, sessions, documents and who can access them.

CREATE TABLE users (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text        NOT NULL,
  password_hash text        NOT NULL,
  display_name  text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- Emails are unique regardless of case: Asha@x.com and asha@x.com are the same person.
CREATE UNIQUE INDEX users_email_lower ON users (lower(email));

-- We store a SHA-256 hash of the session token, never the token itself,
-- so a leaked database dump can't be used to log in as anyone.
CREATE TABLE sessions (
  token_hash text        PRIMARY KEY,
  user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE documents (
  id         text        PRIMARY KEY DEFAULT gen_random_uuid()::text,
  owner_id   uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title      text        NOT NULL DEFAULT 'Untitled' CHECK (length(title) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE doc_members (
  doc_id  text NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role    text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  PRIMARY KEY (doc_id, user_id)
);
CREATE INDEX doc_members_user ON doc_members (user_id);

-- Content from before accounts existed has no owner; drop it, then tie the
-- op log and snapshots to documents so deleting a document deletes its content.
DELETE FROM doc_ops WHERE doc_id NOT IN (SELECT id FROM documents);
DELETE FROM doc_snapshots WHERE doc_id NOT IN (SELECT id FROM documents);
ALTER TABLE doc_ops ADD CONSTRAINT doc_ops_doc FOREIGN KEY (doc_id) REFERENCES documents (id) ON DELETE CASCADE;
ALTER TABLE doc_snapshots ADD CONSTRAINT doc_snapshots_doc FOREIGN KEY (doc_id) REFERENCES documents (id) ON DELETE CASCADE;
