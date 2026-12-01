-- Staff Portal Google Login: immutable sub binding + case-insensitive unique non-empty email
ALTER TABLE staff ADD COLUMN google_sub TEXT DEFAULT '';

UPDATE staff
SET email = LOWER(TRIM(email))
WHERE email IS NOT NULL AND email != LOWER(TRIM(email));

CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_unique_email
ON staff(LOWER(TRIM(email)))
WHERE TRIM(email) != '';

CREATE INDEX IF NOT EXISTS idx_staff_google_sub
ON staff(google_sub)
WHERE TRIM(google_sub) != '';
