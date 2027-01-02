-- WhatsApp order-alert settings. Phone numbers live in this table, never in git.
ALTER TABLE `settings`
  ADD COLUMN `whatsappAlertsEnabled` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `whatsappSenderNumber` VARCHAR(191) NULL,
  ADD COLUMN `whatsappAlertNumbers` JSON NULL,
  ADD COLUMN `whatsappGroupName` VARCHAR(191) NOT NULL DEFAULT 'SCOSHA Orders';
