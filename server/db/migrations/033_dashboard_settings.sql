-- Numbers an admin can change on the Players page (server/dashboardSettings.js). Only changed ones
-- have a row; the others are at their default.
CREATE TABLE dashboard_settings (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
