-- Run only when the item has already been checked in by staff. This helper
-- must never publish an unverified guest report.
UPDATE reports
   SET moderation_status = 'approved'
 WHERE moderation_status = 'pending'
   AND submitter_type = 'guest'
   AND kind = 'found'
   AND office_received_at IS NOT NULL;
