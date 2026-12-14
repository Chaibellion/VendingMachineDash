-- Per-character chief hall level: each character in a merged two-character account
-- has its own CH (they are two different cities), so CH can't live on the farms row.
-- NULL until the operator's roster sheet supplies it. See docs/TwoChar_Split_Plan.md.
ALTER TABLE characters ADD COLUMN ch_level INTEGER CHECK(ch_level BETWEEN 16 AND 25);
