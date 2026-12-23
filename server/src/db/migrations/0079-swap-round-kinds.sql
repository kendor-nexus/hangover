-- Round kinds named as in the glossary (#57, B5, B6): until v0.7.0 the round before the final,
-- held when more than six destinations would reach the final, was stored as 'runoff', and the
-- round for a tie for the win in the final as 'tiebreak'. The names are swapped, so every round
-- keeps its meaning. The CHECK of migration 0005 allows both names; 0005 stays unchanged, as every
-- applied migration does. A v0.7.0 started after this migration reads running rounds crossed.
UPDATE vote_round
SET kind = CASE kind WHEN 'runoff' THEN 'tiebreak' ELSE 'runoff' END
WHERE kind IN ('runoff', 'tiebreak');
