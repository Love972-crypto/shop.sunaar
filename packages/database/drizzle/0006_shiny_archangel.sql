ALTER TABLE `returns` ADD `manual_payout_reference` varchar(160);--> statement-breakpoint
ALTER TABLE `returns` ADD `manual_payout_idempotency_hash` varchar(64);--> statement-breakpoint
ALTER TABLE `returns` ADD `payout_confirmed_at` timestamp(3);--> statement-breakpoint
ALTER TABLE `returns` ADD CONSTRAINT `returns_manual_payout_reference_unique` UNIQUE(`manual_payout_reference`);--> statement-breakpoint
ALTER TABLE `returns` ADD CONSTRAINT `returns_manual_payout_idempotency_unique` UNIQUE(`manual_payout_idempotency_hash`);