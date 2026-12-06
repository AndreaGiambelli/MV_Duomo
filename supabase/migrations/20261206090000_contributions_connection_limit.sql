-- Milano Visibile — Contributions' role: CONNECTION LIMIT 6 (was 4).
--
-- Cloudflare Hyperdrive does not accept an origin connection limit below 5
-- (staging configuration mv-staging-contributions, 6 December 2026). As for
-- Participation (Hyperdrive 5, role 6), the role's limit must stay ABOVE
-- Hyperdrive's: Hyperdrive's limit is soft (it may be exceeded now and then),
-- the role's is hard and refuses the extra connection, which the backend
-- answers with a clean 503. With 4 the hard limit would bite first.
--
-- Budget on the database (Supabase Free: 60 direct connections):
-- participation 6 + contributions 6 + research_analytics 4 = 16.
-- research_analytics will need the same change when it gets its Hyperdrive.
-- Nothing else changes; one transaction.

begin;

alter role mv_contributions_backend connection limit 6;

commit;
