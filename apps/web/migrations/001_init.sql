CREATE TABLE people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role text NOT NULL CHECK (role IN ('worker', 'dispatcher')),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  secret_hash text NOT NULL,
  failed_signins int NOT NULL DEFAULT 0,
  locked_until timestamptz
);

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,             -- the token itself is never stored
  person_id uuid NOT NULL REFERENCES people ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_person ON sessions (person_id);

CREATE TABLE stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_date date NOT NULL,
  position int NOT NULL,
  assignee_id uuid REFERENCES people,
  customer text NOT NULL,
  address text NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  fence_m int NOT NULL DEFAULT 120,
  time_window text NOT NULL DEFAULT '',
  instructions text NOT NULL DEFAULT '',
  checklist text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'done', 'could_not', 'cancelled')),
  version int NOT NULL DEFAULT 1,           -- +1 on every dispatcher edit
  details_version int NOT NULL DEFAULT 1    -- version of the last edit that changed what the job is (place, checklist)
);
CREATE INDEX stops_day ON stops (route_date, assignee_id, position);
CREATE INDEX stops_assignee ON stops (assignee_id);

-- Everyone who ever had the stop. They may still deliver work they did on it, nobody else may.
CREATE TABLE stop_assignments (
  stop_id uuid NOT NULL REFERENCES stops ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES people,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (stop_id, person_id)
);
CREATE INDEX stop_assignments_person ON stop_assignments (person_id);

CREATE TABLE stop_changes (
  stop_id uuid NOT NULL REFERENCES stops ON DELETE CASCADE,
  version int NOT NULL,
  changed_by uuid NOT NULL REFERENCES people,
  changed_at timestamptz NOT NULL DEFAULT now(),
  change jsonb NOT NULL,
  PRIMARY KEY (stop_id, version)
);
CREATE INDEX stop_changes_person ON stop_changes (changed_by);

CREATE TABLE conflicts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stop_id uuid NOT NULL REFERENCES stops ON DELETE CASCADE,
  worker_id uuid NOT NULL REFERENCES people,
  kind text NOT NULL CHECK (kind IN ('worked_after_move', 'worked_after_cancel', 'details_changed', 'finished_twice')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES people,
  decision text CHECK (decision IN ('accept_work', 'keep_plan')),
  comment text,
  CHECK ((resolved_at IS NULL) = (decision IS NULL))
);
CREATE UNIQUE INDEX conflicts_one_open ON conflicts (stop_id, worker_id, kind) WHERE resolved_at IS NULL;
CREATE INDEX conflicts_worker ON conflicts (worker_id);

CREATE TABLE actions (
  id uuid PRIMARY KEY,                      -- made on the phone; the idempotency key
  received_no bigint GENERATED ALWAYS AS IDENTITY,
  stop_id uuid NOT NULL REFERENCES stops,
  worker_id uuid NOT NULL REFERENCES people,
  device_id uuid NOT NULL,
  seq int NOT NULL CHECK (seq > 0),
  kind text NOT NULL,
  payload jsonb NOT NULL,
  base_version int NOT NULL,
  phone_time timestamptz NOT NULL,
  phone_sent_at timestamptz NOT NULL,       -- with server_time this shows how wrong the phone's clock is
  server_time timestamptz NOT NULL DEFAULT now(),
  fingerprint bytea NOT NULL,
  receipt json NOT NULL,                    -- json, not jsonb: jsonb would reorder it. The answer we gave, repeated word for word for a repeated key
  conflict_id uuid REFERENCES conflicts,    -- set when the record is held: the question a person has to answer
  UNIQUE (stop_id, worker_id, device_id, seq)
);
CREATE INDEX actions_worker ON actions (worker_id);
CREATE INDEX actions_conflict ON actions (conflict_id) WHERE conflict_id IS NOT NULL;

CREATE TABLE photos (
  id uuid PRIMARY KEY,
  action_id uuid NOT NULL UNIQUE REFERENCES actions ON DELETE CASCADE,
  size int NOT NULL CHECK (size > 0),
  sha256 text NOT NULL,
  received int NOT NULL DEFAULT 0,
  completed_at timestamptz,
  CHECK (received <= size)
);

-- Parts live next to the record so that one transaction covers both. A busy system would use object storage.
CREATE TABLE photo_parts (
  photo_id uuid NOT NULL REFERENCES photos ON DELETE CASCADE,
  start_at int NOT NULL,
  bytes bytea NOT NULL,
  PRIMARY KEY (photo_id, start_at)
);
