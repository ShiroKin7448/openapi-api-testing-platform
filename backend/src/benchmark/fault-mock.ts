import express from 'express';
import type { NormalizedOpenAPIDocument } from '@shared/types';
import { DataGeneratorService } from '../services/data-generator.service';

export type Json = Record<string, unknown>;

export interface Fault {
  id: string;
  description: string;
  target: string; // "METHOD /path"
  /** Returns the faulty body, or undefined when the fault cannot be applied to the generated body. */
  mutate?: (body: Json | unknown[]) => unknown;
  status?: number;
}

const asObject = (value: unknown): Json => value as Json;

export const FAULTS: Fault[] = [
  { id: 'F1', description: 'Sai kiểu: id (integer) trả về chuỗi', target: 'GET /pet/{petId}', mutate: (b) => ({ ...asObject(b), id: 'abc' }) },
  { id: 'F2', description: 'Thiếu trường bắt buộc: name', target: 'GET /pet/{petId}', mutate: (b) => { const c = { ...asObject(b) }; delete c.name; return c; } },
  { id: 'F3', description: 'Giá trị null ở trường không cho phép null: name', target: 'GET /pet/{petId}', mutate: (b) => ({ ...asObject(b), name: null }) },
  { id: 'F4', description: 'Giá trị ngoài enum: status = "sleeping"', target: 'GET /pet/{petId}', mutate: (b) => ({ ...asObject(b), status: 'sleeping' }) },
  { id: 'F5', description: 'Sai kiểu ở đối tượng lồng nhau: category.id là chuỗi', target: 'GET /pet/{petId}', mutate: (b) => ({ ...asObject(b), category: { ...asObject(asObject(b).category), id: 'x' } }) },
  { id: 'F6', description: 'Sai kiểu phần tử mảng: photoUrls chứa số', target: 'GET /pet/{petId}', mutate: (b) => ({ ...asObject(b), photoUrls: [123] }) },
  { id: 'F7', description: 'Sai định dạng: shipDate không phải date-time', target: 'GET /store/order/{orderId}', mutate: (b) => ({ ...asObject(b), shipDate: 'yesterday' }) },
  { id: 'F8', description: 'Số thực ở trường integer: quantity = 1.5', target: 'GET /store/order/{orderId}', mutate: (b) => ({ ...asObject(b), quantity: 1.5 }) },
  { id: 'F9', description: 'Sai kiểu gốc: danh sách trả về đối tượng', target: 'GET /pet/findByStatus', mutate: (b) => ({ items: b }) },
  { id: 'F10', description: 'Sai mã trạng thái: trả 204 thay vì 200', target: 'GET /user/{username}', status: 204 },
  { id: 'F11', description: 'Vi phạm định dạng email', target: 'GET /user/{username}', mutate: (b) => ({ ...asObject(b), email: 'not-an-email' }) },
];

export const toExpressPath = (p: string): string => p.replace(/\{([^}]+)\}/g, ':$1');

export function findFault(id: string | undefined): Fault | undefined {
  if (!id) return undefined;
  const upper = id.trim().toUpperCase();
  return FAULTS.find((fault) => fault.id === upper);
}

/**
 * Builds an Express mock server from a normalized OpenAPI document.
 * Optionally injects a contract fault per request via resolveFault(req).
 */
export function createPetstoreMockApp(
  normalized: NormalizedOpenAPIDocument,
  resolveFault: (req: express.Request) => Fault | undefined,
  onApplied?: (fault: Fault) => void,
): express.Express {
  const generator = new DataGeneratorService();
  const app = express();
  app.use(express.json());

  for (const endpoint of normalized.endpoints) {
    const success = endpoint.responses.find((response) => response.statusCode.startsWith('2'));
    const schema = success?.content?.['application/json']?.schema;
    const baseBody = schema ? generator.generateFromSchema(schema, 'response') : undefined;
    const key = `${endpoint.method.toUpperCase()} ${endpoint.path}`;
    const handler = (req: express.Request, res: express.Response): void => {
      let status = Number(success?.statusCode ?? 200);
      let body: unknown = baseBody;
      const fault = resolveFault(req);
      if (fault && fault.target === key) {
        if (fault.mutate && body !== undefined) {
          body = fault.mutate(body as Json);
          onApplied?.(fault);
        }
        if (fault.status) {
          status = fault.status;
          onApplied?.(fault);
        }
      }
      if (body === undefined) res.status(status).end();
      else res.status(status).json(body);
    };
    (app as unknown as Record<string, (routePath: string, h: typeof handler) => void>)[endpoint.method.toLowerCase()](
      toExpressPath(endpoint.path),
      handler,
    );
  }

  return app;
}
