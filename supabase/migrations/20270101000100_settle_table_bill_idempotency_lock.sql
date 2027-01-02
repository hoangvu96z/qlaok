-- Serialize concurrent uses of a supplied settlement key before replay lookup.
-- Keep the existing RPC signature, grants, and optimistic bill guards intact.

-- ============================================================================
-- Migration: Optimistic concurrency guard on settle_table_bill_atomic (#53)
-- Replaces the 8-argument function from 007_shop_tables.sql with a 10-argument
-- version supporting optional p_expected_total and p_expected_bill_version.
-- When supplied, settlement verifies the locked unpaid orders still match the
-- expected bill_version and total_amount before marking any order as paid.
-- ============================================================================

DROP FUNCTION IF EXISTS public.settle_table_bill_atomic(
    TEXT,
    TEXT,
    TEXT,
    TEXT,
    TEXT,
    TEXT,
    BOOLEAN,
    TIMESTAMPTZ
);

CREATE OR REPLACE FUNCTION public.settle_table_bill_atomic(
    p_shop_id TEXT,
    p_session_id TEXT DEFAULT NULL,
    p_table_label TEXT DEFAULT NULL,
    p_payment_method TEXT DEFAULT 'cash',
    p_payment_idempotency_key TEXT DEFAULT NULL,
    p_paid_by TEXT DEFAULT NULL,
    p_mark_completed BOOLEAN DEFAULT FALSE,
    p_now TIMESTAMPTZ DEFAULT NOW(),
    p_expected_total NUMERIC DEFAULT NULL,
    p_expected_bill_version INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_session TEXT;
    v_table TEXT;
    v_target_table_id TEXT;
    v_batch_key TEXT;
    v_replayed JSONB;
    v_settled JSONB;
    v_unpaid_count INTEGER;
    v_current_total NUMERIC;
    v_current_bill_version INTEGER;
BEGIN
    IF BTRIM(COALESCE(p_shop_id, '')) = '' THEN
        RAISE EXCEPTION 'MISSING_SHOP_ID: Thiếu mã cửa hàng (shop_id).';
    END IF;

    v_session := NULLIF(BTRIM(COALESCE(p_session_id, '')), '');
    v_table := NULLIF(LOWER(BTRIM(COALESCE(p_table_label, ''))), '');
    v_batch_key := NULLIF(BTRIM(COALESCE(p_payment_idempotency_key, '')), '');

    IF v_session IS NULL AND v_table IS NULL THEN
        RAISE EXCEPTION 'TABLE_BILL_EMPTY: Vui lòng cung cấp session_id hoặc table_label để tất toán bàn.';
    END IF;

    IF v_session IS NULL AND v_table IS NOT NULL THEN
        SELECT st.id INTO v_target_table_id
        FROM public.shop_tables st
        WHERE st.shop_id = p_shop_id
          AND LOWER(BTRIM(st.id)) = v_table
        LIMIT 1;

        IF v_target_table_id IS NULL THEN
            SELECT st.id INTO v_target_table_id
            FROM public.shop_tables st
            WHERE st.shop_id = p_shop_id
              AND st.is_archived = FALSE
              AND (
                  LOWER(BTRIM(st.name)) = v_table
                  OR LOWER(BTRIM(st.table_code)) = v_table
              )
            ORDER BY st.is_active DESC, st.sort_order ASC
            LIMIT 1;
        END IF;
    END IF;

    -- Serialize identical caller-supplied batch keys before checking for replay.
    -- Row locks alone cannot protect a key that has not been written yet: a
    -- simultaneous caller may otherwise wait for the unpaid rows, then see
    -- an empty bill after the first transaction commits. The lock is scoped to
    -- the transaction; hash collisions only serialize unrelated requests.
    IF v_batch_key IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(
            hashtextextended(jsonb_build_array(p_shop_id, v_batch_key)::text, 0)
        );
    END IF;

    -- 1. Check idempotent replay first: if v_batch_key was already processed,
    --    return the exact orders settled by that key without charging any new rounds!
    IF v_batch_key IS NOT NULL THEN
        PERFORM 1
        FROM public.orders o
        WHERE o.shop_id = p_shop_id
          AND (
              o.payment_idempotency_key = v_batch_key
              OR LEFT(o.payment_idempotency_key, LENGTH(v_batch_key) + 1) = v_batch_key || ':'
          )
        FOR UPDATE;

        IF FOUND THEN
            IF v_session IS NOT NULL AND EXISTS (
                SELECT 1 FROM public.orders o
                WHERE o.shop_id = p_shop_id
                  AND (o.payment_idempotency_key = v_batch_key OR LEFT(o.payment_idempotency_key, LENGTH(v_batch_key) + 1) = v_batch_key || ':')
                  AND COALESCE(o.session_id, '') <> v_session
            ) THEN
                RAISE EXCEPTION 'DUPLICATE_PAYMENT_IDEMPOTENCY_KEY: Mã khóa thanh toán gộp bàn đã được sử dụng cho phiên bàn khác.';
            END IF;

            IF v_session IS NULL AND v_table IS NOT NULL AND EXISTS (
                SELECT 1 FROM public.orders o
                WHERE o.shop_id = p_shop_id
                  AND (o.payment_idempotency_key = v_batch_key OR LEFT(o.payment_idempotency_key, LENGTH(v_batch_key) + 1) = v_batch_key || ':')
                  AND (
                      (v_target_table_id IS NOT NULL AND COALESCE(o.table_id, '') <> v_target_table_id)
                      OR (v_target_table_id IS NULL AND LOWER(BTRIM(o.table_label)) <> v_table)
                  )
            ) THEN
                RAISE EXCEPTION 'DUPLICATE_PAYMENT_IDEMPOTENCY_KEY: Mã khóa thanh toán gộp bàn đã được sử dụng cho bàn khác.';
            END IF;

            SELECT COALESCE(jsonb_agg(to_jsonb(o) ORDER BY o.created_at ASC), '[]'::jsonb)
            INTO v_replayed
            FROM public.orders o
            WHERE o.shop_id = p_shop_id
              AND (
                  o.payment_idempotency_key = v_batch_key
                  OR LEFT(o.payment_idempotency_key, LENGTH(v_batch_key) + 1) = v_batch_key || ':'
              );

            RETURN v_replayed;
        END IF;
    ELSE
        v_batch_key := 'pay-table-' || EXTRACT(EPOCH FROM p_now)::BIGINT::TEXT;
    END IF;

    -- 2. Lock strictly UNPAID, non-cancelled orders for the target session or table
    PERFORM 1
    FROM public.orders o
    WHERE o.shop_id = p_shop_id
      AND o.status <> 'cancelled'
      AND o.payment_status = 'unpaid'
      AND (
          (v_session IS NOT NULL AND o.session_id = v_session)
          OR (
              v_session IS NULL
              AND v_table IS NOT NULL
              AND (
                  (v_target_table_id IS NOT NULL AND o.table_id = v_target_table_id)
                  OR (v_target_table_id IS NULL AND o.table_id IS NULL AND LOWER(BTRIM(o.table_label)) = v_table)
              )
          )
      )
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'TABLE_BILL_EMPTY: Không tìm thấy đơn hàng chưa thanh toán nào cho bàn này.';
    END IF;

    -- 3. Compute canonical totals/version across the locked rows and verify caller expectations
    SELECT
        COUNT(*)::INTEGER,
        COALESCE(SUM(COALESCE(o.total_amount, 0)), 0),
        GREATEST(1, COALESCE(SUM(COALESCE(o.bill_version, 1)), 0))::INTEGER
    INTO v_unpaid_count, v_current_total, v_current_bill_version
    FROM public.orders o
    WHERE o.shop_id = p_shop_id
      AND o.status <> 'cancelled'
      AND o.payment_status = 'unpaid'
      AND (
          (v_session IS NOT NULL AND o.session_id = v_session)
          OR (
              v_session IS NULL
              AND v_table IS NOT NULL
              AND (
                  (v_target_table_id IS NOT NULL AND o.table_id = v_target_table_id)
                  OR (v_target_table_id IS NULL AND o.table_id IS NULL AND LOWER(BTRIM(o.table_label)) = v_table)
              )
          )
      );

    IF v_unpaid_count = 0 THEN
        RAISE EXCEPTION 'TABLE_BILL_EMPTY: Không tìm thấy đơn hàng chưa thanh toán nào cho bàn này.';
    END IF;

    IF p_expected_bill_version IS NOT NULL AND v_current_bill_version <> p_expected_bill_version THEN
        RAISE EXCEPTION 'CONCURRENT_ORDER_UPDATE: Hóa đơn bàn đã thay đổi (phiên bản hiện tại %, tổng %). Vui lòng tải lại bill trước khi thu tiền.', v_current_bill_version, v_current_total;
    END IF;

    IF p_expected_total IS NOT NULL AND v_current_total <> p_expected_total THEN
        RAISE EXCEPTION 'PRICE_CHANGED: Tổng tiền hóa đơn bàn đã thay đổi từ % sang %. Vui lòng tải lại bill trước khi thu tiền.', p_expected_total, v_current_total;
    END IF;

    WITH updated_rows AS (
        UPDATE public.orders o
        SET
            status = CASE WHEN p_mark_completed THEN 'completed' ELSE o.status END,
            payment_method = COALESCE(NULLIF(BTRIM(p_payment_method), ''), o.payment_method),
            payment_status = 'paid',
            payment_idempotency_key = v_batch_key || ':' || o.id,
            paid_at = p_now,
            paid_by = COALESCE(NULLIF(BTRIM(p_paid_by), ''), o.paid_by),
            updated_at = p_now
        WHERE o.shop_id = p_shop_id
          AND o.status <> 'cancelled'
          AND o.payment_status = 'unpaid'
          AND (
              (v_session IS NOT NULL AND o.session_id = v_session)
              OR (
                  v_session IS NULL
                  AND v_table IS NOT NULL
                  AND (
                      (v_target_table_id IS NOT NULL AND o.table_id = v_target_table_id)
                      OR (v_target_table_id IS NULL AND o.table_id IS NULL AND LOWER(BTRIM(o.table_label)) = v_table)
                  )
              )
          )
        RETURNING o.*
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(u) ORDER BY u.created_at ASC), '[]'::jsonb)
    INTO v_settled
    FROM updated_rows u;

    RETURN v_settled;
END;
$$;

REVOKE ALL ON FUNCTION public.settle_table_bill_atomic(
    TEXT,
    TEXT,
    TEXT,
    TEXT,
    TEXT,
    TEXT,
    BOOLEAN,
    TIMESTAMPTZ,
    NUMERIC,
    INTEGER
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.settle_table_bill_atomic(
    TEXT,
    TEXT,
    TEXT,
    TEXT,
    TEXT,
    TEXT,
    BOOLEAN,
    TIMESTAMPTZ,
    NUMERIC,
    INTEGER
) TO service_role;

NOTIFY pgrst, 'reload schema';
