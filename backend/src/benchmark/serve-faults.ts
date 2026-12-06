/**
 * Interactive Petstore 3.0 mock server with selectable fault injection (F1..F11)
 * for manual Postman / Newman comparison runs described in PROTOCOL.md.
 *
 * Usage (from backend/):
 *   npm run benchmark:mock                     # Clean server on http://127.0.0.1:8090
 *   npm run benchmark:mock -- --fault=F1       # Default fault F1 active for all requests
 *   Per-request override: header `x-mock-fault: F1` or query `?fault=F1`
 */
import fs from 'fs';
import path from 'path';
import type { NormalizedOpenAPIDocument } from '@shared/types';
import { OpenAPIImportService } from '../services/openapi-import.service';
import { OpenAPINormalizerService } from '../services/openapi-normalizer.service';
import { createPetstoreMockApp, FAULTS, findFault } from './fault-mock';

function argValue(prefix: string): string | undefined {
  const match = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

async function start(): Promise<void> {
  const port = Number(argValue('--port=') || process.env.BENCHMARK_MOCK_PORT || 8090);
  const defaultFault = findFault(argValue('--fault=') || process.env.MOCK_FAULT);
  const yamlText = fs.readFileSync(path.join(__dirname, 'petstore-3.0.yaml'), 'utf-8');
  const document = await new OpenAPIImportService().importAndValidate(yamlText);
  const normalized = new OpenAPINormalizerService().normalize(document) as NormalizedOpenAPIDocument;

  const app = createPetstoreMockApp(normalized, (req) => {
    const headerFault = typeof req.headers['x-mock-fault'] === 'string' ? req.headers['x-mock-fault'] : undefined;
    const queryFault = typeof req.query.fault === 'string' ? req.query.fault : undefined;
    if (headerFault === 'none' || queryFault === 'none') return undefined;
    return findFault(headerFault ?? queryFault) ?? defaultFault;
  });

  app.get('/__faults', (_req, res) => {
    res.json({
      activeDefaultFault: defaultFault?.id ?? null,
      faults: FAULTS.map((fault) => ({ id: fault.id, target: fault.target, description: fault.description })),
    });
  });

  app.listen(port, '127.0.0.1', () => {
    console.log(`Petstore benchmark mock listening at http://127.0.0.1:${port}`);
    console.log(`Default fault: ${defaultFault ? `${defaultFault.id} (${defaultFault.description})` : 'none (clean server)'}`);
    console.log('Override per request with header "x-mock-fault: F1..F11" or query "?fault=F1..F11" (or inspect GET /__faults).');
  });
}

start().catch((error) => {
  console.error(error);
  process.exit(1);
});
