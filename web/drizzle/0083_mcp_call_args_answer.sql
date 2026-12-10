-- mcp_calls.args and mcp_calls.answer: what a Pando MCP call was asked and what it answered (10 Dec).
--
-- The developer, looking at /admin/mcp's list of calls: "Чи можемо ми глянути які запити і які
-- відповіді на ці інструменти приходили?", then, offered a masked copy or none: "c без cleanContent".
-- Until now the log kept who, which tool, how it ended, the time and the rows — never the arguments
-- (20 Nov, invariant 7) — so what Janet's Claude searched for or checked could only be read in her chat.
--
-- Verbatim, unmasked: invariant 7's second named exception. Read only on /admin/mcp, one call at a time;
-- deleted with its row by the nightly mcp_prune after 90 days. Null for every call logged before this.
-- Additive, no rows rewritten. Applied before the deploy that writes them.
ALTER TABLE mcp_calls ADD COLUMN IF NOT EXISTS args jsonb;--> statement-breakpoint
ALTER TABLE mcp_calls ADD COLUMN IF NOT EXISTS answer text;
