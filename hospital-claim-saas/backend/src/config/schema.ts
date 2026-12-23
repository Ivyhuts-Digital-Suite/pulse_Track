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

ALTER TABLE patients ADD COLUMN IF NOT EXISTS email text;
-- Other addresses the patient has written from, so their later mail is recognised too.
ALTER TABLE patients ADD COLUMN IF NOT EXISTS other_emails text[] NOT NULL DEFAULT '{}';

-- One six-stage journey per claim, plus one per registered patient who has no claim yet.
CREATE TABLE IF NOT EXISTS journeys (
  id           text PRIMARY KEY,
  hospital_id  text NOT NULL REFERENCES hospitals(id),
  patient_id   text,
  claim_id     text UNIQUE REFERENCES claim_cases(id) ON DELETE CASCADE,
  tag          text NOT NULL UNIQUE,
  data         jsonb NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
-- One journey at a time waits for each patient's claim. One rejected at review no longer counts.
CREATE UNIQUE INDEX IF NOT EXISTS journeys_waiting_patient_idx ON journeys (hospital_id, patient_id) WHERE claim_id IS NULL AND NOT (data ? 'rejection');
DROP INDEX IF EXISTS journeys_open_patient_idx;
CREATE INDEX IF NOT EXISTS journeys_tenant_idx ON journeys (hospital_id, updated_at DESC);

-- Removed files are only marked, so that nothing received is ever lost.
CREATE TABLE IF NOT EXISTS journey_files (
  id                 text PRIMARY KEY,
  journey_id         text NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
  stage              integer NOT NULL CHECK (stage BETWEEN 1 AND 6),
  kind               text NOT NULL,
  original_name      text NOT NULL,
  mime_type          text NOT NULL,
  size               integer NOT NULL,
  content            bytea,
  source             text NOT NULL CHECK (source IN ('OPERATOR', 'EMAIL')),
  email_message_id   text,
  claim_document_id  text,
  fields             jsonb NOT NULL DEFAULT '{}',
  raw_text           text NOT NULL DEFAULT '',
  verified           boolean NOT NULL DEFAULT false,
  uploaded_by        text,
  uploaded_at        timestamptz NOT NULL DEFAULT now(),
  removed_at         timestamptz
);
CREATE INDEX IF NOT EXISTS journey_files_journey_idx ON journey_files (journey_id, stage, uploaded_at);
CREATE UNIQUE INDEX IF NOT EXISTS journey_files_claim_document_idx ON journey_files (journey_id, claim_document_id);

CREATE TABLE IF NOT EXISTS email_messages (
  id                 text PRIMARY KEY,
  hospital_id        text NOT NULL REFERENCES hospitals(id),
  gmail_id           text NOT NULL,
  thread_id          text NOT NULL,
  rfc_message_id     text,
  direction          text NOT NULL CHECK (direction IN ('INBOUND', 'OUTBOUND')),
  sender_type        text NOT NULL CHECK (sender_type IN ('PATIENT', 'HOSPITAL', 'INSURER', 'UNKNOWN')),
  journey_id         text REFERENCES journeys(id) ON DELETE CASCADE,
  stage              integer,
  from_address       text NOT NULL,
  to_address         text NOT NULL,
  subject            text NOT NULL DEFAULT '',
  body               text NOT NULL DEFAULT '',
  suggestion         text,
  attachments        jsonb NOT NULL DEFAULT '[]',
  sent_at            timestamptz NOT NULL,
  dismissed          boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (hospital_id, gmail_id)
);
CREATE INDEX IF NOT EXISTS email_messages_journey_idx ON email_messages (journey_id, sent_at);
-- Set while someone is registering or filing a waiting message, so that it is not worked on twice.
ALTER TABLE email_messages ADD COLUMN IF NOT EXISTS claimed_at timestamptz;
-- Why a message is waiting for a person, and how a filed one was matched.
ALTER TABLE email_messages ADD COLUMN IF NOT EXISTS hold_reason text;
ALTER TABLE email_messages ADD COLUMN IF NOT EXISTS match_basis text;
-- When someone first opened a waiting received email in the Mailbox. It then shows as reviewed rather than waiting.
ALTER TABLE email_messages ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
-- What Gemini read a received email as, when it is used. A hint only.
ALTER TABLE email_messages ADD COLUMN IF NOT EXISTS ai_classification jsonb;

CREATE TABLE IF NOT EXISTS email_contacts (
  id           text PRIMARY KEY,
  hospital_id  text NOT NULL REFERENCES hospitals(id),
  kind         text NOT NULL CHECK (kind IN ('HOSPITAL', 'INSURER')),
  name         text NOT NULL,
  email        text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (hospital_id, kind, email)
);

CREATE TABLE IF NOT EXISTS gmail_state (
  hospital_id       text PRIMARY KEY REFERENCES hospitals(id),
  last_synced_at    timestamptz,
  watch_expires_at  timestamptz
);

-- Documents held in Google Drive keep their details here and their content there.
ALTER TABLE journey_files ADD COLUMN IF NOT EXISTS drive_file_id text;
ALTER TABLE journey_files ADD COLUMN IF NOT EXISTS drive_link text;

-- When each person last opened the Mailbox, for its count of new mail.
CREATE TABLE IF NOT EXISTS mailbox_views (
  user_id  text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  seen_at  timestamptz NOT NULL DEFAULT now()
);
-- When each person last looked at the Received and the Sent tab. Empty until they first do.
ALTER TABLE mailbox_views ADD COLUMN IF NOT EXISTS received_seen_at timestamptz;
ALTER TABLE mailbox_views ADD COLUMN IF NOT EXISTS sent_seen_at timestamptz;

-- The Front Desk role was retired: its accounts become TPA / Insurance Desk accounts.
UPDATE users SET role = 'TPA_DESK' WHERE role = 'FRONT_DESK';
-- Its demo login, whose password is public, can no longer sign in. What it recorded is kept.
UPDATE users SET is_active = false, updated_at = now() WHERE email = 'frontdesk@hospital.com' AND is_active;
`;
