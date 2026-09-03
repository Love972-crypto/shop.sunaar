import { loadCatalogFixture } from "./catalog-fixture.js";
import { createDatabase } from "./connection.js";
import {
  categories,
  collectionProducts,
  collections,
  inventory,
  inventoryMovements,
  permissions,
  productMedia,
  products,
  productTags,
  productVariants,
  rolePermissions,
  roles,
  settings,
} from "./schema.js";
import { buildSeedPlan } from "./seed-plan.js";

const fixture = await loadCatalogFixture();
const initialStock = Number(process.env.SEED_INITIAL_STOCK ?? 8);
const plan = buildSeedPlan(fixture, initialStock);
const database = createDatabase();

try {
  await database.transaction(async (tx) => {
    for (const row of plan.categories) {
      await tx
        .insert(categories)
        .values(row)
        .onDuplicateKeyUpdate({
          set: {
            name: row.name,
            description: row.description,
            sortOrder: row.sortOrder,
            status: row.status,
            updatedAt: new Date(),
          },
        });
    }

    for (const row of plan.products) {
      await tx
        .insert(products)
        .values(row)
        .onDuplicateKeyUpdate({
          set: {
            categoryId: row.categoryId,
            slug: row.slug,
            name: row.name,
            description: row.description,
            fabric: row.fabric,
            fit: row.fit,
            care: row.care,
            metadata: row.metadata,
            badge: row.badge,
            status: row.status,
            seoTitle: row.seoTitle,
            seoDescription: row.seoDescription,
            publishedAt: row.publishedAt,
            deletedAt: null,
            updatedAt: new Date(),
          },
        });
    }

    for (const row of plan.variants) {
      await tx
        .insert(productVariants)
        .values(row)
        .onDuplicateKeyUpdate({
          set: {
            productId: row.productId,
            sku: row.sku,
            title: row.title,
            size: row.size,
            optionValues: row.optionValues,
            optionSignature: row.optionSignature,
            colorCode: row.colorCode,
            colorName: row.colorName,
            colorHex: row.colorHex,
            pricePaise: row.pricePaise,
            compareAtPricePaise: row.compareAtPricePaise,
            weightGrams: row.weightGrams,
            status: row.status,
            sortOrder: row.sortOrder,
            metadata: row.metadata,
            deletedAt: null,
            updatedAt: new Date(),
          },
        });
    }

    for (const row of plan.media) {
      await tx
        .insert(productMedia)
        .values(row)
        .onDuplicateKeyUpdate({
          set: {
            productId: row.productId,
            role: row.role,
            url: row.url,
            storageKey: row.storageKey,
            altText: row.altText,
            sortOrder: row.sortOrder,
            status: row.status,
            metadata: row.metadata,
            deletedAt: null,
            updatedAt: new Date(),
          },
        });
    }

    for (const row of plan.tags) {
      await tx
        .insert(productTags)
        .values(row)
        .onDuplicateKeyUpdate({ set: { tag: row.tag } });
    }

    for (const row of plan.collections) {
      await tx
        .insert(collections)
        .values(row)
        .onDuplicateKeyUpdate({
          set: {
            slug: row.slug,
            name: row.name,
            eyebrow: row.eyebrow,
            description: row.description,
            heroMediaUrl: row.heroMediaUrl,
            status: row.status,
            sortOrder: row.sortOrder,
            publishedAt: row.publishedAt,
            seoTitle: row.seoTitle,
            seoDescription: row.seoDescription,
            deletedAt: null,
            updatedAt: new Date(),
          },
        });
    }

    for (const row of plan.collectionProducts) {
      await tx
        .insert(collectionProducts)
        .values(row)
        .onDuplicateKeyUpdate({ set: { sortOrder: row.sortOrder } });
    }

    for (const row of plan.inventory) {
      await tx
        .insert(inventory)
        .values(row)
        // Never overwrite real stock when a safe seed is rerun.
        .onDuplicateKeyUpdate({ set: { id: row.id } });
    }

    for (const row of plan.inventoryMovements) {
      await tx
        .insert(inventoryMovements)
        .values(row)
        .onDuplicateKeyUpdate({ set: { id: row.id } });
    }

    for (const row of plan.permissions) {
      await tx
        .insert(permissions)
        .values(row)
        .onDuplicateKeyUpdate({
          set: { description: row.description },
        });
    }

    for (const row of plan.roles) {
      await tx
        .insert(roles)
        .values(row)
        .onDuplicateKeyUpdate({
          set: {
            name: row.name,
            description: row.description,
            system: row.system,
            updatedAt: new Date(),
          },
        });
    }

    for (const row of plan.rolePermissions) {
      await tx
        .insert(rolePermissions)
        .values(row)
        .onDuplicateKeyUpdate({ set: { roleId: row.roleId } });
    }

    for (const row of plan.settings) {
      await tx
        .insert(settings)
        .values(row)
        .onDuplicateKeyUpdate({
          set: {
            value: row.value,
            description: row.description,
            public: row.public,
            updatedAt: new Date(),
          },
        });
    }
  });

  process.stdout.write(
    [
      "Sunaar seed complete:",
      `${plan.products.length} products`,
      `${plan.variants.length} variants`,
      `${plan.inventory.length} inventory rows`,
      `${plan.collections.length} collections`,
    ].join(" ") + "\n",
  );
} finally {
  await database.close();
}
