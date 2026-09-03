CREATE TABLE `admin_sessions` (
	`id` varchar(36) NOT NULL,
	`admin_user_id` varchar(36) NOT NULL,
	`token_hash` varchar(128) NOT NULL,
	`csrf_token_hash` varchar(128) NOT NULL,
	`ip_hash` varchar(128),
	`user_agent` varchar(500),
	`expires_at` timestamp(3) NOT NULL,
	`last_seen_at` timestamp(3) NOT NULL DEFAULT (now()),
	`revoked_at` timestamp(3),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `admin_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `admin_sessions_token_hash_unique` UNIQUE(`token_hash`)
);
--> statement-breakpoint
CREATE TABLE `admin_user_roles` (
	`admin_user_id` varchar(36) NOT NULL,
	`role_id` varchar(36) NOT NULL,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `admin_user_roles_pk` PRIMARY KEY(`admin_user_id`,`role_id`)
);
--> statement-breakpoint
CREATE TABLE `admin_users` (
	`id` varchar(36) NOT NULL,
	`email` varchar(320) NOT NULL,
	`display_name` varchar(180) NOT NULL,
	`password_hash` varchar(255) NOT NULL,
	`status` enum('invited','active','locked','disabled') NOT NULL DEFAULT 'invited',
	`totp_secret_encrypted` text,
	`totp_enabled_at` timestamp(3),
	`failed_login_count` int unsigned NOT NULL DEFAULT 0,
	`locked_until` timestamp(3),
	`last_login_at` timestamp(3),
	`password_changed_at` timestamp(3),
	`invited_at` timestamp(3),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	`deleted_at` timestamp(3),
	CONSTRAINT `admin_users_id` PRIMARY KEY(`id`),
	CONSTRAINT `admin_users_email_unique` UNIQUE(`email`)
);
--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` varchar(36) NOT NULL,
	`admin_user_id` varchar(36),
	`action` varchar(160) NOT NULL,
	`entity_type` varchar(100) NOT NULL,
	`entity_id` varchar(160),
	`request_id` varchar(80),
	`ip_hash` varchar(128),
	`before` json,
	`after` json,
	`metadata` json,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `audit_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `cart_items` (
	`id` varchar(36) NOT NULL,
	`cart_id` varchar(36) NOT NULL,
	`variant_id` varchar(36) NOT NULL,
	`quantity` int unsigned NOT NULL,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `cart_items_id` PRIMARY KEY(`id`),
	CONSTRAINT `cart_items_cart_variant_unique` UNIQUE(`cart_id`,`variant_id`),
	CONSTRAINT `cart_items_quantity_check` CHECK(`cart_items`.`quantity` > 0 and `cart_items`.`quantity` <= 20)
);
--> statement-breakpoint
CREATE TABLE `carts` (
	`id` varchar(36) NOT NULL,
	`owner_key` varchar(96) NOT NULL,
	`customer_id` varchar(36),
	`guest_session_id` varchar(36),
	`status` enum('active','converted','abandoned','expired') NOT NULL DEFAULT 'active',
	`currency` varchar(3) NOT NULL DEFAULT 'INR',
	`expires_at` timestamp(3),
	`converted_order_id` varchar(36),
	`version` int unsigned NOT NULL DEFAULT 1,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `carts_id` PRIMARY KEY(`id`),
	CONSTRAINT `carts_owner_key_unique` UNIQUE(`owner_key`)
);
--> statement-breakpoint
CREATE TABLE `categories` (
	`id` varchar(36) NOT NULL,
	`slug` varchar(120) NOT NULL,
	`name` varchar(160) NOT NULL,
	`description` text,
	`parent_id` varchar(36),
	`sort_order` int unsigned NOT NULL DEFAULT 0,
	`status` enum('draft','active','archived') NOT NULL DEFAULT 'active',
	`seo_title` varchar(180),
	`seo_description` varchar(320),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	`deleted_at` timestamp(3),
	CONSTRAINT `categories_id` PRIMARY KEY(`id`),
	CONSTRAINT `categories_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
CREATE TABLE `checkout_quotes` (
	`id` varchar(36) NOT NULL,
	`cart_id` varchar(36) NOT NULL,
	`fingerprint` varchar(128) NOT NULL,
	`currency` varchar(3) NOT NULL DEFAULT 'INR',
	`subtotal_paise` int unsigned NOT NULL,
	`discount_paise` int unsigned NOT NULL DEFAULT 0,
	`shipping_paise` int unsigned NOT NULL DEFAULT 0,
	`tax_paise` int unsigned NOT NULL DEFAULT 0,
	`total_paise` int unsigned NOT NULL,
	`line_snapshot` json NOT NULL,
	`shipping_address` json,
	`expires_at` timestamp(3) NOT NULL,
	`consumed_at` timestamp(3),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `checkout_quotes_id` PRIMARY KEY(`id`),
	CONSTRAINT `checkout_quotes_fingerprint_unique` UNIQUE(`fingerprint`),
	CONSTRAINT `checkout_quotes_total_check` CHECK(`checkout_quotes`.`total_paise` = `checkout_quotes`.`subtotal_paise` - `checkout_quotes`.`discount_paise` + `checkout_quotes`.`shipping_paise` + `checkout_quotes`.`tax_paise`)
);
--> statement-breakpoint
CREATE TABLE `collection_products` (
	`collection_id` varchar(36) NOT NULL,
	`product_id` varchar(36) NOT NULL,
	`sort_order` int unsigned NOT NULL DEFAULT 0,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `collection_products_pk` PRIMARY KEY(`collection_id`,`product_id`)
);
--> statement-breakpoint
CREATE TABLE `collections` (
	`id` varchar(36) NOT NULL,
	`slug` varchar(160) NOT NULL,
	`name` varchar(200) NOT NULL,
	`eyebrow` varchar(160),
	`description` text,
	`hero_media_url` varchar(1024),
	`status` enum('draft','active','archived') NOT NULL DEFAULT 'draft',
	`sort_order` int unsigned NOT NULL DEFAULT 0,
	`published_at` timestamp(3),
	`seo_title` varchar(180),
	`seo_description` varchar(320),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	`deleted_at` timestamp(3),
	CONSTRAINT `collections_id` PRIMARY KEY(`id`),
	CONSTRAINT `collections_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
CREATE TABLE `customer_addresses` (
	`id` varchar(36) NOT NULL,
	`customer_id` varchar(36) NOT NULL,
	`label` varchar(80),
	`recipient_name` varchar(180) NOT NULL,
	`phone` varchar(32) NOT NULL,
	`line1` varchar(240) NOT NULL,
	`line2` varchar(240),
	`landmark` varchar(200),
	`city` varchar(120) NOT NULL,
	`state` varchar(120) NOT NULL,
	`postal_code` varchar(16) NOT NULL,
	`country_code` varchar(2) NOT NULL DEFAULT 'IN',
	`is_default` boolean NOT NULL DEFAULT false,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	`deleted_at` timestamp(3),
	CONSTRAINT `customer_addresses_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `customers` (
	`id` varchar(36) NOT NULL,
	`email` varchar(320),
	`phone` varchar(32),
	`first_name` varchar(120),
	`last_name` varchar(120),
	`status` enum('active','disabled','erasure_requested') NOT NULL DEFAULT 'active',
	`email_verified_at` timestamp(3),
	`phone_verified_at` timestamp(3),
	`marketing_consent_at` timestamp(3),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	`deleted_at` timestamp(3),
	CONSTRAINT `customers_id` PRIMARY KEY(`id`),
	CONSTRAINT `customers_email_unique` UNIQUE(`email`),
	CONSTRAINT `customers_phone_unique` UNIQUE(`phone`)
);
--> statement-breakpoint
CREATE TABLE `guest_sessions` (
	`id` varchar(36) NOT NULL,
	`token_hash` varchar(128) NOT NULL,
	`customer_id` varchar(36),
	`expires_at` timestamp(3) NOT NULL,
	`last_seen_at` timestamp(3) NOT NULL DEFAULT (now()),
	`metadata` json,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `guest_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `guest_sessions_token_hash_unique` UNIQUE(`token_hash`)
);
--> statement-breakpoint
CREATE TABLE `idempotency_keys` (
	`id` varchar(36) NOT NULL,
	`scope` varchar(100) NOT NULL,
	`key` varchar(180) NOT NULL,
	`request_hash` varchar(128) NOT NULL,
	`status` enum('processing','completed','failed') NOT NULL DEFAULT 'processing',
	`response_status` int unsigned,
	`response_body` json,
	`resource_type` varchar(100),
	`resource_id` varchar(160),
	`expires_at` timestamp(3) NOT NULL,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `idempotency_keys_id` PRIMARY KEY(`id`),
	CONSTRAINT `idempotency_keys_scope_key_unique` UNIQUE(`scope`,`key`)
);
--> statement-breakpoint
CREATE TABLE `inventory` (
	`id` varchar(36) NOT NULL,
	`variant_id` varchar(36) NOT NULL,
	`on_hand` int unsigned NOT NULL DEFAULT 0,
	`reserved` int unsigned NOT NULL DEFAULT 0,
	`safety_stock` int unsigned NOT NULL DEFAULT 0,
	`low_stock_threshold` int unsigned NOT NULL DEFAULT 3,
	`version` int unsigned NOT NULL DEFAULT 1,
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `inventory_id` PRIMARY KEY(`id`),
	CONSTRAINT `inventory_variant_unique` UNIQUE(`variant_id`),
	CONSTRAINT `inventory_reserved_check` CHECK(`inventory`.`reserved` <= `inventory`.`on_hand`)
);
--> statement-breakpoint
CREATE TABLE `inventory_movements` (
	`id` varchar(36) NOT NULL,
	`variant_id` varchar(36) NOT NULL,
	`type` enum('initial','purchase','adjustment','reservation','reservation_release','sale','cancellation','return','damage','rto') NOT NULL,
	`quantity_delta` int NOT NULL,
	`quantity_before` int unsigned NOT NULL,
	`quantity_after` int unsigned NOT NULL,
	`reference_type` varchar(60),
	`reference_id` varchar(36),
	`reason` varchar(500),
	`actor_admin_user_id` varchar(36),
	`metadata` json,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `inventory_movements_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `inventory_reservations` (
	`id` varchar(36) NOT NULL,
	`variant_id` varchar(36) NOT NULL,
	`cart_id` varchar(36),
	`order_id` varchar(36),
	`quantity` int unsigned NOT NULL,
	`status` enum('active','committed','released','expired') NOT NULL DEFAULT 'active',
	`expires_at` timestamp(3) NOT NULL,
	`committed_at` timestamp(3),
	`released_at` timestamp(3),
	`release_reason` varchar(500),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `inventory_reservations_id` PRIMARY KEY(`id`),
	CONSTRAINT `inventory_reservations_quantity_check` CHECK(`inventory_reservations`.`quantity` > 0)
);
--> statement-breakpoint
CREATE TABLE `order_items` (
	`id` varchar(36) NOT NULL,
	`order_id` varchar(36) NOT NULL,
	`product_id` varchar(36),
	`variant_id` varchar(36),
	`product_name` varchar(220) NOT NULL,
	`product_slug` varchar(180) NOT NULL,
	`sku` varchar(80) NOT NULL,
	`variant_title` varchar(180) NOT NULL,
	`size` varchar(32) NOT NULL,
	`color_name` varchar(100) NOT NULL,
	`image_url` varchar(1024),
	`quantity` int unsigned NOT NULL,
	`unit_price_paise` int unsigned NOT NULL,
	`discount_paise` int unsigned NOT NULL DEFAULT 0,
	`tax_paise` int unsigned NOT NULL DEFAULT 0,
	`line_total_paise` int unsigned NOT NULL,
	`refunded_quantity` int unsigned NOT NULL DEFAULT 0,
	`snapshot` json,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `order_items_id` PRIMARY KEY(`id`),
	CONSTRAINT `order_items_quantity_check` CHECK(`order_items`.`quantity` > 0),
	CONSTRAINT `order_items_refunded_quantity_check` CHECK(`order_items`.`refunded_quantity` <= `order_items`.`quantity`),
	CONSTRAINT `order_items_total_check` CHECK(`order_items`.`line_total_paise` = (`order_items`.`unit_price_paise` * `order_items`.`quantity`) - `order_items`.`discount_paise` + `order_items`.`tax_paise`)
);
--> statement-breakpoint
CREATE TABLE `order_status_history` (
	`id` varchar(36) NOT NULL,
	`order_id` varchar(36) NOT NULL,
	`from_status` enum('draft','payment_pending','paid','cod_confirmed','processing','packed','shipped','delivered','payment_failed','cancelled','return_requested','returned','refunded','rto'),
	`to_status` enum('draft','payment_pending','paid','cod_confirmed','processing','packed','shipped','delivered','payment_failed','cancelled','return_requested','returned','refunded','rto') NOT NULL,
	`reason` varchar(500),
	`actor_type` enum('system','customer','admin','provider') NOT NULL DEFAULT 'system',
	`actor_id` varchar(36),
	`metadata` json,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `order_status_history_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `orders` (
	`id` varchar(36) NOT NULL,
	`order_number` varchar(32) NOT NULL,
	`customer_id` varchar(36),
	`guest_session_id` varchar(36),
	`cart_id` varchar(36),
	`checkout_quote_id` varchar(36),
	`status` enum('draft','payment_pending','paid','cod_confirmed','processing','packed','shipped','delivered','payment_failed','cancelled','return_requested','returned','refunded','rto') NOT NULL DEFAULT 'draft',
	`payment_status` enum('created','pending','authorized','captured','failed','cancelled','partially_refunded','refunded') NOT NULL DEFAULT 'created',
	`fulfillment_status` enum('unfulfilled','processing','packed','partially_shipped','shipped','delivered','cancelled','returned','rto') NOT NULL DEFAULT 'unfulfilled',
	`payment_method` enum('prepaid','cod'),
	`currency` varchar(3) NOT NULL DEFAULT 'INR',
	`subtotal_paise` int unsigned NOT NULL,
	`discount_paise` int unsigned NOT NULL DEFAULT 0,
	`shipping_paise` int unsigned NOT NULL DEFAULT 0,
	`tax_paise` int unsigned NOT NULL DEFAULT 0,
	`total_paise` int unsigned NOT NULL,
	`customer_email` varchar(320) NOT NULL,
	`customer_phone` varchar(32) NOT NULL,
	`shipping_address` json NOT NULL,
	`billing_address` json NOT NULL,
	`customer_note` text,
	`internal_note` text,
	`placed_at` timestamp(3),
	`cancelled_at` timestamp(3),
	`cancellation_reason` varchar(500),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `orders_id` PRIMARY KEY(`id`),
	CONSTRAINT `orders_order_number_unique` UNIQUE(`order_number`),
	CONSTRAINT `orders_checkout_quote_unique` UNIQUE(`checkout_quote_id`),
	CONSTRAINT `orders_total_check` CHECK(`orders`.`total_paise` = `orders`.`subtotal_paise` - `orders`.`discount_paise` + `orders`.`shipping_paise` + `orders`.`tax_paise`)
);
--> statement-breakpoint
CREATE TABLE `outbox_messages` (
	`id` varchar(36) NOT NULL,
	`topic` varchar(160) NOT NULL,
	`aggregate_type` varchar(100) NOT NULL,
	`aggregate_id` varchar(160) NOT NULL,
	`payload` json NOT NULL,
	`status` enum('pending','processing','sent','failed','dead') NOT NULL DEFAULT 'pending',
	`attempts` int unsigned NOT NULL DEFAULT 0,
	`available_at` timestamp(3) NOT NULL DEFAULT (now()),
	`locked_at` timestamp(3),
	`locked_by` varchar(120),
	`processed_at` timestamp(3),
	`last_error` text,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `outbox_messages_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `payments` (
	`id` varchar(36) NOT NULL,
	`order_id` varchar(36) NOT NULL,
	`provider` enum('mock','razorpay','cod') NOT NULL,
	`provider_order_id` varchar(160),
	`provider_payment_id` varchar(160),
	`provider_signature` varchar(256),
	`status` enum('created','pending','authorized','captured','failed','cancelled','partially_refunded','refunded') NOT NULL DEFAULT 'created',
	`method` varchar(80),
	`currency` varchar(3) NOT NULL DEFAULT 'INR',
	`amount_paise` int unsigned NOT NULL,
	`amount_refunded_paise` int unsigned NOT NULL DEFAULT 0,
	`failure_code` varchar(120),
	`failure_description` varchar(500),
	`authorized_at` timestamp(3),
	`captured_at` timestamp(3),
	`failed_at` timestamp(3),
	`provider_payload` json,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `payments_id` PRIMARY KEY(`id`),
	CONSTRAINT `payments_provider_order_unique` UNIQUE(`provider`,`provider_order_id`),
	CONSTRAINT `payments_provider_payment_unique` UNIQUE(`provider`,`provider_payment_id`),
	CONSTRAINT `payments_refund_amount_check` CHECK(`payments`.`amount_refunded_paise` <= `payments`.`amount_paise`)
);
--> statement-breakpoint
CREATE TABLE `permissions` (
	`id` varchar(36) NOT NULL,
	`key` varchar(120) NOT NULL,
	`description` varchar(500),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `permissions_id` PRIMARY KEY(`id`),
	CONSTRAINT `permissions_key_unique` UNIQUE(`key`)
);
--> statement-breakpoint
CREATE TABLE `product_media` (
	`id` varchar(36) NOT NULL,
	`product_id` varchar(36) NOT NULL,
	`variant_id` varchar(36),
	`kind` enum('image','video') NOT NULL DEFAULT 'image',
	`role` enum('primary','alternate','detail','campaign','swatch') NOT NULL DEFAULT 'detail',
	`url` varchar(1024) NOT NULL,
	`storage_key` varchar(512),
	`alt_text` varchar(320) NOT NULL,
	`mime_type` varchar(100),
	`width` int unsigned,
	`height` int unsigned,
	`bytes` bigint unsigned,
	`sort_order` int unsigned NOT NULL DEFAULT 0,
	`status` enum('pending','ready','failed','archived') NOT NULL DEFAULT 'ready',
	`metadata` json,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	`deleted_at` timestamp(3),
	CONSTRAINT `product_media_id` PRIMARY KEY(`id`),
	CONSTRAINT `product_media_storage_key_unique` UNIQUE(`storage_key`)
);
--> statement-breakpoint
CREATE TABLE `product_tags` (
	`product_id` varchar(36) NOT NULL,
	`tag` varchar(100) NOT NULL,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `product_tags_pk` PRIMARY KEY(`product_id`,`tag`)
);
--> statement-breakpoint
CREATE TABLE `product_variants` (
	`id` varchar(36) NOT NULL,
	`product_id` varchar(36) NOT NULL,
	`sku` varchar(80) NOT NULL,
	`title` varchar(180) NOT NULL,
	`size` varchar(32) NOT NULL,
	`color_code` varchar(64) NOT NULL,
	`color_name` varchar(100) NOT NULL,
	`color_hex` varchar(16),
	`price_paise` int unsigned NOT NULL,
	`compare_at_price_paise` int unsigned,
	`cost_price_paise` int unsigned,
	`weight_grams` int unsigned NOT NULL DEFAULT 500,
	`status` enum('draft','active','archived') NOT NULL DEFAULT 'active',
	`sort_order` int unsigned NOT NULL DEFAULT 0,
	`metadata` json,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	`deleted_at` timestamp(3),
	CONSTRAINT `product_variants_id` PRIMARY KEY(`id`),
	CONSTRAINT `product_variants_sku_unique` UNIQUE(`sku`),
	CONSTRAINT `product_variants_option_unique` UNIQUE(`product_id`,`size`,`color_code`),
	CONSTRAINT `product_variants_compare_price_check` CHECK(`product_variants`.`compare_at_price_paise` is null or `product_variants`.`compare_at_price_paise` >= `product_variants`.`price_paise`)
);
--> statement-breakpoint
CREATE TABLE `products` (
	`id` varchar(36) NOT NULL,
	`external_reference` varchar(64),
	`category_id` varchar(36) NOT NULL,
	`slug` varchar(180) NOT NULL,
	`name` varchar(220) NOT NULL,
	`short_description` varchar(500),
	`description` text NOT NULL,
	`fabric` text,
	`fit` text,
	`care` text,
	`badge` enum('new','bestseller','limited'),
	`status` enum('draft','active','archived') NOT NULL DEFAULT 'draft',
	`seo_title` varchar(180),
	`seo_description` varchar(320),
	`published_at` timestamp(3),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	`deleted_at` timestamp(3),
	CONSTRAINT `products_id` PRIMARY KEY(`id`),
	CONSTRAINT `products_slug_unique` UNIQUE(`slug`),
	CONSTRAINT `products_external_reference_unique` UNIQUE(`external_reference`)
);
--> statement-breakpoint
CREATE TABLE `refunds` (
	`id` varchar(36) NOT NULL,
	`order_id` varchar(36) NOT NULL,
	`payment_id` varchar(36) NOT NULL,
	`provider_refund_id` varchar(160),
	`status` enum('created','pending','processed','failed','cancelled') NOT NULL DEFAULT 'created',
	`amount_paise` int unsigned NOT NULL,
	`reason` varchar(500) NOT NULL,
	`requested_by_admin_user_id` varchar(36),
	`provider_payload` json,
	`processed_at` timestamp(3),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `refunds_id` PRIMARY KEY(`id`),
	CONSTRAINT `refunds_provider_refund_unique` UNIQUE(`provider_refund_id`),
	CONSTRAINT `refunds_amount_check` CHECK(`refunds`.`amount_paise` > 0)
);
--> statement-breakpoint
CREATE TABLE `return_items` (
	`id` varchar(36) NOT NULL,
	`return_id` varchar(36) NOT NULL,
	`order_item_id` varchar(36) NOT NULL,
	`quantity` int unsigned NOT NULL,
	`condition` enum('pending','resellable','damaged','missing') NOT NULL DEFAULT 'pending',
	`resolution` enum('refund','replacement','store_credit','reject'),
	`refund_amount_paise` int unsigned NOT NULL DEFAULT 0,
	`inspection_note` text,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `return_items_id` PRIMARY KEY(`id`),
	CONSTRAINT `return_items_return_order_item_unique` UNIQUE(`return_id`,`order_item_id`),
	CONSTRAINT `return_items_quantity_check` CHECK(`return_items`.`quantity` > 0)
);
--> statement-breakpoint
CREATE TABLE `returns` (
	`id` varchar(36) NOT NULL,
	`return_number` varchar(32) NOT NULL,
	`order_id` varchar(36) NOT NULL,
	`shipment_id` varchar(36),
	`status` enum('requested','approved','rejected','pickup_scheduled','in_transit','received','inspected','refund_pending','refunded','closed','cancelled') NOT NULL DEFAULT 'requested',
	`reason` varchar(500) NOT NULL,
	`customer_note` text,
	`admin_note` text,
	`requested_at` timestamp(3) NOT NULL DEFAULT (now()),
	`approved_at` timestamp(3),
	`received_at` timestamp(3),
	`closed_at` timestamp(3),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `returns_id` PRIMARY KEY(`id`),
	CONSTRAINT `returns_return_number_unique` UNIQUE(`return_number`)
);
--> statement-breakpoint
CREATE TABLE `role_permissions` (
	`role_id` varchar(36) NOT NULL,
	`permission_id` varchar(36) NOT NULL,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `role_permissions_pk` PRIMARY KEY(`role_id`,`permission_id`)
);
--> statement-breakpoint
CREATE TABLE `roles` (
	`id` varchar(36) NOT NULL,
	`key` varchar(80) NOT NULL,
	`name` varchar(120) NOT NULL,
	`description` varchar(500),
	`system` boolean NOT NULL DEFAULT false,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `roles_id` PRIMARY KEY(`id`),
	CONSTRAINT `roles_key_unique` UNIQUE(`key`)
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` varchar(160) NOT NULL,
	`value` json NOT NULL,
	`description` varchar(500),
	`public` boolean NOT NULL DEFAULT false,
	`updated_by_admin_user_id` varchar(36),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `settings_key` PRIMARY KEY(`key`)
);
--> statement-breakpoint
CREATE TABLE `shipment_events` (
	`id` varchar(36) NOT NULL,
	`shipment_id` varchar(36) NOT NULL,
	`provider_event_id` varchar(180),
	`status_code` varchar(80) NOT NULL,
	`description` varchar(500) NOT NULL,
	`location` varchar(240),
	`occurred_at` timestamp(3) NOT NULL,
	`payload` json,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `shipment_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `shipment_events_provider_event_unique` UNIQUE(`shipment_id`,`provider_event_id`)
);
--> statement-breakpoint
CREATE TABLE `shipments` (
	`id` varchar(36) NOT NULL,
	`order_id` varchar(36) NOT NULL,
	`provider` enum('mock','shiprocket','manual') NOT NULL,
	`provider_shipment_id` varchar(160),
	`provider_order_id` varchar(160),
	`awb` varchar(120),
	`carrier` varchar(160),
	`service` varchar(160),
	`status` enum('draft','created','pickup_scheduled','picked_up','in_transit','out_for_delivery','delivered','delivery_failed','cancelled','rto_in_transit','rto_delivered') NOT NULL DEFAULT 'draft',
	`tracking_url` varchar(1024),
	`label_url` varchar(1024),
	`manifest_url` varchar(1024),
	`shipping_address` json NOT NULL,
	`weight_grams` int unsigned NOT NULL,
	`dimensions` json,
	`shipped_at` timestamp(3),
	`delivered_at` timestamp(3),
	`cancelled_at` timestamp(3),
	`provider_payload` json,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `shipments_id` PRIMARY KEY(`id`),
	CONSTRAINT `shipments_provider_id_unique` UNIQUE(`provider`,`provider_shipment_id`),
	CONSTRAINT `shipments_awb_unique` UNIQUE(`awb`)
);
--> statement-breakpoint
CREATE TABLE `webhook_events` (
	`id` varchar(36) NOT NULL,
	`provider` enum('razorpay','shiprocket','mock') NOT NULL,
	`provider_event_id` varchar(180) NOT NULL,
	`event_type` varchar(160) NOT NULL,
	`signature` varchar(512),
	`payload_hash` varchar(128) NOT NULL,
	`payload` json NOT NULL,
	`status` enum('received','processing','processed','ignored','failed') NOT NULL DEFAULT 'received',
	`attempts` int unsigned NOT NULL DEFAULT 0,
	`last_error` text,
	`received_at` timestamp(3) NOT NULL DEFAULT (now()),
	`processed_at` timestamp(3),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `webhook_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `webhook_events_provider_event_unique` UNIQUE(`provider`,`provider_event_id`)
);
--> statement-breakpoint
CREATE TABLE `wishlist_items` (
	`wishlist_id` varchar(36) NOT NULL,
	`variant_id` varchar(36) NOT NULL,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `wishlist_items_pk` PRIMARY KEY(`wishlist_id`,`variant_id`)
);
--> statement-breakpoint
CREATE TABLE `wishlists` (
	`id` varchar(36) NOT NULL,
	`owner_key` varchar(96) NOT NULL,
	`customer_id` varchar(36),
	`guest_session_id` varchar(36),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP(3),
	CONSTRAINT `wishlists_id` PRIMARY KEY(`id`),
	CONSTRAINT `wishlists_owner_key_unique` UNIQUE(`owner_key`)
);
--> statement-breakpoint
ALTER TABLE `admin_sessions` ADD CONSTRAINT `admin_sessions_admin_user_id_admin_users_id_fk` FOREIGN KEY (`admin_user_id`) REFERENCES `admin_users`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `admin_user_roles` ADD CONSTRAINT `admin_user_roles_admin_user_id_admin_users_id_fk` FOREIGN KEY (`admin_user_id`) REFERENCES `admin_users`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `admin_user_roles` ADD CONSTRAINT `admin_user_roles_role_id_roles_id_fk` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `audit_logs` ADD CONSTRAINT `audit_logs_admin_user_id_admin_users_id_fk` FOREIGN KEY (`admin_user_id`) REFERENCES `admin_users`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `cart_items` ADD CONSTRAINT `cart_items_cart_id_carts_id_fk` FOREIGN KEY (`cart_id`) REFERENCES `carts`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `cart_items` ADD CONSTRAINT `cart_items_variant_id_product_variants_id_fk` FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `carts` ADD CONSTRAINT `carts_customer_id_customers_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `carts` ADD CONSTRAINT `carts_guest_session_id_guest_sessions_id_fk` FOREIGN KEY (`guest_session_id`) REFERENCES `guest_sessions`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `checkout_quotes` ADD CONSTRAINT `checkout_quotes_cart_id_carts_id_fk` FOREIGN KEY (`cart_id`) REFERENCES `carts`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `collection_products` ADD CONSTRAINT `collection_products_collection_id_collections_id_fk` FOREIGN KEY (`collection_id`) REFERENCES `collections`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `collection_products` ADD CONSTRAINT `collection_products_product_id_products_id_fk` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `customer_addresses` ADD CONSTRAINT `customer_addresses_customer_id_customers_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `guest_sessions` ADD CONSTRAINT `guest_sessions_customer_id_customers_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `inventory` ADD CONSTRAINT `inventory_variant_id_product_variants_id_fk` FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `inventory_movements` ADD CONSTRAINT `inventory_movements_variant_id_product_variants_id_fk` FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `inventory_reservations` ADD CONSTRAINT `inventory_reservations_variant_id_product_variants_id_fk` FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `inventory_reservations` ADD CONSTRAINT `inventory_reservations_cart_id_carts_id_fk` FOREIGN KEY (`cart_id`) REFERENCES `carts`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `inventory_reservations` ADD CONSTRAINT `inventory_reservations_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_product_id_products_id_fk` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_variant_id_product_variants_id_fk` FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `order_status_history` ADD CONSTRAINT `order_status_history_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `orders` ADD CONSTRAINT `orders_customer_id_customers_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `orders` ADD CONSTRAINT `orders_guest_session_id_guest_sessions_id_fk` FOREIGN KEY (`guest_session_id`) REFERENCES `guest_sessions`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `orders` ADD CONSTRAINT `orders_cart_id_carts_id_fk` FOREIGN KEY (`cart_id`) REFERENCES `carts`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `orders` ADD CONSTRAINT `orders_checkout_quote_id_checkout_quotes_id_fk` FOREIGN KEY (`checkout_quote_id`) REFERENCES `checkout_quotes`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `payments` ADD CONSTRAINT `payments_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `product_media` ADD CONSTRAINT `product_media_product_id_products_id_fk` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `product_media` ADD CONSTRAINT `product_media_variant_id_product_variants_id_fk` FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `product_tags` ADD CONSTRAINT `product_tags_product_id_products_id_fk` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `product_variants` ADD CONSTRAINT `product_variants_product_id_products_id_fk` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `products` ADD CONSTRAINT `products_category_id_categories_id_fk` FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `refunds` ADD CONSTRAINT `refunds_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `refunds` ADD CONSTRAINT `refunds_payment_id_payments_id_fk` FOREIGN KEY (`payment_id`) REFERENCES `payments`(`id`) ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `return_items` ADD CONSTRAINT `return_items_return_id_returns_id_fk` FOREIGN KEY (`return_id`) REFERENCES `returns`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `return_items` ADD CONSTRAINT `return_items_order_item_id_order_items_id_fk` FOREIGN KEY (`order_item_id`) REFERENCES `order_items`(`id`) ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `returns` ADD CONSTRAINT `returns_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `returns` ADD CONSTRAINT `returns_shipment_id_shipments_id_fk` FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_role_id_roles_id_fk` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_permission_id_permissions_id_fk` FOREIGN KEY (`permission_id`) REFERENCES `permissions`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `settings` ADD CONSTRAINT `settings_updated_by_admin_user_id_admin_users_id_fk` FOREIGN KEY (`updated_by_admin_user_id`) REFERENCES `admin_users`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `shipment_events` ADD CONSTRAINT `shipment_events_shipment_id_shipments_id_fk` FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `shipments` ADD CONSTRAINT `shipments_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `wishlist_items` ADD CONSTRAINT `wishlist_items_wishlist_id_wishlists_id_fk` FOREIGN KEY (`wishlist_id`) REFERENCES `wishlists`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `wishlist_items` ADD CONSTRAINT `wishlist_items_variant_id_product_variants_id_fk` FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `wishlists` ADD CONSTRAINT `wishlists_customer_id_customers_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE `wishlists` ADD CONSTRAINT `wishlists_guest_session_id_guest_sessions_id_fk` FOREIGN KEY (`guest_session_id`) REFERENCES `guest_sessions`(`id`) ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX `admin_sessions_user_expiry_idx` ON `admin_sessions` (`admin_user_id`,`expires_at`);--> statement-breakpoint
CREATE INDEX `admin_sessions_expiry_idx` ON `admin_sessions` (`expires_at`);--> statement-breakpoint
CREATE INDEX `admin_user_roles_role_idx` ON `admin_user_roles` (`role_id`);--> statement-breakpoint
CREATE INDEX `admin_users_status_idx` ON `admin_users` (`status`);--> statement-breakpoint
CREATE INDEX `admin_users_deleted_idx` ON `admin_users` (`deleted_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_admin_created_idx` ON `audit_logs` (`admin_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_entity_created_idx` ON `audit_logs` (`entity_type`,`entity_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_action_created_idx` ON `audit_logs` (`action`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_request_idx` ON `audit_logs` (`request_id`);--> statement-breakpoint
CREATE INDEX `cart_items_variant_idx` ON `cart_items` (`variant_id`);--> statement-breakpoint
CREATE INDEX `carts_customer_status_idx` ON `carts` (`customer_id`,`status`);--> statement-breakpoint
CREATE INDEX `carts_guest_status_idx` ON `carts` (`guest_session_id`,`status`);--> statement-breakpoint
CREATE INDEX `carts_expiry_idx` ON `carts` (`expires_at`);--> statement-breakpoint
CREATE INDEX `categories_parent_status_idx` ON `categories` (`parent_id`,`status`);--> statement-breakpoint
CREATE INDEX `categories_sort_idx` ON `categories` (`sort_order`);--> statement-breakpoint
CREATE INDEX `checkout_quotes_cart_expiry_idx` ON `checkout_quotes` (`cart_id`,`expires_at`);--> statement-breakpoint
CREATE INDEX `collection_products_product_idx` ON `collection_products` (`product_id`);--> statement-breakpoint
CREATE INDEX `collection_products_sort_idx` ON `collection_products` (`collection_id`,`sort_order`);--> statement-breakpoint
CREATE INDEX `collections_status_sort_idx` ON `collections` (`status`,`sort_order`);--> statement-breakpoint
CREATE INDEX `collections_deleted_idx` ON `collections` (`deleted_at`);--> statement-breakpoint
CREATE INDEX `customer_addresses_customer_idx` ON `customer_addresses` (`customer_id`,`is_default`);--> statement-breakpoint
CREATE INDEX `customer_addresses_postal_idx` ON `customer_addresses` (`postal_code`);--> statement-breakpoint
CREATE INDEX `customers_status_created_idx` ON `customers` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `customers_deleted_idx` ON `customers` (`deleted_at`);--> statement-breakpoint
CREATE INDEX `guest_sessions_customer_idx` ON `guest_sessions` (`customer_id`);--> statement-breakpoint
CREATE INDEX `guest_sessions_expiry_idx` ON `guest_sessions` (`expires_at`);--> statement-breakpoint
CREATE INDEX `idempotency_keys_expiry_idx` ON `idempotency_keys` (`expires_at`);--> statement-breakpoint
CREATE INDEX `idempotency_keys_resource_idx` ON `idempotency_keys` (`resource_type`,`resource_id`);--> statement-breakpoint
CREATE INDEX `inventory_stock_idx` ON `inventory` (`on_hand`,`reserved`);--> statement-breakpoint
CREATE INDEX `inventory_movements_variant_idx` ON `inventory_movements` (`variant_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `inventory_movements_reference_idx` ON `inventory_movements` (`reference_type`,`reference_id`);--> statement-breakpoint
CREATE INDEX `inventory_reservations_variant_status_idx` ON `inventory_reservations` (`variant_id`,`status`);--> statement-breakpoint
CREATE INDEX `inventory_reservations_order_idx` ON `inventory_reservations` (`order_id`);--> statement-breakpoint
CREATE INDEX `inventory_reservations_expiry_idx` ON `inventory_reservations` (`status`,`expires_at`);--> statement-breakpoint
CREATE INDEX `order_items_order_idx` ON `order_items` (`order_id`);--> statement-breakpoint
CREATE INDEX `order_items_product_idx` ON `order_items` (`product_id`);--> statement-breakpoint
CREATE INDEX `order_items_variant_idx` ON `order_items` (`variant_id`);--> statement-breakpoint
CREATE INDEX `order_items_sku_idx` ON `order_items` (`sku`);--> statement-breakpoint
CREATE INDEX `order_status_history_order_idx` ON `order_status_history` (`order_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `orders_customer_created_idx` ON `orders` (`customer_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `orders_guest_created_idx` ON `orders` (`guest_session_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `orders_status_created_idx` ON `orders` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `orders_payment_status_idx` ON `orders` (`payment_status`,`created_at`);--> statement-breakpoint
CREATE INDEX `orders_fulfillment_status_idx` ON `orders` (`fulfillment_status`,`created_at`);--> statement-breakpoint
CREATE INDEX `orders_email_idx` ON `orders` (`customer_email`);--> statement-breakpoint
CREATE INDEX `outbox_messages_dispatch_idx` ON `outbox_messages` (`status`,`available_at`);--> statement-breakpoint
CREATE INDEX `outbox_messages_aggregate_idx` ON `outbox_messages` (`aggregate_type`,`aggregate_id`);--> statement-breakpoint
CREATE INDEX `payments_order_status_idx` ON `payments` (`order_id`,`status`);--> statement-breakpoint
CREATE INDEX `payments_status_created_idx` ON `payments` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `product_media_product_order_idx` ON `product_media` (`product_id`,`sort_order`);--> statement-breakpoint
CREATE INDEX `product_media_variant_idx` ON `product_media` (`variant_id`);--> statement-breakpoint
CREATE INDEX `product_media_status_idx` ON `product_media` (`status`);--> statement-breakpoint
CREATE INDEX `product_tags_tag_idx` ON `product_tags` (`tag`);--> statement-breakpoint
CREATE INDEX `product_variants_product_status_idx` ON `product_variants` (`product_id`,`status`);--> statement-breakpoint
CREATE INDEX `product_variants_price_idx` ON `product_variants` (`price_paise`);--> statement-breakpoint
CREATE INDEX `product_variants_deleted_idx` ON `product_variants` (`deleted_at`);--> statement-breakpoint
CREATE INDEX `products_category_status_idx` ON `products` (`category_id`,`status`);--> statement-breakpoint
CREATE INDEX `products_status_published_idx` ON `products` (`status`,`published_at`);--> statement-breakpoint
CREATE INDEX `products_deleted_idx` ON `products` (`deleted_at`);--> statement-breakpoint
CREATE INDEX `refunds_order_status_idx` ON `refunds` (`order_id`,`status`);--> statement-breakpoint
CREATE INDEX `refunds_payment_idx` ON `refunds` (`payment_id`);--> statement-breakpoint
CREATE INDEX `return_items_order_item_idx` ON `return_items` (`order_item_id`);--> statement-breakpoint
CREATE INDEX `returns_order_status_idx` ON `returns` (`order_id`,`status`);--> statement-breakpoint
CREATE INDEX `returns_status_requested_idx` ON `returns` (`status`,`requested_at`);--> statement-breakpoint
CREATE INDEX `role_permissions_permission_idx` ON `role_permissions` (`permission_id`);--> statement-breakpoint
CREATE INDEX `settings_public_idx` ON `settings` (`public`);--> statement-breakpoint
CREATE INDEX `shipment_events_timeline_idx` ON `shipment_events` (`shipment_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `shipments_order_status_idx` ON `shipments` (`order_id`,`status`);--> statement-breakpoint
CREATE INDEX `shipments_status_created_idx` ON `shipments` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `webhook_events_dispatch_idx` ON `webhook_events` (`status`,`received_at`);--> statement-breakpoint
CREATE INDEX `webhook_events_type_idx` ON `webhook_events` (`provider`,`event_type`,`received_at`);--> statement-breakpoint
CREATE INDEX `wishlist_items_variant_idx` ON `wishlist_items` (`variant_id`);--> statement-breakpoint
CREATE INDEX `wishlists_customer_idx` ON `wishlists` (`customer_id`);--> statement-breakpoint
CREATE INDEX `wishlists_guest_idx` ON `wishlists` (`guest_session_id`);
