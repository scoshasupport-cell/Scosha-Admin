-- Cloudinary secure_url + folder/public_id often exceed VARCHAR(191).
-- Product image uploads were failing with Prisma P2000 → 500 Internal server error.
ALTER TABLE `media` MODIFY `url` TEXT NOT NULL;
ALTER TABLE `media` MODIFY `publicId` VARCHAR(512) NULL;
ALTER TABLE `media` MODIFY `folder` VARCHAR(255) NULL;
