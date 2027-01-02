-- Admin order returns. Full returns set orders.status to returned; partial returns keep the current status.
CREATE TABLE `order_returns` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `orderId` INTEGER NOT NULL,
    `adminId` INTEGER NULL,
    `reason` VARCHAR(500) NULL,
    `refundAmount` DECIMAL(10, 2) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `order_returns_orderId_createdAt_idx`(`orderId`, `createdAt`),
    INDEX `order_returns_adminId_idx`(`adminId`),
    INDEX `order_returns_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `order_return_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `returnId` INTEGER NOT NULL,
    `orderItemId` INTEGER NOT NULL,
    `quantity` INTEGER NOT NULL,
    `unitPrice` DECIMAL(10, 2) NOT NULL,

    INDEX `order_return_items_returnId_idx`(`returnId`),
    INDEX `order_return_items_orderItemId_idx`(`orderItemId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `order_returns`
  ADD CONSTRAINT `order_returns_orderId_fkey`
  FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `order_returns`
  ADD CONSTRAINT `order_returns_adminId_fkey`
  FOREIGN KEY (`adminId`) REFERENCES `admins`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `order_return_items`
  ADD CONSTRAINT `order_return_items_returnId_fkey`
  FOREIGN KEY (`returnId`) REFERENCES `order_returns`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `order_return_items`
  ADD CONSTRAINT `order_return_items_orderItemId_fkey`
  FOREIGN KEY (`orderItemId`) REFERENCES `order_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
