-- pg_notify trigger: fires on every INSERT or UPDATE to comparison_results.
-- The frontend subscribes to comparison_result:<comparison_id> via Supabase Realtime Broadcast.
-- Payload is intentionally minimal — output_text and full scores jsonb are never included
-- (pg_notify has an 8 KB hard limit; full output can be KB–MB).
-- The frontend fetches full results via api.my_comparison_results after receiving this notification.

CREATE OR REPLACE FUNCTION private.notify_comparison_result()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify(
    'comparison_result:' || NEW.comparison_id::text,
    json_build_object(
      'comparison_id',   NEW.comparison_id,
      'model_id',        NEW.model_id,
      'status',          (
        SELECT status FROM private.comparisons WHERE id = NEW.comparison_id
      ),
      'composite_score', NEW.composite_score,
      'latency_ms',      NEW.latency_ms,
      'cost_usd',        NEW.cost_usd
    )::text
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER comparison_result_notify
  AFTER INSERT OR UPDATE ON private.comparison_results
  FOR EACH ROW EXECUTE FUNCTION private.notify_comparison_result();


-- Realtime channel ownership validation.
-- Called by the Realtime authorization hook before activating a
-- comparison_result:<uuid> channel subscription.
-- Returns true only if the comparison belongs to the requesting org.

CREATE OR REPLACE FUNCTION private.validate_comparison_access(
  p_comparison_id uuid,
  p_org_id        uuid
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (
    SELECT 1 FROM private.comparisons
    WHERE id              = p_comparison_id
      AND organisation_id = p_org_id
  );
$$;
