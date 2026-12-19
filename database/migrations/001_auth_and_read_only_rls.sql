-- Initial security migration for the new static GitHub Pages frontend.
-- Adds a private Auth-to-legacy-user mapping and read-only row-level security.
-- It does not update, delete, or migrate inventory rows.
-- Review against the target schema before running in Supabase SQL Editor.

BEGIN;

CREATE TABLE IF NOT EXISTS public.inventory_auth_links (
    auth_user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    app_user_id BIGINT NOT NULL UNIQUE REFERENCES public.users(user_id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE public.inventory_auth_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.inventory_auth_links FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.inventory_current_profile()
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
    SELECT jsonb_build_object(
        'user_id', app_user.user_id,
        'username', app_user.username,
        'full_name', app_user.full_name,
        'role', lower(trim(app_user.role))
    )
    FROM public.inventory_auth_links AS auth_link
    JOIN public.users AS app_user
      ON app_user.user_id = auth_link.app_user_id
    WHERE auth_link.auth_user_id = (SELECT auth.uid())
      AND app_user.deleted_at IS NULL
    LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public.inventory_is_admin()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
    SELECT COALESCE(
        (public.inventory_current_profile() ->> 'role') = 'admin',
        FALSE
    )
$function$;

CREATE OR REPLACE FUNCTION public.inventory_current_user_id()
RETURNS BIGINT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = 'off'
AS $function$
    SELECT NULLIF(public.inventory_current_profile() ->> 'user_id', '')::BIGINT
$function$;

REVOKE ALL ON FUNCTION public.inventory_current_profile() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_is_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_current_user_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.inventory_current_profile() TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_current_user_id() TO authenticated;

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restock_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_notification_reads ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.categories FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.users FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.products FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.stock_documents FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.stock_movements FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.restock_requests FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.user_notification_reads FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.categories TO authenticated;
GRANT SELECT (user_id, username, full_name, role, created_at, deleted_at) ON TABLE public.users TO authenticated;
GRANT SELECT ON TABLE public.products TO authenticated;
GRANT SELECT ON TABLE public.stock_documents TO authenticated;
GRANT SELECT ON TABLE public.stock_movements TO authenticated;
GRANT SELECT ON TABLE public.restock_requests TO authenticated;
GRANT SELECT ON TABLE public.user_notification_reads TO authenticated;

DROP POLICY IF EXISTS inventory_categories_linked_read ON public.categories;
DROP POLICY IF EXISTS inventory_categories_linked_guard ON public.categories;
CREATE POLICY inventory_categories_linked_read ON public.categories
    FOR SELECT TO authenticated
    USING (public.inventory_current_user_id() IS NOT NULL);
CREATE POLICY inventory_categories_linked_guard ON public.categories
    AS RESTRICTIVE FOR SELECT TO authenticated
    USING (public.inventory_current_user_id() IS NOT NULL);

DROP POLICY IF EXISTS inventory_users_admin_read ON public.users;
DROP POLICY IF EXISTS inventory_users_admin_guard ON public.users;
CREATE POLICY inventory_users_admin_read ON public.users
    FOR SELECT TO authenticated USING (public.inventory_is_admin());
CREATE POLICY inventory_users_admin_guard ON public.users
    AS RESTRICTIVE FOR SELECT TO authenticated USING (public.inventory_is_admin());

DROP POLICY IF EXISTS inventory_products_linked_read ON public.products;
DROP POLICY IF EXISTS inventory_products_linked_guard ON public.products;
CREATE POLICY inventory_products_linked_read ON public.products
    FOR SELECT TO authenticated
    USING (public.inventory_current_user_id() IS NOT NULL);
CREATE POLICY inventory_products_linked_guard ON public.products
    AS RESTRICTIVE FOR SELECT TO authenticated
    USING (public.inventory_current_user_id() IS NOT NULL);

DROP POLICY IF EXISTS inventory_documents_linked_read ON public.stock_documents;
DROP POLICY IF EXISTS inventory_documents_linked_guard ON public.stock_documents;
CREATE POLICY inventory_documents_linked_read ON public.stock_documents
    FOR SELECT TO authenticated
    USING (public.inventory_current_user_id() IS NOT NULL);
CREATE POLICY inventory_documents_linked_guard ON public.stock_documents
    AS RESTRICTIVE FOR SELECT TO authenticated
    USING (public.inventory_current_user_id() IS NOT NULL);

DROP POLICY IF EXISTS inventory_movements_linked_read ON public.stock_movements;
DROP POLICY IF EXISTS inventory_movements_linked_guard ON public.stock_movements;
CREATE POLICY inventory_movements_linked_read ON public.stock_movements
    FOR SELECT TO authenticated
    USING (public.inventory_current_user_id() IS NOT NULL);
CREATE POLICY inventory_movements_linked_guard ON public.stock_movements
    AS RESTRICTIVE FOR SELECT TO authenticated
    USING (public.inventory_current_user_id() IS NOT NULL);

DROP POLICY IF EXISTS inventory_restock_linked_read ON public.restock_requests;
DROP POLICY IF EXISTS inventory_restock_linked_guard ON public.restock_requests;
CREATE POLICY inventory_restock_linked_read ON public.restock_requests
    FOR SELECT TO authenticated
    USING (public.inventory_current_user_id() IS NOT NULL);
CREATE POLICY inventory_restock_linked_guard ON public.restock_requests
    AS RESTRICTIVE FOR SELECT TO authenticated
    USING (public.inventory_current_user_id() IS NOT NULL);

DROP POLICY IF EXISTS inventory_notification_reads_owner_read
    ON public.user_notification_reads;
DROP POLICY IF EXISTS inventory_notification_reads_owner_guard
    ON public.user_notification_reads;
CREATE POLICY inventory_notification_reads_owner_read
    ON public.user_notification_reads FOR SELECT TO authenticated
    USING (user_id = public.inventory_current_user_id());
CREATE POLICY inventory_notification_reads_owner_guard
    ON public.user_notification_reads AS RESTRICTIVE
    FOR SELECT TO authenticated
    USING (user_id = public.inventory_current_user_id());

DROP POLICY IF EXISTS inventory_documents_linked_read ON storage.objects;
DROP POLICY IF EXISTS inventory_documents_linked_guard ON storage.objects;
CREATE POLICY inventory_documents_linked_read ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id = 'inventory-documents'
        AND public.inventory_current_user_id() IS NOT NULL
    );
CREATE POLICY inventory_documents_linked_guard ON storage.objects
    AS RESTRICTIVE FOR SELECT TO authenticated
    USING (
        bucket_id <> 'inventory-documents'
        OR public.inventory_current_user_id() IS NOT NULL
    );

COMMIT;
