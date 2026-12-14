-- Additive: financial projections and existing budget records are not changed.
CREATE TABLE IF NOT EXISTS "ApprovedMemoSnapshot" (
  "programId" TEXT NOT NULL REFERENCES "Program" ("id") ON DELETE RESTRICT,
  "startYear" INTEGER NOT NULL CHECK ("startYear" BETWEEN 2000 AND 2100),
  "startSemester" INTEGER NOT NULL CHECK ("startSemester" IN (1, 2)),
  "academicVersion" TEXT NOT NULL CHECK (length("academicVersion") BETWEEN 1 AND 40),
  "memoReference" TEXT NOT NULL CHECK (length("memoReference") BETWEEN 3 AND 40),
  "sourceHash" TEXT NOT NULL CHECK (length("sourceHash") = 64),
  "payload" TEXT NOT NULL CHECK (json_valid("payload")),
  "recordedBy" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE RESTRICT,
  "createdAt" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("programId", "startYear", "startSemester", "academicVersion")
) WITHOUT ROWID;
