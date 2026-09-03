import { z } from "zod";
import { IsoDateTimeSchema, RequestIdSchema } from "./primitives.js";

export const ApiErrorCodeSchema = z.enum([
  "BAD_REQUEST",
  "VALIDATION_FAILED",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "RATE_LIMITED",
  "OUT_OF_STOCK",
  "QUOTE_EXPIRED",
  "PAYMENT_REQUIRED",
  "PAYMENT_FAILED",
  "PROVIDER_UNAVAILABLE",
  "INTERNAL_ERROR",
]);

export const FieldErrorsSchema = z.record(
  z.string().min(1).max(200),
  z.array(z.string().min(1).max(500)).min(1).max(20),
);

export const ApiErrorSchema = z.strictObject({
  code: ApiErrorCodeSchema,
  message: z.string().min(1).max(500),
  fieldErrors: FieldErrorsSchema.optional(),
  retryable: z.boolean().optional(),
});

export const ApiErrorEnvelopeSchema = z.strictObject({
  ok: z.literal(false),
  error: ApiErrorSchema,
  requestId: RequestIdSchema,
  timestamp: IsoDateTimeSchema,
});

export function apiSuccessEnvelopeSchema<T extends z.ZodType>(data: T) {
  return z.strictObject({
    ok: z.literal(true),
    data,
    requestId: RequestIdSchema,
    timestamp: IsoDateTimeSchema,
  });
}

export const PaginationQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(24),
});

export const PageInfoSchema = z.strictObject({
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(100),
  totalItems: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
  hasNextPage: z.boolean(),
  hasPreviousPage: z.boolean(),
});

export function paginatedDataSchema<T extends z.ZodType>(item: T) {
  return z.strictObject({
    items: z.array(item),
    pageInfo: PageInfoSchema,
  });
}

export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;
export type ApiError = z.infer<typeof ApiErrorSchema>;
export type ApiErrorEnvelope = z.infer<typeof ApiErrorEnvelopeSchema>;
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;
export type PageInfo = z.infer<typeof PageInfoSchema>;
