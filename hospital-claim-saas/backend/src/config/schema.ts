export const schemaSql = `
CREATE TABLE IF NOT EXISTS hospitals (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  code        text NOT NULL UNIQUE,
  email       text NOT NULL,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id             text PRIMARY KEY,
  hospital_id    text NOT NULL REFERENCES hospitals(id),
  name           text NOT NULL,
  email          text NOT NULL,
  password_hash  text NOT NULL,
  role           text NOT NULL CHECK (role IN ('ADMIN', 'FRONT_DESK', 'CLINICAL', 'TPA_DESK')),
  status         text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PENDING_APPROVAL', 'REJECTED')),
  department     text,
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (hospital_id, email)
);

CREATE TABLE IF NOT EXISTS patients (
  id                         text PRIMARY KEY,
  hospital_id                text NOT NULL REFERENCES hospitals(id),
  uhid                       text NOT NULL,
  full_name                  text NOT NULL,
  date_of_birth              timestamptz,
  age                        integer,
  gender                     text,
  address                    text,
  id_verification_reference  text NOT NULL DEFAULT '[Aadhaar Redacted]',
  verification_method        text NOT NULL DEFAULT 'MANUAL',
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now(),
  UNIQUE (hospital_id, uhid)
);

CREATE TABLE IF NOT EXISTS claim_cases (
  id                 text PRIMARY KEY,
  hospital_id        text NOT NULL REFERENCES hospitals(id),
  created_by         text NOT NULL,
  patient_record_id  text,
  patient            jsonb NOT NULL,
  encounter          jsonb NOT NULL,
  policy             jsonb NOT NULL DEFAULT '{}',
  stage              text NOT NULL,
  stage_history      jsonb NOT NULL DEFAULT '[]',
  stage_data         jsonb NOT NULL DEFAULT '{}',
  is_closed          boolean NOT NULL DEFAULT false,
  closed_at          timestamptz,
  documents          jsonb NOT NULL DEFAULT '[]',
  status_note        text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS claim_cases_tenant_idx ON claim_cases (hospital_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS claim_files (
  document_id  text PRIMARY KEY,
  claim_id     text NOT NULL REFERENCES claim_cases(id) ON DELETE CASCADE,
  content      bytea NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS claim_step_records (
  claim_id     text NOT NULL REFERENCES claim_cases(id) ON DELETE CASCADE,
  step_key     text NOT NULL,
  document_id  text,
  fields       jsonb NOT NULL DEFAULT '{}',
  raw_text     text NOT NULL DEFAULT '',
  source       text NOT NULL DEFAULT 'OPERATOR' CHECK (source IN ('OPERATOR', 'EMAIL')),
  status       text NOT NULL CHECK (status IN ('DONE', 'HOLD', 'DENIED', 'WAITING')),
  saved_by     text NOT NULL,
  saved_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (claim_id, step_key)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id             text PRIMARY KEY,
  hospital_id    text NOT NULL REFERENCES hospitals(id),
  case_id        text NOT NULL,
  sender_id      text NOT NULL,
  body           text NOT NULL,
  read_receipts  text[] NOT NULL DEFAULT '{}',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_messages_case_idx ON chat_messages (hospital_id, case_id, created_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id           text PRIMARY KEY,
  hospital_id  text NOT NULL REFERENCES hospitals(id),
  case_id      text NOT NULL,
  actor_id     text NOT NULL,
  action       text NOT NULL,
  details      jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_case_idx ON audit_logs (hospital_id, case_id, created_at DESC);
`;
