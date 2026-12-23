-- Device name of a session, derived from the header User-Agent at sign-in (#40, F1.6). Neither
-- the header itself nor the address is stored; sessions from before are an unknown device.

ALTER TABLE session ADD COLUMN device_name TEXT NOT NULL DEFAULT 'Unbekanntes Gerät';
