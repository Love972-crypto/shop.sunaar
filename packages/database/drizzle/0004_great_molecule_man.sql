ALTER TABLE `return_items` ADD `accepted_quantity` int unsigned DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `returns` ADD `refund_id` varchar(36);--> statement-breakpoint
ALTER TABLE `returns` ADD `inspected_at` timestamp(3);--> statement-breakpoint
ALTER TABLE `returns` ADD `restocked_at` timestamp(3);--> statement-breakpoint
ALTER TABLE `returns` ADD CONSTRAINT `returns_refund_unique` UNIQUE(`refund_id`);--> statement-breakpoint
ALTER TABLE `return_items` ADD CONSTRAINT `return_items_accepted_quantity_check` CHECK (`return_items`.`accepted_quantity` <= `return_items`.`quantity`);--> statement-breakpoint
ALTER TABLE `returns` ADD CONSTRAINT `returns_refund_id_refunds_id_fk` FOREIGN KEY (`refund_id`) REFERENCES `refunds`(`id`) ON DELETE set null ON UPDATE cascade;