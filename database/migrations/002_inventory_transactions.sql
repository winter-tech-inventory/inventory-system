-- Authenticated inventory actions for the new frontend.
-- Apply only after migration 001 has been reviewed and tested.
-- All stock calculations and related rows are committed in one transaction.

BEGIN;

CREATE OR REPLACE FUNCTION public.inventory_save_category(
    p_category_id BIGINT,
    p_category_name TEXT,
    p_description TEXT
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
DECLARE
    v_category_id BIGINT;
BEGIN
    IF public.inventory_current_user_id() IS NULL THEN
        RAISE EXCEPTION 'บัญชีนี้ไม่ได้รับอนุญาต';
    END IF;
    IF NULLIF(BTRIM(p_category_name), '') IS NULL THEN
        RAISE EXCEPTION 'กรุณากรอกชื่อหมวดหมู่';
    END IF;

    IF COALESCE(p_category_id, 0) > 0 THEN
        UPDATE public.categories
        SET category_name = BTRIM(p_category_name),
            description = NULLIF(BTRIM(COALESCE(p_description, '')), '')
        WHERE category_id = p_category_id
          AND deleted_at IS NULL
        RETURNING category_id INTO v_category_id;
        IF v_category_id IS NULL THEN
            RAISE EXCEPTION 'ไม่พบหมวดหมู่ที่ต้องการแก้ไข';
        END IF;
    ELSE
        INSERT INTO public.categories (category_name, description)
        VALUES (
            BTRIM(p_category_name),
            NULLIF(BTRIM(COALESCE(p_description, '')), '')
        )
        RETURNING category_id INTO v_category_id;
    END IF;

    RETURN v_category_id;
EXCEPTION
    WHEN unique_violation THEN
        RAISE EXCEPTION 'ชื่อหมวดหมู่นี้มีอยู่แล้ว';
END
$function$;

DROP POLICY IF EXISTS inventory_assets_linked_insert ON storage.objects;
DROP POLICY IF EXISTS inventory_assets_linked_update ON storage.objects;
DROP POLICY IF EXISTS inventory_assets_admin_delete ON storage.objects;
DROP POLICY IF EXISTS inventory_assets_owner_delete ON storage.objects;
DROP POLICY IF EXISTS inventory_assets_linked_insert_guard ON storage.objects;
DROP POLICY IF EXISTS inventory_assets_linked_update_guard ON storage.objects;
DROP POLICY IF EXISTS inventory_assets_delete_guard ON storage.objects;
DROP POLICY IF EXISTS inventory_documents_linked_insert ON storage.objects;
DROP POLICY IF EXISTS inventory_documents_admin_update ON storage.objects;
DROP POLICY IF EXISTS inventory_documents_admin_delete ON storage.objects;
DROP POLICY IF EXISTS inventory_documents_owner_delete ON storage.objects;
DROP POLICY IF EXISTS inventory_documents_linked_insert_guard ON storage.objects;
DROP POLICY IF EXISTS inventory_documents_admin_update_guard ON storage.objects;
DROP POLICY IF EXISTS inventory_documents_delete_guard ON storage.objects;

CREATE OR REPLACE FUNCTION public.inventory_soft_delete_category(p_category_id BIGINT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
BEGIN
    IF public.inventory_current_user_id() IS NULL THEN
        RAISE EXCEPTION 'บัญชีนี้ไม่ได้รับอนุญาต';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.products
        WHERE category_id = p_category_id AND deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'ย้ายหมวดหมู่ไปถังขยะไม่ได้ เพราะยังมีสินค้าใช้งานอยู่';
    END IF;
    UPDATE public.categories
    SET deleted_at = CURRENT_TIMESTAMP,
        deleted_by = public.inventory_current_user_id()
    WHERE category_id = p_category_id
      AND deleted_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ไม่พบหมวดหมู่ที่ต้องการลบ';
    END IF;
END
$function$;

CREATE OR REPLACE FUNCTION public.inventory_save_product(
    p_product_id BIGINT,
    p_reference_code TEXT,
    p_product_code TEXT,
    p_product_name TEXT,
    p_product_name_en TEXT,
    p_model TEXT,
    p_size TEXT,
    p_packaging TEXT,
    p_image TEXT,
    p_category_id BIGINT,
    p_quantity INTEGER,
    p_unit TEXT,
    p_minimum_stock INTEGER,
    p_description TEXT
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
DECLARE
    v_product_id BIGINT;
    v_user_id BIGINT;
    v_document_id BIGINT;
    v_document_no TEXT;
BEGIN
    v_user_id := public.inventory_current_user_id();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'บัญชีนี้ไม่ได้รับอนุญาต';
    END IF;
    IF NULLIF(BTRIM(p_product_code), '') IS NULL
       OR NULLIF(BTRIM(p_product_name), '') IS NULL
       OR NULLIF(BTRIM(p_size), '') IS NULL
       OR NULLIF(BTRIM(p_unit), '') IS NULL
       OR BTRIM(p_unit) = '-'
       OR COALESCE(p_category_id, 0) <= 0 THEN
        RAISE EXCEPTION 'กรุณากรอกรหัส ชื่อ หมวดหมู่ ขนาด และหน่วยสินค้าให้ครบ';
    END IF;
    IF COALESCE(p_quantity, -1) < 0 OR COALESCE(p_minimum_stock, -1) < 0 THEN
        RAISE EXCEPTION 'จำนวนสินค้าและ Stock ขั้นต่ำต้องไม่ติดลบ';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.categories
        WHERE category_id = p_category_id AND deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'ไม่พบหมวดหมู่ที่เลือก';
    END IF;

    IF COALESCE(p_product_id, 0) > 0 THEN
        UPDATE public.products
        SET reference_code = NULLIF(BTRIM(COALESCE(p_reference_code, '')), ''),
            product_code = BTRIM(p_product_code),
            product_name = BTRIM(p_product_name),
            product_name_en = NULLIF(BTRIM(COALESCE(p_product_name_en, '')), ''),
            model = NULLIF(BTRIM(COALESCE(p_model, '')), ''),
            size = BTRIM(p_size),
            packaging = NULLIF(BTRIM(COALESCE(p_packaging, '')), ''),
            image = NULLIF(BTRIM(COALESCE(p_image, '')), ''),
            product_image = NULLIF(BTRIM(COALESCE(p_image, '')), ''),
            category_id = p_category_id,
            unit = BTRIM(p_unit),
            minimum_stock = p_minimum_stock,
            description = NULLIF(BTRIM(COALESCE(p_description, '')), '')
        WHERE product_id = p_product_id
          AND deleted_at IS NULL
        RETURNING product_id INTO v_product_id;
        IF v_product_id IS NULL THEN
            RAISE EXCEPTION 'ไม่พบสินค้าที่ต้องการแก้ไข';
        END IF;
    ELSE
        INSERT INTO public.products (
            reference_code, product_code, product_name, product_name_en,
            model, size, packaging, image, product_image, category_id,
            quantity, unit, minimum_stock, description
        )
        VALUES (
            NULLIF(BTRIM(COALESCE(p_reference_code, '')), ''),
            BTRIM(p_product_code),
            BTRIM(p_product_name),
            NULLIF(BTRIM(COALESCE(p_product_name_en, '')), ''),
            NULLIF(BTRIM(COALESCE(p_model, '')), ''),
            BTRIM(p_size),
            NULLIF(BTRIM(COALESCE(p_packaging, '')), ''),
            NULLIF(BTRIM(COALESCE(p_image, '')), ''),
            NULLIF(BTRIM(COALESCE(p_image, '')), ''),
            p_category_id,
            p_quantity,
            BTRIM(p_unit),
            p_minimum_stock,
            NULLIF(BTRIM(COALESCE(p_description, '')), '')
        )
        RETURNING product_id INTO v_product_id;

        IF p_quantity > 0 THEN
            v_document_no := 'OP-' || TO_CHAR(CURRENT_TIMESTAMP, 'YYYYMMDD-HH24MISS')
                || '-' || UPPER(SUBSTRING(REPLACE(pg_catalog.gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 6));
            INSERT INTO public.stock_documents (
                document_no, document_type, document_date, notes, user_id
            )
            VALUES (
                v_document_no, 'IN', CURRENT_TIMESTAMP, 'ยอดยกมาตอนเพิ่มสินค้า', v_user_id
            )
            RETURNING document_id INTO v_document_id;
            INSERT INTO public.stock_movements (
                document_id, product_id, movement_type, quantity, reference_no,
                movement_date, notes, user_id
            )
            VALUES (
                v_document_id, v_product_id, 'IN', p_quantity, v_document_no,
                CURRENT_TIMESTAMP, 'ยอดยกมาตอนเพิ่มสินค้า', v_user_id
            );
        END IF;
    END IF;
    RETURN v_product_id;
EXCEPTION
    WHEN unique_violation THEN
        RAISE EXCEPTION 'รหัสสินค้านี้มีอยู่แล้ว';
END
$function$;

CREATE OR REPLACE FUNCTION public.inventory_soft_delete_product(p_product_id BIGINT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
BEGIN
    IF public.inventory_current_user_id() IS NULL THEN
        RAISE EXCEPTION 'บัญชีนี้ไม่ได้รับอนุญาต';
    END IF;
    UPDATE public.products
    SET deleted_at = CURRENT_TIMESTAMP,
        deleted_by = public.inventory_current_user_id()
    WHERE product_id = p_product_id
      AND deleted_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ไม่พบสินค้าที่ต้องการลบ';
    END IF;
END
$function$;

CREATE OR REPLACE FUNCTION public.inventory_request_restock(
    p_product_id BIGINT,
    p_requested_qty INTEGER,
    p_note TEXT,
    p_suggested_min_stock INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
DECLARE
    v_user_id BIGINT;
    v_stock INTEGER;
    v_request_id BIGINT;
    v_request_no TEXT;
BEGIN
    v_user_id := public.inventory_current_user_id();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'บัญชีนี้ไม่ได้รับอนุญาต';
    END IF;
    IF COALESCE(p_requested_qty, 0) <= 0 THEN
        RAISE EXCEPTION 'จำนวนที่สั่งเข้าต้องมากกว่า 0';
    END IF;
    IF p_suggested_min_stock IS NOT NULL AND p_suggested_min_stock < 0 THEN
        RAISE EXCEPTION 'Stock ขั้นต่ำต้องไม่ติดลบ';
    END IF;

    SELECT quantity INTO v_stock
    FROM public.products
    WHERE product_id = p_product_id AND deleted_at IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ไม่พบสินค้าในระบบ';
    END IF;

    v_request_no := 'PR-' || TO_CHAR(CURRENT_TIMESTAMP, 'YYYYMMDDHH24MISS')
        || '-' || UPPER(SUBSTRING(REPLACE(pg_catalog.gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 6));
    INSERT INTO public.restock_requests (
        request_no, product_id, requested_qty, current_stock_at_request,
        suggested_min_stock, note, status, requested_by, requested_at
    )
    VALUES (
        v_request_no, p_product_id, p_requested_qty, v_stock,
        p_suggested_min_stock, NULLIF(BTRIM(COALESCE(p_note, '')), ''),
        'pending', v_user_id, CURRENT_TIMESTAMP
    )
    RETURNING request_id INTO v_request_id;

    RETURN jsonb_build_object('request_id', v_request_id, 'request_no', v_request_no);
END
$function$;

CREATE OR REPLACE FUNCTION public.inventory_review_restock(
    p_request_id BIGINT,
    p_decision TEXT,
    p_note TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
DECLARE
    v_request public.restock_requests%ROWTYPE;
BEGIN
    IF NOT public.inventory_is_admin() THEN
        RAISE EXCEPTION 'เฉพาะ Admin เท่านั้นที่อนุมัติหรือปฏิเสธคำขอได้';
    END IF;
    IF LOWER(COALESCE(p_decision, '')) NOT IN ('approve', 'reject') THEN
        RAISE EXCEPTION 'คำสั่งอนุมัติไม่ถูกต้อง';
    END IF;

    SELECT * INTO v_request
    FROM public.restock_requests
    WHERE request_id = p_request_id AND deleted_at IS NULL
    FOR UPDATE;
    IF NOT FOUND OR v_request.status <> 'pending' THEN
        RAISE EXCEPTION 'คำขอไม่พบหรือไม่ได้อยู่ในสถานะรออนุมัติ';
    END IF;

    IF LOWER(p_decision) = 'approve' THEN
        UPDATE public.restock_requests
        SET status = 'approved',
            approved_by = public.inventory_current_user_id(),
            approved_at = CURRENT_TIMESTAMP
        WHERE request_id = p_request_id;

        IF v_request.suggested_min_stock IS NOT NULL THEN
            UPDATE public.products
            SET minimum_stock = GREATEST(minimum_stock, v_request.suggested_min_stock)
            WHERE product_id = v_request.product_id AND deleted_at IS NULL;
        END IF;
    ELSE
        UPDATE public.restock_requests
        SET status = 'rejected',
            approved_by = public.inventory_current_user_id(),
            approved_at = CURRENT_TIMESTAMP,
            order_note = COALESCE(NULLIF(BTRIM(p_note), ''), 'ไม่อนุมัติรายการสั่งซื้อ')
        WHERE request_id = p_request_id;
    END IF;
END
$function$;

CREATE OR REPLACE FUNCTION public.inventory_complete_restock(
    p_request_id BIGINT,
    p_order_note TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
BEGIN
    IF public.inventory_current_user_id() IS NULL THEN
        RAISE EXCEPTION 'บัญชีนี้ไม่ได้รับอนุญาต';
    END IF;
    UPDATE public.restock_requests
    SET status = 'completed',
        completed_by = public.inventory_current_user_id(),
        completed_at = CURRENT_TIMESTAMP,
        order_note = COALESCE(NULLIF(BTRIM(p_order_note), ''), 'ดำเนินการสั่งซื้อสินค้าเรียบร้อยแล้ว')
    WHERE request_id = p_request_id
      AND deleted_at IS NULL
      AND status = 'approved';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'คำขอต้องได้รับอนุมัติก่อนจึงจะบันทึกการสั่งซื้อได้';
    END IF;
END
$function$;

CREATE OR REPLACE FUNCTION public.inventory_soft_delete_restock(p_request_id BIGINT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
BEGIN
    IF public.inventory_current_user_id() IS NULL THEN
        RAISE EXCEPTION 'บัญชีนี้ไม่ได้รับอนุญาต';
    END IF;
    UPDATE public.restock_requests
    SET deleted_at = CURRENT_TIMESTAMP,
        deleted_by = public.inventory_current_user_id()
    WHERE request_id = p_request_id
      AND deleted_at IS NULL
      AND received_at IS NULL
      AND (requested_by = public.inventory_current_user_id() OR public.inventory_is_admin());
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ไม่พบคำขอสั่งซื้อ';
    END IF;
END
$function$;

CREATE OR REPLACE FUNCTION public.inventory_create_stock_document(
    p_document_no TEXT,
    p_document_type TEXT,
    p_document_date TIMESTAMPTZ,
    p_notes TEXT,
    p_document_file TEXT,
    p_items JSONB
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
DECLARE
    v_user_id BIGINT;
    v_document_id BIGINT;
    v_document_no TEXT;
    v_type TEXT;
    v_item JSONB;
    v_product_id BIGINT;
    v_quantity INTEGER;
    v_stock INTEGER;
    v_new_stock INTEGER;
    v_code TEXT;
    v_unit TEXT;
BEGIN
    v_user_id := public.inventory_current_user_id();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'บัญชีนี้ไม่ได้รับอนุญาต';
    END IF;
    v_type := UPPER(BTRIM(COALESCE(p_document_type, '')));
    IF v_type NOT IN ('IN', 'OUT') THEN
        RAISE EXCEPTION 'ประเภทเอกสารต้องเป็น IN หรือ OUT';
    END IF;
    IF p_items IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'รูปแบบรายการสินค้าไม่ถูกต้อง';
    END IF;
    IF jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'กรุณาเพิ่มสินค้าอย่างน้อย 1 รายการ';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM jsonb_to_recordset(p_items) AS item(product_id BIGINT, quantity INTEGER)
        WHERE COALESCE(item.product_id, 0) <= 0 OR COALESCE(item.quantity, 0) <= 0
    ) THEN
        RAISE EXCEPTION 'สินค้าและจำนวนต้องถูกต้อง และจำนวนต้องมากกว่า 0';
    END IF;
    IF (
        SELECT COUNT(*) <> COUNT(DISTINCT item.product_id)
        FROM jsonb_to_recordset(p_items) AS item(product_id BIGINT, quantity INTEGER)
    ) THEN
        RAISE EXCEPTION 'ไม่สามารถเพิ่มสินค้าซ้ำในเอกสารเดียวกันได้';
    END IF;

    v_document_no := NULLIF(BTRIM(COALESCE(p_document_no, '')), '');
    IF v_document_no IS NULL THEN
        v_document_no := CASE WHEN v_type = 'IN' THEN 'GR-' ELSE 'GI-' END
            || TO_CHAR(CURRENT_TIMESTAMP, 'YYYYMMDD-HH24MISS')
            || '-' || UPPER(SUBSTRING(REPLACE(pg_catalog.gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 6));
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_document_no, 0));
    IF EXISTS (SELECT 1 FROM public.stock_documents WHERE document_no = v_document_no) THEN
        RAISE EXCEPTION 'เลขที่เอกสารนี้มีอยู่แล้ว';
    END IF;

    INSERT INTO public.stock_documents (
        document_no, document_type, document_date, document_file, notes, user_id
    )
    VALUES (
        v_document_no, v_type, COALESCE(p_document_date, CURRENT_TIMESTAMP),
        NULLIF(BTRIM(COALESCE(p_document_file, '')), ''),
        NULLIF(BTRIM(COALESCE(p_notes, '')), ''),
        v_user_id
    )
    RETURNING document_id INTO v_document_id;

    FOR v_item IN
        SELECT value
        FROM jsonb_array_elements(p_items) AS items(value)
        ORDER BY (value ->> 'product_id')::BIGINT
    LOOP
        v_product_id := (v_item ->> 'product_id')::BIGINT;
        v_quantity := (v_item ->> 'quantity')::INTEGER;
        SELECT quantity, product_code, unit
        INTO v_stock, v_code, v_unit
        FROM public.products
        WHERE product_id = v_product_id AND deleted_at IS NULL
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'ไม่พบสินค้าหมายเลข %', v_product_id;
        END IF;

        IF v_type = 'OUT' AND v_quantity > v_stock THEN
            RAISE EXCEPTION 'สินค้า % มี Stock ไม่เพียงพอ (คงเหลือ % %)',
                v_code, v_stock, COALESCE(v_unit, '');
        END IF;
        v_new_stock := CASE WHEN v_type = 'IN' THEN v_stock + v_quantity ELSE v_stock - v_quantity END;

        UPDATE public.products SET quantity = v_new_stock WHERE product_id = v_product_id;
        INSERT INTO public.stock_movements (
            document_id, product_id, movement_type, quantity, reference_no,
            movement_date, notes, document_file, user_id
        )
        VALUES (
            v_document_id, v_product_id, v_type, v_quantity, v_document_no,
            COALESCE(p_document_date, CURRENT_TIMESTAMP),
            NULLIF(BTRIM(COALESCE(p_notes, '')), ''),
            NULLIF(BTRIM(COALESCE(p_document_file, '')), ''),
            v_user_id
        );
    END LOOP;

    RETURN v_document_id;
END
$function$;

CREATE OR REPLACE FUNCTION public.inventory_receive_restock(
    p_request_id BIGINT,
    p_received_qty INTEGER,
    p_document_no TEXT DEFAULT NULL,
    p_document_date TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    p_notes TEXT DEFAULT NULL,
    p_document_file TEXT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
DECLARE
    v_request public.restock_requests%ROWTYPE;
    v_document_id BIGINT;
    v_movement_id BIGINT;
    v_unit TEXT;
BEGIN
    IF public.inventory_current_user_id() IS NULL THEN
        RAISE EXCEPTION 'บัญชีนี้ไม่ได้รับอนุญาต';
    END IF;
    IF COALESCE(p_received_qty, 0) <= 0 THEN
        RAISE EXCEPTION 'จำนวนรับเข้าต้องมากกว่า 0';
    END IF;

    SELECT * INTO v_request
    FROM public.restock_requests
    WHERE request_id = p_request_id AND deleted_at IS NULL
    FOR UPDATE;
    IF NOT FOUND OR v_request.status <> 'completed' OR v_request.received_at IS NOT NULL THEN
        RAISE EXCEPTION 'คำขอต้องสั่งซื้อแล้วและยังไม่รับเข้าคลัง';
    END IF;

    SELECT unit INTO v_unit
    FROM public.products
    WHERE product_id = v_request.product_id AND deleted_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ไม่พบสินค้าในคำขอนี้';
    END IF;

    v_document_id := public.inventory_create_stock_document(
        p_document_no,
        'IN',
        p_document_date,
        COALESCE(NULLIF(BTRIM(p_notes), ''), 'รับสินค้าเข้าจากคำขอ ' || v_request.request_no),
        p_document_file,
        jsonb_build_array(jsonb_build_object(
            'product_id', v_request.product_id,
            'quantity', p_received_qty
        ))
    );

    SELECT movement_id INTO v_movement_id
    FROM public.stock_movements
    WHERE document_id = v_document_id
    ORDER BY movement_id
    LIMIT 1;

    UPDATE public.restock_requests
    SET received_at = CURRENT_TIMESTAMP,
        received_qty = p_received_qty,
        received_movement_id = v_movement_id
    WHERE request_id = p_request_id;

    RETURN v_document_id;
END
$function$;

CREATE OR REPLACE FUNCTION public.inventory_review_stock_document(
    p_document_id BIGINT,
    p_action TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
DECLARE
    v_document public.stock_documents%ROWTYPE;
    v_movement RECORD;
    v_stock INTEGER;
    v_new_stock INTEGER;
BEGIN
    IF NOT public.inventory_is_admin() THEN
        RAISE EXCEPTION 'เฉพาะ Admin เท่านั้นที่จัดการเอกสาร Stock ได้';
    END IF;
    IF LOWER(COALESCE(p_action, '')) NOT IN ('trash', 'restore') THEN
        RAISE EXCEPTION 'คำสั่งจัดการเอกสารไม่ถูกต้อง';
    END IF;

    SELECT * INTO v_document
    FROM public.stock_documents
    WHERE document_id = p_document_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ไม่พบเอกสาร Stock';
    END IF;

    IF LOWER(p_action) = 'trash' AND v_document.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'เอกสารนี้อยู่ในถังขยะแล้ว';
    ELSIF LOWER(p_action) = 'restore' AND v_document.deleted_at IS NULL THEN
        RAISE EXCEPTION 'เอกสารนี้ไม่ได้อยู่ในถังขยะ';
    END IF;

    FOR v_movement IN
        SELECT movement_id, product_id, movement_type, quantity
        FROM public.stock_movements
        WHERE document_id = p_document_id
          AND ((LOWER(p_action) = 'trash' AND deleted_at IS NULL)
            OR (LOWER(p_action) = 'restore' AND deleted_at IS NOT NULL))
        ORDER BY product_id, movement_id
        FOR UPDATE
    LOOP
        SELECT quantity INTO v_stock
        FROM public.products
        WHERE product_id = v_movement.product_id
          AND (LOWER(p_action) = 'trash' OR deleted_at IS NULL)
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'ไม่พบสินค้าที่เกี่ยวข้อง หรือกู้คืนสินค้าก่อนเอกสาร Stock';
        END IF;

        IF LOWER(p_action) = 'trash' THEN
            v_new_stock := CASE WHEN v_movement.movement_type = 'IN'
                THEN v_stock - v_movement.quantity
                ELSE v_stock + v_movement.quantity
            END;
        ELSE
            v_new_stock := CASE WHEN v_movement.movement_type = 'IN'
                THEN v_stock + v_movement.quantity
                ELSE v_stock - v_movement.quantity
            END;
        END IF;
        IF v_new_stock < 0 THEN
            RAISE EXCEPTION 'ไม่สามารถกู้คืนเอกสารได้ เพราะ Stock ของสินค้าหมายเลข % ไม่เพียงพอ',
                v_movement.product_id;
        END IF;
        UPDATE public.products SET quantity = v_new_stock WHERE product_id = v_movement.product_id;
        UPDATE public.stock_movements
        SET deleted_at = CASE WHEN LOWER(p_action) = 'trash' THEN CURRENT_TIMESTAMP ELSE NULL END,
            deleted_by = CASE WHEN LOWER(p_action) = 'trash' THEN public.inventory_current_user_id() ELSE NULL END
        WHERE movement_id = v_movement.movement_id;
    END LOOP;

    UPDATE public.stock_documents
    SET deleted_at = CASE WHEN LOWER(p_action) = 'trash' THEN CURRENT_TIMESTAMP ELSE NULL END,
        deleted_by = CASE WHEN LOWER(p_action) = 'trash' THEN public.inventory_current_user_id() ELSE NULL END
    WHERE document_id = p_document_id;

    IF LOWER(p_action) = 'trash' THEN
        UPDATE public.restock_requests
        SET received_at = NULL, received_qty = NULL
        WHERE received_movement_id IN (
            SELECT movement_id FROM public.stock_movements WHERE document_id = p_document_id
        );
    ELSE
        UPDATE public.restock_requests AS request
        SET received_at = CURRENT_TIMESTAMP,
            received_qty = movement.quantity
        FROM public.stock_movements AS movement
        WHERE request.received_movement_id = movement.movement_id
          AND movement.document_id = p_document_id
          AND movement.deleted_at IS NULL;
    END IF;
END
$function$;

CREATE OR REPLACE FUNCTION public.inventory_admin_update_role(
    p_user_id BIGINT,
    p_role TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
DECLARE
    v_current_role TEXT;
BEGIN
    IF NOT public.inventory_is_admin() THEN
        RAISE EXCEPTION 'เฉพาะ Admin เท่านั้นที่เปลี่ยนสิทธิ์ผู้ใช้ได้';
    END IF;
    IF LOWER(COALESCE(p_role, '')) NOT IN ('admin', 'user') THEN
        RAISE EXCEPTION 'สิทธิ์ผู้ใช้ไม่ถูกต้อง';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('inventory-admin-roster', 0)
    );
    IF p_user_id = public.inventory_current_user_id() AND LOWER(p_role) <> 'admin' THEN
        RAISE EXCEPTION 'ไม่สามารถลดสิทธิ์ Admin ของบัญชีที่กำลังใช้งานได้';
    END IF;
    SELECT LOWER(role) INTO v_current_role
    FROM public.users
    WHERE user_id = p_user_id AND deleted_at IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ไม่พบผู้ใช้งาน';
    END IF;
    IF v_current_role = 'admin' AND LOWER(p_role) <> 'admin'
       AND (SELECT COUNT(*) FROM public.users WHERE LOWER(role) = 'admin' AND deleted_at IS NULL) <= 1 THEN
        RAISE EXCEPTION 'ต้องมี Admin ที่ใช้งานได้อย่างน้อย 1 บัญชี';
    END IF;
    UPDATE public.users SET role = LOWER(p_role)
    WHERE user_id = p_user_id AND deleted_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ไม่พบผู้ใช้งาน';
    END IF;
END
$function$;

CREATE OR REPLACE FUNCTION public.inventory_admin_soft_delete_user(p_user_id BIGINT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
DECLARE
    v_target_role TEXT;
BEGIN
    IF NOT public.inventory_is_admin() THEN
        RAISE EXCEPTION 'เฉพาะ Admin เท่านั้นที่จัดการผู้ใช้ได้';
    END IF;
    IF p_user_id = public.inventory_current_user_id() THEN
        RAISE EXCEPTION 'ไม่สามารถย้ายบัญชีที่กำลังใช้งานไปถังขยะได้';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('inventory-admin-roster', 0)
    );
    SELECT LOWER(role) INTO v_target_role
    FROM public.users
    WHERE user_id = p_user_id AND deleted_at IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ไม่พบผู้ใช้งาน';
    END IF;
    IF v_target_role = 'admin'
       AND (SELECT COUNT(*) FROM public.users WHERE LOWER(role) = 'admin' AND deleted_at IS NULL) <= 1 THEN
        RAISE EXCEPTION 'ต้องมี Admin ที่ใช้งานได้อย่างน้อย 1 บัญชี';
    END IF;
    UPDATE public.users
    SET deleted_at = CURRENT_TIMESTAMP,
        deleted_by = public.inventory_current_user_id()
    WHERE user_id = p_user_id AND deleted_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ไม่พบผู้ใช้งาน';
    END IF;
END
$function$;

CREATE OR REPLACE FUNCTION public.inventory_admin_restore_entity(
    p_entity_type TEXT,
    p_entity_id BIGINT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
DECLARE
    v_type TEXT := LOWER(BTRIM(COALESCE(p_entity_type, '')));
BEGIN
    IF NOT public.inventory_is_admin() THEN
        RAISE EXCEPTION 'เฉพาะ Admin เท่านั้นที่กู้คืนรายการได้';
    END IF;

    IF v_type = 'product' THEN
        IF EXISTS (
            SELECT 1
            FROM public.products AS product
            JOIN public.categories AS category USING (category_id)
            WHERE product.product_id = p_entity_id
              AND category.deleted_at IS NOT NULL
        ) THEN
            RAISE EXCEPTION 'กู้คืนหมวดหมู่ของสินค้าก่อน';
        END IF;
        UPDATE public.products
        SET deleted_at = NULL, deleted_by = NULL
        WHERE product_id = p_entity_id AND deleted_at IS NOT NULL;
    ELSIF v_type = 'category' THEN
        UPDATE public.categories
        SET deleted_at = NULL, deleted_by = NULL
        WHERE category_id = p_entity_id AND deleted_at IS NOT NULL;
    ELSIF v_type = 'restock' THEN
        IF EXISTS (
            SELECT 1
            FROM public.restock_requests AS request
            JOIN public.products AS product USING (product_id)
            WHERE request.request_id = p_entity_id
              AND product.deleted_at IS NOT NULL
        ) THEN
            RAISE EXCEPTION 'กู้คืนสินค้าที่เกี่ยวข้องก่อน';
        END IF;
        UPDATE public.restock_requests
        SET deleted_at = NULL, deleted_by = NULL
        WHERE request_id = p_entity_id AND deleted_at IS NOT NULL;
    ELSIF v_type = 'user' THEN
        UPDATE public.users
        SET deleted_at = NULL, deleted_by = NULL
        WHERE user_id = p_entity_id AND deleted_at IS NOT NULL;
    ELSE
        RAISE EXCEPTION 'ประเภทรายการที่ต้องการกู้คืนไม่ถูกต้อง';
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ไม่พบรายการในถังขยะ';
    END IF;
EXCEPTION
    WHEN unique_violation THEN
        RAISE EXCEPTION 'กู้คืนไม่ได้ เนื่องจากข้อมูลที่มีรหัสซ้ำอยู่แล้ว';
END
$function$;

CREATE OR REPLACE FUNCTION public.inventory_admin_create_app_user(
    p_auth_user_id UUID,
    p_username TEXT,
    p_full_name TEXT,
    p_role TEXT
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
DECLARE
    v_user_id BIGINT;
BEGIN
    IF COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'การสร้างผู้ใช้ต้องเรียกผ่านระบบผู้ดูแลที่ปลอดภัย';
    END IF;
    IF p_auth_user_id IS NULL
       OR NULLIF(BTRIM(p_username), '') IS NULL
       OR NULLIF(BTRIM(p_full_name), '') IS NULL
       OR LOWER(COALESCE(p_role, '')) NOT IN ('admin', 'user') THEN
        RAISE EXCEPTION 'ข้อมูลผู้ใช้ไม่ถูกต้อง';
    END IF;

    INSERT INTO public.users (username, password, full_name, role)
    VALUES (
        BTRIM(p_username),
        extensions.crypt(
            pg_catalog.encode(extensions.gen_random_bytes(48), 'hex'),
            extensions.gen_salt('bf')
        ),
        BTRIM(p_full_name),
        LOWER(p_role)
    )
    RETURNING user_id INTO v_user_id;

    INSERT INTO public.inventory_auth_links (auth_user_id, app_user_id)
    VALUES (p_auth_user_id, v_user_id);
    RETURN v_user_id;
EXCEPTION
    WHEN unique_violation THEN
        RAISE EXCEPTION 'Username นี้มีอยู่แล้ว หรือบัญชี Auth ถูกผูกกับผู้ใช้อื่นแล้ว';
END
$function$;

REVOKE ALL ON FUNCTION public.inventory_save_category(BIGINT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_soft_delete_category(BIGINT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_save_product(BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT, INTEGER, TEXT, INTEGER, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_soft_delete_product(BIGINT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_request_restock(BIGINT, INTEGER, TEXT, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_review_restock(BIGINT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_complete_restock(BIGINT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_soft_delete_restock(BIGINT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_create_stock_document(TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_receive_restock(BIGINT, INTEGER, TEXT, TIMESTAMPTZ, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_review_stock_document(BIGINT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_admin_update_role(BIGINT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_admin_soft_delete_user(BIGINT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_admin_restore_entity(TEXT, BIGINT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_admin_create_app_user(UUID, TEXT, TEXT, TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.inventory_save_category(BIGINT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_soft_delete_category(BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_save_product(BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT, INTEGER, TEXT, INTEGER, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_soft_delete_product(BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_request_restock(BIGINT, INTEGER, TEXT, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_review_restock(BIGINT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_complete_restock(BIGINT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_soft_delete_restock(BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_create_stock_document(TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_receive_restock(BIGINT, INTEGER, TEXT, TIMESTAMPTZ, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_review_stock_document(BIGINT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_admin_update_role(BIGINT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_admin_soft_delete_user(BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_admin_restore_entity(TEXT, BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_admin_create_app_user(UUID, TEXT, TEXT, TEXT) TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
    ('inventory-assets', 'inventory-assets', TRUE, 5242880,
        ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
    ('inventory-documents', 'inventory-documents', FALSE, 10485760,
        ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY inventory_assets_linked_insert ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'inventory-assets' AND public.inventory_current_user_id() IS NOT NULL);
CREATE POLICY inventory_assets_linked_update ON storage.objects
    FOR UPDATE TO authenticated
    USING (bucket_id = 'inventory-assets' AND public.inventory_current_user_id() IS NOT NULL)
    WITH CHECK (bucket_id = 'inventory-assets' AND public.inventory_current_user_id() IS NOT NULL);
CREATE POLICY inventory_assets_admin_delete ON storage.objects
    FOR DELETE TO authenticated
    USING (bucket_id = 'inventory-assets' AND public.inventory_is_admin());
CREATE POLICY inventory_assets_owner_delete ON storage.objects
    FOR DELETE TO authenticated
    USING (bucket_id = 'inventory-assets' AND owner_id = (SELECT auth.uid()::TEXT));
CREATE POLICY inventory_assets_linked_insert_guard ON storage.objects
    AS RESTRICTIVE FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'inventory-assets' AND public.inventory_current_user_id() IS NOT NULL);
CREATE POLICY inventory_assets_linked_update_guard ON storage.objects
    AS RESTRICTIVE FOR UPDATE TO authenticated
    USING (bucket_id = 'inventory-assets' AND public.inventory_current_user_id() IS NOT NULL)
    WITH CHECK (bucket_id = 'inventory-assets' AND public.inventory_current_user_id() IS NOT NULL);
CREATE POLICY inventory_assets_delete_guard ON storage.objects
    AS RESTRICTIVE FOR DELETE TO authenticated
    USING (
        bucket_id = 'inventory-assets'
        AND (public.inventory_is_admin() OR owner_id = (SELECT auth.uid()::TEXT))
    );

CREATE POLICY inventory_documents_linked_insert ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'inventory-documents' AND public.inventory_current_user_id() IS NOT NULL);
CREATE POLICY inventory_documents_admin_update ON storage.objects
    FOR UPDATE TO authenticated
    USING (bucket_id = 'inventory-documents' AND public.inventory_is_admin())
    WITH CHECK (bucket_id = 'inventory-documents' AND public.inventory_is_admin());
CREATE POLICY inventory_documents_admin_delete ON storage.objects
    FOR DELETE TO authenticated
    USING (bucket_id = 'inventory-documents' AND public.inventory_is_admin());
CREATE POLICY inventory_documents_owner_delete ON storage.objects
    FOR DELETE TO authenticated
    USING (bucket_id = 'inventory-documents' AND owner_id = (SELECT auth.uid()::TEXT));
CREATE POLICY inventory_documents_linked_insert_guard ON storage.objects
    AS RESTRICTIVE FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'inventory-documents' AND public.inventory_current_user_id() IS NOT NULL);
CREATE POLICY inventory_documents_admin_update_guard ON storage.objects
    AS RESTRICTIVE FOR UPDATE TO authenticated
    USING (bucket_id = 'inventory-documents' AND public.inventory_is_admin())
    WITH CHECK (bucket_id = 'inventory-documents' AND public.inventory_is_admin());
CREATE POLICY inventory_documents_delete_guard ON storage.objects
    AS RESTRICTIVE FOR DELETE TO authenticated
    USING (
        bucket_id = 'inventory-documents'
        AND (public.inventory_is_admin() OR owner_id = (SELECT auth.uid()::TEXT))
    );

COMMIT;
