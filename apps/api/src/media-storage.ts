import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type {
  AdminProductMediaInput,
  AdminProductMediaUpload,
  AdminProductMediaUploadRequest,
} from "@sunaar/contracts";
import { DomainError, type ProductMedia } from "./domain.js";

const CONTENT_TYPE_FORMATS = {
  "image/jpeg": { extension: "jpg", formats: ["jpeg"] },
  "image/png": { extension: "png", formats: ["png"] },
  "image/webp": { extension: "webp", formats: ["webp"] },
  "image/avif": { extension: "avif", formats: ["avif", "heif"] },
} as const;

const FILE_NAME_PATTERN =
  /^(?<id>[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(?<extension>jpg|png|webp|avif)$/u;

const CONTENT_TYPE_BY_EXTENSION = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
} as const;

const invalidImage = (): DomainError =>
  new DomainError(
    400,
    "INVALID_IMAGE_DATA",
    "The uploaded file is not a valid supported product image",
  );

export const isSafeProductImageGeometry = (
  width: number | undefined,
  height: number | undefined,
  pages = 1,
): width is number =>
  Number.isInteger(width) &&
  Number.isInteger(height) &&
  (width ?? 0) > 0 &&
  (height ?? 0) > 0 &&
  width! <= 20_000 &&
  height! <= 20_000 &&
  width! * height! <= 100_000_000 &&
  pages === 1;

export class LocalProductMediaStorage {
  private readonly root: string;
  private readonly publicBaseUrl: URL;

  constructor(
    uploadDir: string,
    publicOrigin: string,
    private readonly maxBytes: number,
  ) {
    this.root = path.resolve(uploadDir);
    const parsedOrigin = new URL(publicOrigin);
    this.publicBaseUrl = new URL(`${parsedOrigin.origin}/`);
  }

  private resolveFile(fileName: string): { filePath: string; contentType: string } {
    const match = FILE_NAME_PATTERN.exec(fileName);
    const extension = match?.groups?.extension as keyof typeof CONTENT_TYPE_BY_EXTENSION | undefined;
    if (!extension) {
      throw new DomainError(404, "MEDIA_NOT_FOUND", "Product media was not found");
    }
    const filePath = path.resolve(this.root, fileName);
    if (path.dirname(filePath) !== this.root) {
      throw new DomainError(404, "MEDIA_NOT_FOUND", "Product media was not found");
    }
    return { filePath, contentType: CONTENT_TYPE_BY_EXTENSION[extension] };
  }

  async save(input: AdminProductMediaUploadRequest): Promise<AdminProductMediaUpload> {
    const format = CONTENT_TYPE_FORMATS[input.contentType];
    if (!format) {
      throw new DomainError(
        400,
        "UNSUPPORTED_MEDIA_TYPE",
        "Product media must be JPEG, PNG, WebP or AVIF",
      );
    }

    let bytes: Buffer;
    try {
      bytes = Buffer.from(input.dataBase64, "base64");
      if (bytes.length === 0 || bytes.toString("base64") !== input.dataBase64) {
        throw invalidImage();
      }
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw invalidImage();
    }
    if (bytes.length > this.maxBytes) {
      throw new DomainError(
        413,
        "IMAGE_TOO_LARGE",
        `Product images must be ${this.maxBytes} bytes or smaller`,
        { maxBytes: this.maxBytes, receivedBytes: bytes.length },
      );
    }

    let metadata: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
    try {
      metadata = await sharp(bytes, { animated: false, failOn: "error" }).metadata();
    } catch {
      throw invalidImage();
    }
    if (
      !metadata.format ||
      !(format.formats as readonly string[]).includes(metadata.format) ||
      !isSafeProductImageGeometry(metadata.width, metadata.height, metadata.pages ?? 1)
    ) {
      throw invalidImage();
    }

    const id = randomUUID();
    const fileName = `${id}.${format.extension}`;
    const finalPath = this.resolveFile(fileName).filePath;
    const temporaryPath = path.join(this.root, `.${id}.uploading`);
    await mkdir(this.root, { recursive: true });
    try {
      await writeFile(temporaryPath, bytes, { flag: "wx", mode: 0o600 });
      await rename(temporaryPath, finalPath);
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    }

    return {
      id,
      url: new URL(`/v1/media/uploads/${fileName}`, this.publicBaseUrl).toString(),
      contentType: input.contentType,
      width: metadata.width,
      height: metadata.height,
      bytes: bytes.length,
      originalFilename: input.fileName.trim(),
    };
  }

  async read(fileName: string): Promise<{ bytes: Buffer; contentType: string }> {
    const resolved = this.resolveFile(fileName);
    try {
      return { bytes: await readFile(resolved.filePath), contentType: resolved.contentType };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new DomainError(404, "MEDIA_NOT_FOUND", "Product media was not found");
      }
      throw error;
    }
  }

  /**
   * Product creation must reference bytes produced by this storage boundary.
   * Re-reading the file here prevents URL, content type and geometry supplied
   * by a browser from becoming catalogue authority.
   */
  async verifyReference(input: AdminProductMediaInput): Promise<ProductMedia> {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(input.url);
    } catch {
      throw new DomainError(
        400,
        "INVALID_MEDIA_REFERENCE",
        "Product media must reference an uploaded Sunaar image",
      );
    }

    const pathPrefix = "/v1/media/uploads/";
    const fileName = parsedUrl.pathname.startsWith(pathPrefix)
      ? parsedUrl.pathname.slice(pathPrefix.length)
      : "";
    const match = FILE_NAME_PATTERN.exec(fileName);
    if (
      parsedUrl.origin !== this.publicBaseUrl.origin ||
      parsedUrl.username ||
      parsedUrl.password ||
      parsedUrl.search ||
      parsedUrl.hash ||
      !match?.groups?.id ||
      match.groups.id !== input.id
    ) {
      throw new DomainError(
        400,
        "INVALID_MEDIA_REFERENCE",
        "Product media must reference the matching uploaded Sunaar image",
      );
    }

    const expectedUrl = new URL(`${pathPrefix}${fileName}`, this.publicBaseUrl).toString();
    if (parsedUrl.toString() !== expectedUrl) {
      throw new DomainError(
        400,
        "INVALID_MEDIA_REFERENCE",
        "Product media URL does not match the uploaded image",
      );
    }

    const stored = await this.read(fileName);
    if (stored.bytes.length === 0 || stored.bytes.length > this.maxBytes) {
      throw invalidImage();
    }

    let metadata: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
    try {
      metadata = await sharp(stored.bytes, { animated: false, failOn: "error" }).metadata();
    } catch {
      throw invalidImage();
    }
    const expectedFormat = CONTENT_TYPE_FORMATS[
      stored.contentType as keyof typeof CONTENT_TYPE_FORMATS
    ];
    if (
      !expectedFormat ||
      !metadata.format ||
      !(expectedFormat.formats as readonly string[]).includes(metadata.format) ||
      !isSafeProductImageGeometry(metadata.width, metadata.height, metadata.pages ?? 1)
    ) {
      throw invalidImage();
    }
    if (input.width !== metadata.width || input.height !== metadata.height) {
      throw new DomainError(
        400,
        "MEDIA_DIMENSIONS_MISMATCH",
        "Product media dimensions do not match the uploaded image",
        {
          supplied: { width: input.width, height: input.height },
          actual: { width: metadata.width, height: metadata.height },
        },
      );
    }

    return {
      id: input.id,
      type: "image",
      url: expectedUrl,
      alt: input.alt,
      width: metadata.width,
      height: metadata.height!,
      position: input.position,
      contentType: stored.contentType as ProductMedia["contentType"],
      bytes: stored.bytes.length,
      storageKey: fileName,
    };
  }
}
