-- A player can win a given prize only once per round. Rejected claims are
-- still recorded for audit, so the constraint only applies to WON claims.
CREATE UNIQUE INDEX "PrizeClaim_won_unique"
  ON "PrizeClaim" ("roundId", "prizeId", "playerId")
  WHERE "status" = 'WON';
