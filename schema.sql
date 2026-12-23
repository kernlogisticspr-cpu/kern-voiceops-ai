-- Dedicated synthetic sandbox database only. Never run this on a production database.
CREATE TABLE IF NOT EXISTS demo_deliveries (
 reference TEXT PRIMARY KEY,
 service TEXT NOT NULL,
 zone TEXT NOT NULL,
 scheduled_window TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'awaiting_confirmation' CHECK(status IN ('awaiting_confirmation','confirmed','change_requested')),
 requested_window TEXT,
 revision INTEGER NOT NULL DEFAULT 0 CHECK(revision IN (0,1)),
 decision_action TEXT,
 decision_at TEXT
) STRICT;
INSERT OR IGNORE INTO demo_deliveries(reference,service,zone,scheduled_window) VALUES
 ('DEMO-001','White glove delivery','San Juan (demo)','Demo day A, 9 AM–12 PM'),
 ('DEMO-002','Installation pickup','Bayamón (demo)','Demo day A, 1–4 PM'),
 ('DEMO-003','Furniture delivery','Carolina (demo)','Demo day A, 2–5 PM');
