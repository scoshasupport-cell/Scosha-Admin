-- Meta Catalog integration (additive only).
-- - products.meta: optional JSON sync metadata (no backfill required)
-- - meta_feed_state: singleton feed generation status
-- - meta_sync_logs: sync/feed audit trail (no FK to products/variants by design)

-- AlterTable
ALTER TABLE `products` ADD COLUMN `meta` JSON NULL;

-- CreateTable
CREATE TABLE `meta_feed_state` (
    `id` INTEGER NOT NULL DEFAULT 1,
    `lastGeneratedAt` DATETIME(3) NULL,
    `lastItemCount` INTEGER NOT NULL DEFAULT 0,
    `lastEligibleProducts` INTEGER NOT NULL DEFAULT 0,
    `lastError` TEXT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `meta_sync_logs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `productId` INTEGER NULL,
    `variantId` INTEGER NULL,
    `retailerId` VARCHAR(255) NULL,
    `action` VARCHAR(64) NOT NULL,
    `status` VARCHAR(32) NOT NULL,
    `message` TEXT NULL,
    `details` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `meta_sync_logs_createdAt_idx`(`createdAt`),
    INDEX `meta_sync_logs_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `meta_sync_logs_productId_idx`(`productId`),
    INDEX `meta_sync_logs_action_createdAt_idx`(`action`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
