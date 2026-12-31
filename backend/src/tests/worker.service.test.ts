import { WorkerService } from '../services/worker.service';
import { ResultCollectorService } from '../services/result-collector.service';
import { ssrfHttpAgent, ssrfLoopbackHttpAgent } from '../services/ssrf-guard.service';
import { SSRFError } from '../utils/AppError';
import prisma from '../utils/prisma';
import axios, { AxiosError } from 'axios';
import { Job } from 'bullmq';
import { TestExecutionJob } from '@shared/types';

jest.mock('axios');
jest.mock('bullmq');
jest.mock('../utils/prisma', () => ({
  __esModule: true,
  default: {
    testCase: {
      findUnique: jest.fn(),
    },
    testRun: { findUnique: jest.fn() },
  }
}));

describe('WorkerService - Strict Retry Policy', () => {
  let worker: WorkerService;

  beforeEach(() => {
    // Avoid actually starting a BullMQ worker loop in tests
    worker = new WorkerService(false);
    worker['collector'] = { processResult: jest.fn() } as unknown as ResultCollectorService;

    (prisma.testCase.findUnique as jest.Mock).mockResolvedValue({
      id: 'tc-1',
      endpoint: { method: 'get', path: '/users', operationId: 'getUsers', spec: { normalizedContent: { endpoints: [{ method: 'get', path: '/users', responses: [{ statusCode: '200' }] }] } } },
      expectedResponse: { statusCode: '200' },
    });
    (prisma.testRun.findUnique as jest.Mock).mockResolvedValue({ status: 'RUNNING', environmentId: 'env-1', environment: { variables: { BASE_URL: 'http://localhost:8080' } } });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  const createMockJob = (): Job<TestExecutionJob> => ({
    data: { id: 'job-1', testRunId: 'run-1', testCaseId: 'tc-1', payload: {} }
  } as Job<TestExecutionJob>);

  it('Should successfully process a 200 response and NOT throw', async () => {
    (axios as unknown as jest.Mock).mockResolvedValue({
      status: 200,
      data: { success: true },
      headers: {}
    });

    await expect(worker.processJob(createMockJob())).resolves.not.toThrow();
    expect(worker['collector']?.processResult).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 200 }),
      '200',
      expect.anything(),
      expect.objectContaining({ assertions: [] })
    );
    expect(axios).toHaveBeenCalledWith(expect.objectContaining({ maxRedirects: 0 }));
  });

  it('uses the generated Content-Type and serializes cookie parameters', async () => {
    (axios as unknown as jest.Mock).mockResolvedValue({ status: 200, data: {}, headers: {} });
    const job = createMockJob();
    job.data.headers = {
      'Content-Type': 'application/merge-patch+json',
      Cookie: { session: 'a b' },
    };
    await worker.processJob(job);
    expect(axios).toHaveBeenCalledWith(expect.objectContaining({
      headers: {
        'Content-Type': 'application/merge-patch+json',
        Cookie: 'session=a%20b',
      },
    }));
  });

  it('rejects an endpoint path that changes the configured environment host', async () => {
    (prisma.testCase.findUnique as jest.Mock).mockResolvedValue({
      id: 'tc-1', endpoint: { method: 'get', path: '//attacker.example/private', operationId: 'hostOverride', spec: { normalizedContent: { endpoints: [] } } },
      expectedResponse: { statusCode: '200' },
    });
    await expect(worker.processJob(createMockJob())).rejects.toThrow('cannot change the environment host');
    expect(axios).not.toHaveBeenCalled();
  });

  it('Should intercept 4xx/5xx HTTP errors, NOT throw (preventing retry), and log them as failures', async () => {
    const error = Object.assign(new Error('Request failed with status code 400'), { isAxiosError: true, response: {
      status: 400,
      data: { error: 'Bad Request' },
      headers: {}
    } }) as AxiosError<unknown>;

    (axios as unknown as jest.Mock).mockRejectedValue(error);

    // It should NOT throw an error to BullMQ, but silently pass the 400 response to the collector
    await expect(worker.processJob(createMockJob())).resolves.not.toThrow();
    
    expect(worker['collector']?.processResult).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 400, data: { error: 'Bad Request' } }),
      '200',
      expect.anything(),
      expect.objectContaining({ assertions: [] })
    );
  });

  it('Should THROW an Error on ECONNREFUSED (network transient error) to trigger BullMQ retry', async () => {
    const error = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:8080'), { isAxiosError: true, request: {} }) as AxiosError<unknown>;

    (axios as unknown as jest.Mock).mockRejectedValue(error);

    // It MUST throw to ensure BullMQ retries the job
    await expect(worker.processJob(createMockJob())).rejects.toThrow('Transient network failure: connect ECONNREFUSED 127.0.0.1:8080');
    
    // Collector should NOT be called
    expect(worker['collector']?.processResult).not.toHaveBeenCalled();
  });

  it('DEF-17: interpolates {{VAR}} from Environment and injects LOGIN_EMAIL/LOGIN_PASSWORD for VALID login cases', async () => {
    (prisma.testCase.findUnique as jest.Mock).mockResolvedValue({
      id: 'tc-login',
      type: 'VALID',
      endpoint: { method: 'post', path: '/login', operationId: 'fixtureLogin', spec: { normalizedContent: { endpoints: [] } } },
      expectedResponse: { statusCode: '200' },
    });
    (prisma.testRun.findUnique as jest.Mock).mockResolvedValue({
      status: 'RUNNING',
      environmentId: 'env-1',
      environment: {
        variables: {
          BASE_URL: 'http://localhost:8080',
          LOGIN_EMAIL: 'tester@example.test',
          LOGIN_PASSWORD: 'fixture-password',
          CUSTOM_HEADER: 'demo-header',
        },
      },
    });
    (axios as unknown as jest.Mock).mockResolvedValue({ status: 200, data: { accessToken: 'tok' }, headers: {} });
    const job = createMockJob();
    job.data.testCaseId = 'tc-login';
    job.data.payload = { email: 'test@example.com', password: 'test_string_abcd' };
    job.data.headers = { 'X-Custom': '{{CUSTOM_HEADER}}' };

    await worker.processJob(job);

    expect(axios).toHaveBeenCalledWith(expect.objectContaining({
      data: { email: 'tester@example.test', password: 'fixture-password' },
      headers: expect.objectContaining({ 'X-Custom': 'demo-header' }),
    }));
  });

  it('DEF-18: uses guarded ssrfLoopbackHttpAgent when loopback allowed and strict ssrfHttpAgent when disallowed', async () => {
    const prevAllow = process.env.ALLOW_LOOPBACK_TARGETS;
    const prevE2e = process.env.E2E_ALLOW_LOOPBACK_TARGETS;
    try {
      process.env.ALLOW_LOOPBACK_TARGETS = 'false';
      delete process.env.E2E_ALLOW_LOOPBACK_TARGETS;
      (axios as unknown as jest.Mock).mockResolvedValue({ status: 200, data: {}, headers: {} });
      await worker.processJob(createMockJob());
      expect(axios).toHaveBeenLastCalledWith(expect.objectContaining({ httpAgent: ssrfHttpAgent }));

      process.env.ALLOW_LOOPBACK_TARGETS = 'true';
      await worker.processJob(createMockJob());
      expect(axios).toHaveBeenLastCalledWith(expect.objectContaining({ httpAgent: ssrfLoopbackHttpAgent }));
    } finally {
      if (prevAllow === undefined) delete process.env.ALLOW_LOOPBACK_TARGETS; else process.env.ALLOW_LOOPBACK_TARGETS = prevAllow;
      if (prevE2e === undefined) delete process.env.E2E_ALLOW_LOOPBACK_TARGETS; else process.env.E2E_ALLOW_LOOPBACK_TARGETS = prevE2e;
    }
  });

  it('DEF-20: rejects direct private, metadata, and disallowed loopback IP literals before calling axios', async () => {
    const prevAllow = process.env.ALLOW_LOOPBACK_TARGETS;
    const prevE2e = process.env.E2E_ALLOW_LOOPBACK_TARGETS;
    try {
      process.env.ALLOW_LOOPBACK_TARGETS = 'true';
      delete process.env.E2E_ALLOW_LOOPBACK_TARGETS;
      for (const baseUrl of ['http://169.254.169.254', 'http://10.0.0.1:8080', 'http://[::ffff:169.254.169.254]']) {
        (prisma.testRun.findUnique as jest.Mock).mockResolvedValueOnce({ status: 'RUNNING', environmentId: 'env-1', environment: { variables: { BASE_URL: baseUrl } } });
        await expect(worker.processJob(createMockJob())).rejects.toThrow(SSRFError);
      }

      process.env.ALLOW_LOOPBACK_TARGETS = 'false';
      for (const baseUrl of ['http://127.0.0.1:8080', 'http://[::1]:8080']) {
        (prisma.testRun.findUnique as jest.Mock).mockResolvedValueOnce({ status: 'RUNNING', environmentId: 'env-1', environment: { variables: { BASE_URL: baseUrl } } });
        await expect(worker.processJob(createMockJob())).rejects.toThrow(SSRFError);
      }

      expect(axios).not.toHaveBeenCalled();

      // Still permits loopback IP literals when explicitly enabled
      process.env.ALLOW_LOOPBACK_TARGETS = 'true';
      (prisma.testRun.findUnique as jest.Mock).mockResolvedValueOnce({ status: 'RUNNING', environmentId: 'env-1', environment: { variables: { BASE_URL: 'http://[::ffff:127.0.0.1]:8080' } } });
      (axios as unknown as jest.Mock).mockResolvedValueOnce({ status: 200, data: {}, headers: {} });
      await worker.processJob(createMockJob());
      expect(axios).toHaveBeenLastCalledWith(expect.objectContaining({ httpAgent: ssrfLoopbackHttpAgent }));
    } finally {
      if (prevAllow === undefined) delete process.env.ALLOW_LOOPBACK_TARGETS; else process.env.ALLOW_LOOPBACK_TARGETS = prevAllow;
      if (prevE2e === undefined) delete process.env.E2E_ALLOW_LOOPBACK_TARGETS; else process.env.E2E_ALLOW_LOOPBACK_TARGETS = prevE2e;
    }
  });
});
