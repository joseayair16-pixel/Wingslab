# Confirmation audit integration limits

- The by-ID claimed-driver primitive audits the authenticated subject in the
  same transaction, after authorization and a successful conditional update.
  Legacy bearer flows never infer an actor.
- The restaurant route opts into normal and emergency auditing only when all
  account API flags and the security interlock are satisfied at registration.
  It passes the authenticated restaurant user ID; audit errors propagate and
  abort the transaction. The interlock remains closed in this version. Legacy
  mode does not access the audit table. If enabled in a future rollout, the
  audit migration must be applied before traffic; a missing table fails closed.
- The prepared, unapplied audit migration now includes `RESTAURANT` as well as
  `RESTAURANT_EMERGENCY`. Do not edit an already-applied migration: if it was
  applied elsewhere, a separately reviewed forward migration is required.
- Unit tests use simulated transactions and SQL mocks. They do not prove
  PostgreSQL rollback, locking, concurrent confirmation uniqueness, foreign
  keys, timestamp equality or the SQL authorization predicates. These require
  isolated PostgreSQL integration tests with the prepared migrations applied;
  no production or existing development database should be used.
