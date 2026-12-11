-- 11 Dec: the conversational agent's state for one turn (docs/plans/2026-12-11-pando-agent.md, A5) —
-- what the reply offered (each place with its source and the record or finding behind it), what the
-- parent is looking for (ages, area, when, price) and what the reply left open ("free alternative?",
-- "ask parents?"). The next turn reads it, so "the first one", "where's the library?" and "we've done
-- that" resolve against what was actually sent. Additive and nullable: the old answer path never writes
-- it, and the agent's reads go through `to_jsonb(answers)` so they tolerate an environment where this
-- has not run. Names of places only, never a contributor's name or a phone (invariants 7 and 13).
ALTER TABLE answers ADD COLUMN IF NOT EXISTS agent_state jsonb;
