ALTER TABLE `payments` ADD CONSTRAINT `payments_order_unique` UNIQUE(`order_id`);--> statement-breakpoint
DROP INDEX `payments_order_status_idx` ON `payments`;--> statement-breakpoint
ALTER TABLE `order_status_history` MODIFY COLUMN `from_status` enum('draft','payment_pending','confirmed','processing','completed','cancelled');--> statement-breakpoint
ALTER TABLE `order_status_history` MODIFY COLUMN `to_status` enum('draft','payment_pending','confirmed','processing','completed','cancelled') NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` MODIFY COLUMN `status` enum('draft','payment_pending','confirmed','processing','completed','cancelled') NOT NULL DEFAULT 'draft';--> statement-breakpoint
ALTER TABLE `orders` MODIFY COLUMN `payment_status` enum('not_required','pending','authorized','captured','failed','partially_refunded','refunded') NOT NULL DEFAULT 'pending';--> statement-breakpoint
ALTER TABLE `orders` MODIFY COLUMN `fulfillment_status` enum('unfulfilled','reserved','picking','packed','shipped','delivered','cancelled','return_requested','return_in_transit','returned','rto') NOT NULL DEFAULT 'unfulfilled';--> statement-breakpoint
ALTER TABLE `payments` MODIFY COLUMN `status` enum('not_required','pending','authorized','captured','failed','partially_refunded','refunded') NOT NULL DEFAULT 'pending';--> statement-breakpoint
ALTER TABLE `inventory_reservations` ADD `restocked_at` timestamp(3);--> statement-breakpoint
ALTER TABLE `shipments` ADD `direction` enum('outbound','reverse') DEFAULT 'outbound' NOT NULL;--> statement-breakpoint
ALTER TABLE `wishlists` ADD `version` int unsigned DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `shipments` ADD CONSTRAINT `shipments_order_direction_unique` UNIQUE(`order_id`,`direction`);
