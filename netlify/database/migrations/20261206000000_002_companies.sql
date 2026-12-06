CREATE TABLE companies (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  currency char(3) NOT NULL CHECK (currency IN ('PKR', 'USD', 'EUR', 'GBP', 'AED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  is_demo boolean NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX companies_single_demo_idx ON companies (is_demo) WHERE is_demo;

INSERT INTO companies (name, currency, created_at)
  SELECT COALESCE(b.name, 'My Business'), COALESCE(b.currency, 'PKR'), COALESCE(b.created_at, now())
  FROM (SELECT true AS id) AS initial LEFT JOIN business b USING (id);

ALTER TABLE owners
  ADD COLUMN company_id integer NOT NULL DEFAULT 1 REFERENCES companies(id),
  ADD COLUMN is_platform_admin boolean NOT NULL DEFAULT false,
  ADD COLUMN active boolean NOT NULL DEFAULT true,
  ADD COLUMN must_change_password boolean NOT NULL DEFAULT false;
ALTER TABLE owners ALTER COLUMN company_id DROP DEFAULT;
CREATE INDEX owners_company_idx ON owners (company_id);

ALTER TABLE sessions ADD COLUMN demo_company_id integer REFERENCES companies(id);
ALTER TABLE sessions ADD CHECK (owner_id IS NULL OR demo_company_id IS NULL);
CREATE INDEX sessions_owner_idx ON sessions (owner_id);

-- Older single-company deploys must stop authenticating against this database.
ALTER TABLE owners RENAME TO folio_users;
ALTER TABLE sessions RENAME TO folio_sessions;

ALTER TABLE accounts ADD COLUMN company_id integer NOT NULL DEFAULT 1 REFERENCES companies(id);
ALTER TABLE contacts ADD COLUMN company_id integer NOT NULL DEFAULT 1 REFERENCES companies(id);
ALTER TABLE journal_entries ADD COLUMN company_id integer NOT NULL DEFAULT 1 REFERENCES companies(id);
ALTER TABLE journal_lines ADD COLUMN company_id integer NOT NULL DEFAULT 1 REFERENCES companies(id);
ALTER TABLE documents ADD COLUMN company_id integer NOT NULL DEFAULT 1 REFERENCES companies(id);
ALTER TABLE allocations ADD COLUMN company_id integer NOT NULL DEFAULT 1 REFERENCES companies(id);
ALTER TABLE audit_events ADD COLUMN company_id integer NOT NULL DEFAULT 1 REFERENCES companies(id);

ALTER TABLE accounts ALTER COLUMN company_id DROP DEFAULT,
  DROP CONSTRAINT accounts_code_key, DROP CONSTRAINT accounts_role_key,
  ADD UNIQUE (company_id, code), ADD UNIQUE (company_id, role), ADD UNIQUE (company_id, id);
ALTER TABLE contacts ALTER COLUMN company_id DROP DEFAULT,
  DROP CONSTRAINT contacts_name_kind_key,
  ADD UNIQUE (company_id, name, kind), ADD UNIQUE (company_id, id);
ALTER TABLE journal_entries ALTER COLUMN company_id DROP DEFAULT,
  DROP CONSTRAINT journal_entries_request_key_key,
  ADD UNIQUE (company_id, request_key), ADD UNIQUE (company_id, id),
  ADD FOREIGN KEY (company_id, contact_id) REFERENCES contacts(company_id, id),
  ADD FOREIGN KEY (company_id, reversal_of) REFERENCES journal_entries(company_id, id);
ALTER TABLE journal_lines ALTER COLUMN company_id DROP DEFAULT,
  ADD FOREIGN KEY (company_id, entry_id) REFERENCES journal_entries(company_id, id),
  ADD FOREIGN KEY (company_id, account_id) REFERENCES accounts(company_id, id);
ALTER TABLE documents ALTER COLUMN company_id DROP DEFAULT,
  ADD UNIQUE (company_id, entry_id),
  ADD FOREIGN KEY (company_id, entry_id) REFERENCES journal_entries(company_id, id),
  ADD FOREIGN KEY (company_id, contact_id) REFERENCES contacts(company_id, id);
ALTER TABLE allocations ALTER COLUMN company_id DROP DEFAULT,
  ADD FOREIGN KEY (company_id, payment_id) REFERENCES journal_entries(company_id, id),
  ADD FOREIGN KEY (company_id, document_id) REFERENCES documents(company_id, entry_id);
ALTER TABLE audit_events ALTER COLUMN company_id DROP DEFAULT,
  ADD FOREIGN KEY (company_id, entry_id) REFERENCES journal_entries(company_id, id);

CREATE INDEX journal_entries_company_date_idx ON journal_entries (company_id, entry_date, id);

CREATE FUNCTION initialize_company_accounts(workspace_id integer) RETURNS void LANGUAGE sql AS $$
  INSERT INTO accounts (company_id, code, name, category, role, liquid) VALUES
    (workspace_id, '1000', 'Cash on hand', 'asset', 'cash', true),
    (workspace_id, '1010', 'Business bank', 'asset', 'bank', true),
    (workspace_id, '1100', 'Accounts receivable', 'asset', 'receivable', false),
    (workspace_id, '2000', 'Accounts payable', 'liability', 'payable', false),
    (workspace_id, '3000', 'Opening equity', 'equity', 'capital', false),
    (workspace_id, '4000', 'Sales revenue', 'income', 'sales', false),
    (workspace_id, '5000', 'Operating expenses', 'expense', 'expense', false)
  ON CONFLICT (company_id, role) DO NOTHING;
$$;
