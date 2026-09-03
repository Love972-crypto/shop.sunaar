ALTER TABLE `refunds` ADD `provider_idempotency_key` varchar(80);--> statement-breakpoint
ALTER TABLE `refunds` ADD `supersedes_refund_id` varchar(36);--> statement-breakpoint
ALTER TABLE `refunds` ADD CONSTRAINT `refunds_provider_idempotency_unique` UNIQUE(`provider_idempotency_key`);--> statement-breakpoint
ALTER TABLE `refunds` ADD CONSTRAINT `refunds_supersedes_unique` UNIQUE(`supersedes_refund_id`);--> statement-breakpoint
ALTER TABLE `refunds` ADD CONSTRAINT `refunds_supersedes_refund_id_refunds_id_fk` FOREIGN KEY (`supersedes_refund_id`) REFERENCES `refunds`(`id`) ON DELETE restrict ON UPDATE cascade;