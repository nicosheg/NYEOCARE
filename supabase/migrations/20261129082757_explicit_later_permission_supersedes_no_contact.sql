-- 20261129082757_explicit_later_permission_supersedes_no_contact.sql
-- A later explicit visitor permission may supersede an earlier opt-out.
-- The immutable communication-preference event remains the audit record;
-- this trigger ignores only context rows explicitly marked as superseded.

CREATE OR REPLACE FUNCTION private.block_outbound_when_do_not_contact()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  blocked boolean := false;
BEGIN
  IF NEW.direction IS DISTINCT FROM 'outbound' THEN
    RETURN NEW;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'nyeocare:do-not-contact:' || NEW.organization_id || ':' || NEW.person_id::text,
      0
    )
  );

  IF TG_OP = 'UPDATE' THEN
    -- Delivery/read callbacks for a message sent before the restriction are historical.
    IF OLD.status IN ('sent','delivered','read')
       AND NEW.status IN ('delivered','read','completed')
       AND NEW.content IS NOT DISTINCT FROM OLD.content
       AND NEW.direction = 'outbound'
       AND NEW.person_id IS NOT DISTINCT FROM OLD.person_id
       AND NEW.organization_id IS NOT DISTINCT FROM OLD.organization_id
    THEN
      RETURN NEW;
    END IF;

    -- Metadata-only updates to an already-recorded historical contact are safe.
    IF NEW.status IS NOT DISTINCT FROM OLD.status
       AND NEW.content IS NOT DISTINCT FROM OLD.content
       AND NEW.direction IS NOT DISTINCT FROM OLD.direction
       AND NEW.person_id IS NOT DISTINCT FROM OLD.person_id
       AND NEW.organization_id IS NOT DISTINCT FROM OLD.organization_id
    THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Cancelling an unsent draft is always allowed.
  IF NEW.status = 'cancelled' THEN
    RETURN NEW;
  END IF;

  IF NEW.status IN ('draft','sent','delivered','read','completed') THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.aria_care_contexts c
      WHERE c.organization_id = NEW.organization_id
        AND c.person_id = NEW.person_id
        AND c.kind = 'other'
        AND c.metadata->>'do_not_contact' = 'true'
         AND c.metadata->>'superseded_at' IS NULL
        AND (c.ends_on IS NULL OR c.ends_on >= CURRENT_DATE)
    ) INTO blocked;

    IF blocked THEN
      RAISE EXCEPTION 'Outbound communication blocked: this person has a do-not-contact restriction'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
