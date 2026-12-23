-- The categories of the list start in English on a new installation (F7.22). An installation that
-- already has a weekend keeps its list, because its names are data the administrator maintains;
-- a default the administrator renamed stays, and so does every default whose English name is
-- already taken. Migration 0075 stays unchanged, as every applied migration does.
UPDATE category
SET name = CASE id
  WHEN 'default-1' THEN 'Transport'
  WHEN 'default-2' THEN 'Groceries'
  WHEN 'default-3' THEN 'Restaurants'
  WHEN 'default-4' THEN 'Entertainment'
  WHEN 'default-5' THEN 'Lodging'
END
WHERE NOT EXISTS (SELECT 1 FROM weekend)
  AND (id, name) IN (
    VALUES ('default-1', 'Fortbewegung'), ('default-2', 'Lebensmittel'),
      ('default-3', 'Restaurants'), ('default-4', 'Unterhaltung'), ('default-5', 'Unterkunft')
  )
  AND NOT EXISTS (
    SELECT 1 FROM category other
    WHERE other.id <> category.id
      AND other.name = CASE category.id
        WHEN 'default-1' THEN 'Transport'
        WHEN 'default-2' THEN 'Groceries'
        WHEN 'default-3' THEN 'Restaurants'
        WHEN 'default-4' THEN 'Entertainment'
        WHEN 'default-5' THEN 'Lodging'
      END
  );
