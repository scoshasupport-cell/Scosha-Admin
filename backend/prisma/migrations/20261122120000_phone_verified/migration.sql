-- Phone verification for COD fraud controls.
-- DO NOT apply to production without explicit approval and backup.
--
-- Rollback (manual, if needed before app code depends on the column):
--   ALTER TABLE `users` DROP COLUMN `isPhoneVerified`;

ALTER TABLE `users` ADD COLUMN `isPhoneVerified` BOOLEAN NOT NULL DEFAULT false;

-- Grandfather ALL existing accounts that already have a phone number.
-- Migration runs once: post-deploy registrations remain isPhoneVerified=false
-- until SMS OTP. This prevents locking out legacy customers from login.
-- COD still requires isPhoneVerified=true (enforced in order middleware after deploy).
UPDATE `users`
SET `isPhoneVerified` = true
WHERE `phone` IS NOT NULL
  AND TRIM(`phone`) <> '';
