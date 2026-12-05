CREATE TABLE business (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  name text NOT NULL,
  currency char(3) NOT NULL CHECK (currency IN ('PKR', 'USD', 'EUR', 'GBP', 'AED')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE owners (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text UNIQUE NOT NULL,
  password_hash text NOT NULL
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  owner_id bigint REFERENCES owners(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE accounts (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text UNIQUE NOT NULL,
  name text NOT NULL,
  category text NOT NULL CHECK (category IN ('asset', 'liability', 'equity', 'income', 'expense')),
  role text UNIQUE CHECK (role IN ('cash', 'bank', 'receivable', 'payable', 'capital', 'sales', 'expense')),
  liquid boolean NOT NULL DEFAULT false,
  CHECK (NOT liquid OR category = 'asset')
);

CREATE TABLE contacts (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('customer', 'supplier')),
  email text,
  UNIQUE (name, kind)
);

CREATE TABLE journal_entries (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entry_date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('cash_sale', 'credit_sale', 'expense', 'bill', 'receipt', 'payment', 'transfer', 'opening', 'reversal')),
  description text NOT NULL,
  reference text,
  contact_id integer REFERENCES contacts(id),
  reversal_of integer UNIQUE REFERENCES journal_entries(id),
  request_key uuid UNIQUE,
  request_body text,
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'reversal') = (reversal_of IS NOT NULL))
);

CREATE TABLE journal_lines (
  entry_id integer NOT NULL REFERENCES journal_entries(id),
  position smallint NOT NULL,
  account_id integer NOT NULL REFERENCES accounts(id),
  amount bigint NOT NULL CHECK (amount <> 0),
  PRIMARY KEY (entry_id, position)
);
CREATE INDEX journal_entries_date_idx ON journal_entries (entry_date, id);
CREATE INDEX journal_lines_account_idx ON journal_lines (account_id, entry_id);

CREATE FUNCTION verify_journal_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT count(*) < 2 OR COALESCE(sum(amount), 0) <> 0 FROM journal_lines WHERE entry_id = NEW.id) THEN
    RAISE EXCEPTION 'Journal entry % must have balanced debit and credit lines', NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER journal_must_balance AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_journal_balance();

CREATE TABLE documents (
  entry_id integer PRIMARY KEY REFERENCES journal_entries(id),
  contact_id integer NOT NULL REFERENCES contacts(id),
  due_date date NOT NULL,
  total bigint NOT NULL CHECK (total > 0)
);
CREATE INDEX documents_contact_idx ON documents (contact_id);

CREATE TABLE allocations (
  payment_id integer NOT NULL REFERENCES journal_entries(id),
  document_id integer NOT NULL REFERENCES documents(entry_id),
  amount bigint NOT NULL CHECK (amount > 0),
  PRIMARY KEY (payment_id, document_id)
);
CREATE INDEX allocations_document_idx ON allocations (document_id);

CREATE TABLE audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_type text NOT NULL,
  entry_id integer REFERENCES journal_entries(id),
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO accounts (code, name, category, role, liquid) VALUES
('1000', 'Cash on hand', 'asset', 'cash', true),
('1010', 'Business bank', 'asset', 'bank', true),
('1100', 'Accounts receivable', 'asset', 'receivable', false),
('2000', 'Accounts payable', 'liability', 'payable', false),
('3000', 'Opening equity', 'equity', 'capital', false),
('4000', 'Sales revenue', 'income', 'sales', false),
('5000', 'Operating expenses', 'expense', 'expense', false);
