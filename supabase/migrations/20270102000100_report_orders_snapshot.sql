-- Return a report's order history from one PostgreSQL statement snapshot.
-- This RPC is server-only: the API checks both orders.view and reports.view.
CREATE OR REPLACE FUNCTION public.report_orders_snapshot(p_shop_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_count bigint;
  v_orders jsonb;
BEGIN
  IF p_shop_id IS NULL OR btrim(p_shop_id) = '' THEN
    RAISE EXCEPTION 'REPORT_SHOP_REQUIRED';
  END IF;

  WITH limited AS MATERIALIZED (
      SELECT * FROM public.orders
      WHERE shop_id = p_shop_id
      ORDER BY created_at DESC, id DESC
      LIMIT 100001
    ), stats AS (
      SELECT count(*) AS n FROM limited
    )
  SELECT stats.n,
         CASE WHEN stats.n <= 100000 THEN
           (SELECT COALESCE(jsonb_agg(to_jsonb(o) ORDER BY o.created_at DESC, o.id DESC), '[]'::jsonb) FROM limited AS o)
         ELSE NULL END
    INTO v_count, v_orders
    FROM stats;

  IF v_count > 100000 THEN
    RAISE EXCEPTION 'REPORT_ORDER_SNAPSHOT_CAP_EXCEEDED';
  END IF;
  RETURN v_orders;
END;
$$;

REVOKE ALL ON FUNCTION public.report_orders_snapshot(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_orders_snapshot(text) TO service_role;
