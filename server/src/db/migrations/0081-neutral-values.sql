-- No German values in the database (docs/01-devplan.md, Languages): a session without a known
-- device has an empty name, which the UI shows in its language (F1.6), and an own destination
-- image has an empty title (F4.12). The default of device_name stays; the server always sets it.

UPDATE session SET device_name = '' WHERE device_name = 'Unbekanntes Gerät';
UPDATE destination_image SET title = '' WHERE source = 'own' AND title = 'Eigenes Bild';
