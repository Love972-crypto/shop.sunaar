ALTER TABLE `return_items` ADD `reason` varchar(80);--> statement-breakpoint
UPDATE `return_items` SET `reason` = 'legacy_unspecified' WHERE `reason` IS NULL;--> statement-breakpoint
ALTER TABLE `return_items` MODIFY COLUMN `reason` varchar(80) NOT NULL;--> statement-breakpoint
ALTER TABLE `return_items` ADD `customer_note` text;--> statement-breakpoint
ALTER TABLE `returns` ADD `request_fingerprint` varchar(64);--> statement-breakpoint
UPDATE `returns` SET `request_fingerprint` = SHA2(CONCAT('legacy-return:', `id`), 256) WHERE `request_fingerprint` IS NULL;--> statement-breakpoint
ALTER TABLE `returns` MODIFY COLUMN `request_fingerprint` varchar(64) NOT NULL;--> statement-breakpoint
ALTER TABLE `returns` ADD CONSTRAINT `returns_request_fingerprint_unique` UNIQUE(`request_fingerprint`);
