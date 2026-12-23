-- Rates in billionths of a franc per unit (#18, docs/03-arch.md, Datenmodell): the rates of the
-- exchange service keep up to nine decimals (IDR 0.000046805). Additive for a rollback: `rate`
-- stays in millionths for the previous version, `rate_billionths` is the rate from now on.
ALTER TABLE expense_rate ADD COLUMN rate_billionths INTEGER CHECK (rate_billionths > 0);

UPDATE expense_rate SET rate_billionths = rate * 1000;

-- A rate the previous version writes after a rollback reaches the new column without loss.
CREATE TRIGGER expense_rate_billionths_insert AFTER INSERT ON expense_rate
WHEN NEW.rate_billionths IS NULL
BEGIN
  UPDATE expense_rate SET rate_billionths = NEW.rate * 1000
  WHERE weekend_id = NEW.weekend_id AND currency = NEW.currency;
END;

CREATE TRIGGER expense_rate_billionths_update AFTER UPDATE OF rate ON expense_rate
WHEN NEW.rate <> OLD.rate AND NEW.rate_billionths IS OLD.rate_billionths
BEGIN
  UPDATE expense_rate SET rate_billionths = NEW.rate * 1000
  WHERE weekend_id = NEW.weekend_id AND currency = NEW.currency;
END;
