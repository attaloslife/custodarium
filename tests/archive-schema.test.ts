import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CustodariumDatabase,
  addProductToFolder,
  addTagToProduct,
  attachAssetToProduct,
  createFolder,
  createNote,
  createProduct,
  createSpecification,
  createTag,
  linkProducts,
  openDatabase,
  setSetting,
  storeAsset,
  type ProductRecord,
} from '../src/database';
import { buildLibraryArchiveBlob } from '../src/archive/export';
import {
  ARCHIVE_DATA_PATHS,
  CHECKSUMS_PATH,
  MANIFEST_PATH,
  SETTINGS_PATH,
} from '../src/archive/format';
import { readZipArchive, type ReadArchiveResult } from '../src/archive/zip-reader';

const SCHEMA_DIR = join(process.cwd(), 'docs', 'archive-format', 'schemas', 'v1.0');
const SAMPLE_ARCHIVE = join(
  process.cwd(),
  'tests',
  'fixtures',
  'archive',
  'sample-library.custodarium',
);

type SchemaObject = Record<string, any>;

function validateSchema(
  schema: SchemaObject,
  value: unknown,
  path = '$',
  errors: string[] = [],
): string[] {
  const fail = (message: string): void => {
    errors.push(`${path}: ${message}`);
  };
  if (Object.prototype.hasOwnProperty.call(schema, 'const') && value !== schema.const) {
    fail(`expected const ${JSON.stringify(schema.const)}`);
    return errors;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    fail(`expected one of ${JSON.stringify(schema.enum)}`);
    return errors;
  }
  if (Array.isArray(schema.anyOf)) {
    const matched = schema.anyOf.some(
      (option: SchemaObject) => validateSchema(option, value, path, []).length === 0,
    );
    if (!matched) fail('value does not match any allowed shape');
  }
  if (Array.isArray(schema.allOf)) {
    for (const option of schema.allOf) validateSchema(option, value, path, errors);
  }
  if (schema.if && schema.then) {
    const conditionMatches = validateSchema(schema.if, value, path, []).length === 0;
    if (conditionMatches) {
      validateSchema(schema.then, value, path, errors);
    } else if (schema.else) {
      validateSchema(schema.else, value, path, errors);
    }
  }
  if (typeof schema.type === 'string') {
    const validType =
      schema.type === 'object'
        ? typeof value === 'object' && value !== null && !Array.isArray(value)
        : schema.type === 'array'
          ? Array.isArray(value)
          : schema.type === 'string'
            ? typeof value === 'string'
            : schema.type === 'integer'
              ? typeof value === 'number' && Number.isInteger(value)
              : schema.type === 'number'
                ? typeof value === 'number' && Number.isFinite(value)
                : schema.type === 'boolean'
                  ? typeof value === 'boolean'
                  : schema.type === 'null'
                    ? value === null
                    : false;
    if (!validType) {
      fail(`expected type ${schema.type}`);
      return errors;
    }
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      fail(`string shorter than ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      fail(`string longer than ${schema.maxLength}`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      fail(`string does not match ${schema.pattern}`);
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      fail(`number below minimum ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      fail(`number above maximum ${schema.maximum}`);
    }
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) {
      fail(`number must be greater than ${schema.exclusiveMinimum}`);
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      fail(`array shorter than ${schema.minItems}`);
    }
    if (schema.items) {
      value.forEach((entry, index) =>
        validateSchema(schema.items, entry, `${path}[${index}]`, errors),
      );
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const object = value as Record<string, unknown>;
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(object, key)) {
          fail(`missing required property ${key}`);
        }
      }
    }
    const properties: Record<string, SchemaObject> = schema.properties ?? {};
    for (const [key, propertySchema] of Object.entries(properties)) {
      if (Object.prototype.hasOwnProperty.call(object, key)) {
        validateSchema(propertySchema, object[key], `${path}.${key}`, errors);
      }
    }
    if (schema.propertyNames) {
      for (const key of Object.keys(object)) {
        validateSchema(schema.propertyNames, key, `${path}<${key}>`, errors);
      }
    }
    if (schema.additionalProperties !== undefined) {
      for (const [key, entry] of Object.entries(object)) {
        if (Object.prototype.hasOwnProperty.call(properties, key)) continue;
        if (schema.additionalProperties === false) {
          fail(`unexpected property ${key}`);
        } else if (typeof schema.additionalProperties === 'object') {
          validateSchema(schema.additionalProperties, entry, `${path}.${key}`, errors);
        }
      }
    }
  }
  return errors;
}

function loadSchemas(): Map<string, SchemaObject> {
  const schemas = new Map<string, SchemaObject>();
  for (const fileName of readdirSync(SCHEMA_DIR).sort()) {
    if (!fileName.endsWith('.schema.json')) continue;
    schemas.set(
      fileName.replace('.schema.json', ''),
      JSON.parse(readFileSync(join(SCHEMA_DIR, fileName), 'utf8')) as SchemaObject,
    );
  }
  return schemas;
}

function parseJsonFile(read: ReadArchiveResult, path: string): unknown {
  const bytes = read.files.get(path);
  if (!bytes) throw new Error(`Missing file ${path}`);
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

function assertArchiveMatchesSchemas(read: ReadArchiveResult): void {
  const schemas = loadSchemas();
  const check = (schemaName: string, value: unknown): void => {
    const schema = schemas.get(schemaName);
    if (!schema) throw new Error(`Missing schema ${schemaName}`);
    expect(validateSchema(schema, value)).toEqual([]);
  };
  check('manifest', parseJsonFile(read, MANIFEST_PATH));
  check('checksums', parseJsonFile(read, CHECKSUMS_PATH));
  const pathToSchema: Record<string, string> = {
    [ARCHIVE_DATA_PATHS.products]: 'products',
    [ARCHIVE_DATA_PATHS.specifications]: 'specifications',
    [ARCHIVE_DATA_PATHS.folders]: 'folders',
    [ARCHIVE_DATA_PATHS.assets]: 'assets',
    [ARCHIVE_DATA_PATHS.productAssets]: 'product_assets',
    [ARCHIVE_DATA_PATHS.productFolders]: 'product_folders',
    [ARCHIVE_DATA_PATHS.productLinks]: 'product_links',
    [ARCHIVE_DATA_PATHS.notes]: 'notes',
    [ARCHIVE_DATA_PATHS.tags]: 'tags',
    [ARCHIVE_DATA_PATHS.productTags]: 'product_tags',
  };
  for (const [path, schemaName] of Object.entries(pathToSchema)) {
    check(schemaName, parseJsonFile(read, path));
  }
  if (read.files.has(SETTINGS_PATH)) {
    check('settings', parseJsonFile(read, SETTINGS_PATH));
  }
}

const databases: CustodariumDatabase[] = [];
let counter = 0;

async function freshDatabase(): Promise<CustodariumDatabase> {
  counter += 1;
  const db = await openDatabase('0.7.0-test', `custodarium-archive-schema-${counter}`);
  databases.push(db);
  return db;
}

afterEach(async () => {
  while (databases.length > 0) {
    const db = databases.pop();
    if (!db) continue;
    const name = db.name;
    db.close();
    await Dexie.delete(name);
  }
});

describe('portable archive JSON Schemas', () => {
  it('ships draft 2020-12 schemas for every archive JSON file', () => {
    const schemas = loadSchemas();
    expect([...schemas.keys()].sort()).toEqual(
      [
        'assets',
        'checksums',
        'folders',
        'manifest',
        'notes',
        'product_assets',
        'product_folders',
        'product_links',
        'product_tags',
        'products',
        'settings',
        'specifications',
        'tags',
      ].sort(),
    );
    for (const [name, schema] of schemas) {
      expect(schema.$schema, name).toBe('https://json-schema.org/draft/2020-12/schema');
      expect(schema.$id, name).toMatch(/^https:\/\/custodarium\.local\/schemas\//);
      expect(schema.title, name).toBeTruthy();
    }
  });

  it('validates the synthetic sample archive against every schema', async () => {
    const bytes = readFileSync(SAMPLE_ARCHIVE);
    const blob = new Blob([bytes], { type: 'application/zip' });
    const read = await readZipArchive(blob);
    try {
      assertArchiveMatchesSchemas(read);
    } finally {
      await read.cleanup();
    }
  });

  it('validates exported full and partial archives against every schema', async () => {
    const db = await freshDatabase();
    await setSetting(db, 'theme', 'dark');
    const folder = await createFolder(db, { id: 'schema-folder', name: 'Schema folder' });
    const product: ProductRecord = await createProduct(db, {
      id: 'schema-product',
      name: 'Schema product',
      description: 'Full fields',
      brand: 'Brand',
      manufacturer: 'Maker',
      model: 'M1',
      partNumber: 'P1',
      sku: 'S1',
      identifiers: { ean: '1234567890' },
      retailer: 'amazon',
      retailerProductId: 'ASIN1',
      retailerVariantId: 'red',
      seller: 'Seller',
      sourceUrl: 'https://www.amazon.example/dp/ASIN1',
      canonicalUrl: 'https://www.amazon.example/dp/ASIN1',
      selectedVariation: { colour: 'red' },
      price: { amount: '12.50', currency: 'EUR', originalAmount: '15.00' },
      shipping: { amount: '4.99', currency: 'EUR' },
      rating: { value: '4.2', scale: 5, source: 'amazon' },
      ratingCount: 12,
      reviewCount: 3,
      availability: 'In stock',
      language: 'en',
      favourite: true,
      archived: false,
      completeness: { score: 0.8, missingFields: ['seller'] },
    });
    const second = await createProduct(db, {
      id: 'schema-product-2',
      name: 'Second product',
      retailer: 'ebay',
      retailerProductId: 'EBAY1',
      sourceUrl: 'https://www.ebay.example/itm/EBAY1',
    });
    await addProductToFolder(db, product.id, folder.id);
    await createSpecification(db, {
      productId: product.id,
      section: 'Physical',
      name: 'Weight',
      value: '250',
      unit: 'g',
    });
    await createNote(db, {
      productId: product.id,
      format: 'plain',
      content: 'Schema note',
    });
    const tag = await createTag(db, { name: 'schema-tag' });
    await addTagToProduct(db, product.id, tag.id);
    await linkProducts(db, product.id, second.id, 'same_product');
    const image = await storeAsset(
      db,
      new Blob([new TextEncoder().encode('schema-image')], { type: 'image/png' }),
      { mimeType: 'image/png', width: 10, height: 10 },
    );
    await attachAssetToProduct(db, {
      productId: product.id,
      assetId: image.asset.id,
      type: 'image',
      isPrimary: true,
      fileName: 'image.png',
      sourceUrl: 'https://www.amazon.example/image.png',
    });
    const document = await storeAsset(
      db,
      new Blob([new TextEncoder().encode('%PDF-1.4 schema')], { type: 'application/pdf' }),
      { mimeType: 'application/pdf' },
    );
    await attachAssetToProduct(db, {
      productId: product.id,
      assetId: document.asset.id,
      type: 'document',
      fileName: 'document.pdf',
    });

    const full = await buildLibraryArchiveBlob(db, {
      archiveType: 'full',
      applicationVersion: '0.7.0-test',
    });
    const fullRead = await readZipArchive(full.blob);
    try {
      assertArchiveMatchesSchemas(fullRead);
    } finally {
      await fullRead.cleanup();
    }

    const partial = await buildLibraryArchiveBlob(db, {
      archiveType: 'folders',
      folderIds: [folder.id],
      applicationVersion: '0.7.0-test',
    });
    const partialRead = await readZipArchive(partial.blob);
    try {
      assertArchiveMatchesSchemas(partialRead);
      expect(partialRead.files.has(SETTINGS_PATH)).toBe(false);
    } finally {
      await partialRead.cleanup();
    }
  });

  it('rejects malformed records against the schemas', () => {
    const schemas = loadSchemas();
    const productsSchema = schemas.get('products')!;
    const errors = validateSchema(productsSchema, [
      {
        id: 'p',
        name: 'Missing required fields',
        retailer: 'x',
        sourceUrl: 'javascript:alert(1)',
      },
    ]);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((error) => error.includes('sourceUrl'))).toBe(true);
  });
});
