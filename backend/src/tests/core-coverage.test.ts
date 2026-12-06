import crypto from 'crypto';
import prisma from '../utils/prisma';
import { redisClient } from '../services/redis.service';
import { MaintenanceService, retentionPolicy } from '../services/maintenance.service';
import { TestScheduleService } from '../services/test-schedule.service';
import { ScheduleRunnerService } from '../services/schedule-runner.service';
import { ResultCollectorService } from '../services/result-collector.service';
import { EnvironmentService } from '../services/environment.service';
import { SpecVersionService } from '../services/spec-diff.service';
import { RiskAnalyzerService } from '../services/risk-analyzer.service';
import { CryptoService } from '../services/crypto.service';
import { executeRun } from '../controllers/test-run.controller';
import { TestResultStatus, WorkspaceRole } from '@shared/types';

jest.mock('../utils/prisma', () => ({
  __esModule: true,
  default: {
    workspaceMember: { findUnique: jest.fn() },
    project: { findUnique: jest.fn() },
    environment: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    openAPISpec: { findFirst: jest.fn(), findMany: jest.fn(), groupBy: jest.fn(), count: jest.fn(), delete: jest.fn() },
    specVersion: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn() },
    testCase: { count: jest.fn() },
    testRun: { findMany: jest.fn(), findFirst: jest.fn(), count: jest.fn(), update: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn(), groupBy: jest.fn() },
    testResult: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), count: jest.fn() },
    testRunEvent: { count: jest.fn(), deleteMany: jest.fn() },
    testSchedule: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), updateMany: jest.fn(), delete: jest.fn() },
    auditLog: { deleteMany: jest.fn() },
    passwordResetOtp: { deleteMany: jest.fn() },
  },
}));

jest.mock('../services/redis.service', () => ({
  redisClient: { saveContext: jest.fn().mockResolvedValue(undefined) },
}));

const recordResultAndAdvance = jest.fn().mockResolvedValue(undefined);
jest.mock('../services/test-run-execution.service', () => ({
  TestRunExecutionService: jest.fn().mockImplementation(() => ({ recordResultAndAdvance })),
}));

jest.mock('../controllers/test-run.controller', () => ({
  executeRun: jest.fn(),
}));

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const mockFn = (model: string, name: string): jest.Mock => db[model][name];

describe('CryptoService & EnvironmentService', () => {
  const validKey = crypto.randomBytes(32).toString('base64');

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = validKey;
    jest.clearAllMocks();
  });

  it('encrypts/decrypts and rejects tampered ciphertext or invalid key length', () => {
    const svc = new CryptoService();
    const cipher = svc.encrypt('secret-token');
    expect(svc.decrypt(cipher)).toBe('secret-token');
    expect(() => svc.decrypt('bad-format')).toThrow(/decrypt/i);
    expect(() => svc.decrypt(`${cipher.slice(0, -2)}AA`)).toThrow(/decrypt/i);

    const prevKey = process.env.ENCRYPTION_KEY;
    process.env.ENCRYPTION_KEY = 'short';
    expect(() => new CryptoService()).toThrow(/32 bytes/);
    delete process.env.ENCRYPTION_KEY;
    expect(() => new CryptoService()).toThrow(/ENCRYPTION_KEY/);
    process.env.ENCRYPTION_KEY = prevKey;
  });

  it('creates, lists, updates preserving masked secrets, and deletes environments', async () => {
    const svc = new EnvironmentService();
    mockFn('project', 'findUnique').mockResolvedValue({ id: 'p1', workspaceId: 'w1' });
    mockFn('workspaceMember', 'findUnique').mockResolvedValue({ role: WorkspaceRole.OWNER, status: 'ACTIVE' });
    mockFn('environment', 'create').mockImplementation(async (args: { data: { name: string; projectId: string; variables: Record<string, string> } }) => ({
      id: 'env1',
      ...args.data,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));

    const created = await svc.create('u1', 'p1', 'Staging', { BASE_URL: 'https://api.example.com/', API_TOKEN: 'my-secret' });
    expect(created.variables).toEqual({ BASE_URL: 'https://api.example.com', API_TOKEN: '********' });

    await expect(svc.create('u1', 'p1', 'Bad', { BASE_URL: 'https://user:pass@api.example.com' })).rejects.toThrow(/BASE_URL/);

    mockFn('environment', 'findMany').mockResolvedValue([{ id: 'env1', projectId: 'p1', name: 'Staging', variables: { BASE_URL: 'https://api.example.com', API_TOKEN: 'enc:abc' }, createdAt: new Date(), updatedAt: new Date() }]);
    const list = await svc.list('u1', 'p1');
    expect(list[0].variables.API_TOKEN).toBe('********');

    mockFn('environment', 'findUnique').mockResolvedValue({
      id: 'env1',
      projectId: 'p1',
      name: 'Staging',
      variables: { BASE_URL: 'https://api.example.com', API_TOKEN: 'enc:existing' },
      project: { workspaceId: 'w1' },
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    mockFn('environment', 'update').mockImplementation(async (args: { data: { name?: string; variables?: Record<string, string> } }) => ({
      id: 'env1',
      projectId: 'p1',
      name: args.data.name ?? 'Staging',
      variables: args.data.variables ?? {},
      createdAt: new Date(),
      updatedAt: new Date(),
    }));

    const updated = await svc.update('u1', 'env1', { name: 'Prod', variables: { BASE_URL: 'https://prod.example.com', API_TOKEN: '********', NEW_VAR: 'val' } });
    expect(mockFn('environment', 'update')).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        variables: expect.objectContaining({ API_TOKEN: 'enc:existing', BASE_URL: 'https://prod.example.com' }),
      }),
    }));
    expect(updated.variables.API_TOKEN).toBe('********');

    mockFn('environment', 'delete').mockResolvedValue({});
    await svc.delete('u1', 'env1');
    expect(mockFn('environment', 'delete')).toHaveBeenCalledWith({ where: { id: 'env1' } });
  });
});

describe('TestScheduleService & ScheduleRunnerService', () => {
  beforeEach(() => jest.clearAllMocks());

  it('validates schedule creation, updates, re-arming, frequency limits, and deletes', async () => {
    const svc = new TestScheduleService();
    mockFn('environment', 'findFirst').mockResolvedValue({ id: 'env-1' });
    mockFn('testSchedule', 'create').mockImplementation(async (args: { data: Record<string, unknown> }) => ({
      id: 'sch-1',
      ...args.data,
      lastRunAt: null,
      lastRunId: null,
      lastError: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      environment: { name: 'Dev' },
    }));

    const created = await svc.create('proj-1', { name: 'Daily smoke', environmentId: 'env-1', interval: 'DAILY', time: '09:15' }, 'user-1');
    expect(created.cron).toBe('15 9 * * *');
    expect(created.environmentName).toBe('Dev');

    await expect(svc.create('proj-1', { environmentId: 'env-1', interval: 'CUSTOM', cron: '* * * * *' }, 'user-1')).rejects.toThrow(/5 phút/);
    await expect(svc.create('proj-1', { environmentId: 'env-1', interval: 'ONCE', runAt: 'invalid-date' }, 'user-1')).rejects.toThrow(/không hợp lệ/);

    const currentRow = {
      id: 'sch-1',
      projectId: 'proj-1',
      name: 'Daily smoke',
      environmentId: 'env-1',
      testCaseIds: null,
      interval: 'DAILY',
      cron: '15 9 * * *',
      enabled: false,
      createdBy: 'user-1',
      lastRunAt: null,
      nextRunAt: null,
      lastRunId: 'run-1',
      lastError: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      environment: { name: 'Dev' },
    };
    mockFn('testSchedule', 'findUnique').mockResolvedValue(currentRow);
    mockFn('testSchedule', 'findMany').mockResolvedValue([currentRow]);
    mockFn('testRun', 'findMany').mockResolvedValue([{ id: 'run-1', status: 'COMPLETED' }]);
    mockFn('testSchedule', 'update').mockResolvedValue(currentRow);

    const listed = await svc.listByProject('proj-1');
    expect(listed[0].lastRunStatus).toBe('COMPLETED');

    await svc.update('sch-1', { enabled: true });
    expect(mockFn('testSchedule', 'update')).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ enabled: true, nextRunAt: expect.any(Date) }),
    }));

    await svc.recordRun('sch-1', { runId: 'run-2' });
    mockFn('testSchedule', 'delete').mockResolvedValue({});
    await svc.delete('sch-1');
  });

  it('triggers due schedules atomically and handles trigger failures', async () => {
    const runner = new ScheduleRunnerService();
    mockFn('testSchedule', 'findUnique').mockResolvedValueOnce(null);
    expect(await runner.trigger('missing')).toEqual({ error: 'Schedule not found' });

    mockFn('testSchedule', 'findMany').mockResolvedValue([
      { id: 's-once', interval: 'ONCE', cron: null, nextRunAt: new Date(Date.now() - 1000) },
      { id: 's-daily', interval: 'DAILY', cron: '0 8 * * *', nextRunAt: new Date(Date.now() - 1000) },
    ]);
    mockFn('testSchedule', 'updateMany').mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    mockFn('testSchedule', 'findUnique').mockResolvedValue({
      id: 's-once',
      projectId: 'p1',
      environmentId: 'e1',
      testCaseIds: ['tc1'],
      createdBy: 'u1',
    });
    (executeRun as jest.Mock).mockResolvedValueOnce({ runId: 'r-new' });
    mockFn('testSchedule', 'update').mockResolvedValue({});

    await runner.checkSchedules();
    expect(executeRun).toHaveBeenCalledWith('p1', 'e1', ['tc1'], 'u1', 'SCHEDULED');

    mockFn('testSchedule', 'findUnique').mockResolvedValueOnce({ id: 's-fail', projectId: 'p1', environmentId: 'e1', testCaseIds: null, createdBy: 'u1' });
    (executeRun as jest.Mock).mockRejectedValueOnce(new Error('Spec missing'));
    const failedOutcome = await runner.trigger('s-fail');
    expect(failedOutcome.error).toBe('Spec missing');
  });
});

describe('MaintenanceService', () => {
  beforeEach(() => jest.clearAllMocks());

  it('computes retention usage and cleans up expired runs, events, logs, otps and specs', async () => {
    const svc = new MaintenanceService();
    mockFn('testRun', 'count').mockResolvedValueOnce(25).mockResolvedValueOnce(8);
    mockFn('testResult', 'count').mockResolvedValue(100);
    mockFn('testRunEvent', 'count').mockResolvedValue(200);
    mockFn('testRun', 'findFirst').mockResolvedValue({ createdAt: new Date('2026-01-01T00:00:00Z') });

    const usage = await svc.projectUsage('p1');
    expect(usage.eligibleRuns).toBe(5);

    mockFn('testRun', 'groupBy').mockResolvedValue([{ projectId: 'p1' }]);
    mockFn('testRun', 'findMany')
      .mockResolvedValueOnce([{ id: 'keep-1' }])
      .mockResolvedValueOnce([{ id: 'old-1' }, { id: 'old-2' }]);
    mockFn('testSchedule', 'findMany').mockResolvedValue([{ lastRunId: 'keep-2' }]);
    mockFn('testRun', 'deleteMany').mockResolvedValue({ count: 2 });
    mockFn('testRunEvent', 'deleteMany').mockResolvedValue({ count: 3 });
    mockFn('auditLog', 'deleteMany').mockResolvedValue({ count: 1 });
    mockFn('passwordResetOtp', 'deleteMany').mockResolvedValue({ count: 4 });
    mockFn('openAPISpec', 'groupBy').mockResolvedValue([{ projectId: 'p1', _count: { _all: 2 } }]);
    mockFn('openAPISpec', 'findMany').mockResolvedValue([{ id: 'spec-new' }, { id: 'spec-old' }]);
    mockFn('testResult', 'count').mockResolvedValueOnce(0);
    mockFn('openAPISpec', 'delete').mockResolvedValue({});
    mockFn('testRun', 'updateMany').mockResolvedValue({ count: 1 });

    const report = await svc.runCleanup({ ...retentionPolicy(), runRetentionDays: 30, keepRunsPerProject: 1 });
    expect(report).toMatchObject({
      deletedRuns: 2,
      deletedEvents: 3,
      deletedAuditLogs: 1,
      deletedOtps: 4,
      deletedSpecs: 1,
    });
    expect(await svc.cleanupProject('p1', { ...retentionPolicy(), runRetentionDays: 0 })).toEqual({ deletedRuns: 0 });
  });
});

describe('ResultCollectorService', () => {
  beforeEach(() => jest.clearAllMocks());

  it('persists single and data-driven results, saves redis context, and signals orchestrator', async () => {
    const collector = new ResultCollectorService();
    const job = {
      id: 'job-1',
      testRunId: 'run-1',
      testCaseId: 'tc-1',
      endpointId: 'ep-1',
      contextNodeId: 'createUser',
      levelIndex: 0,
      status: 'PENDING' as const,
      payload: { name: 'Alice' },
    };
    const responses = [{ statusCode: '201', content: { 'application/json': { schema: { type: 'object', required: ['id'], properties: { id: { type: 'number' } } } } } }];

    mockFn('testResult', 'findFirst').mockResolvedValueOnce({ id: 'existing' });
    await collector.processResult(job, { status: 201, data: { id: 1 }, headers: { 'content-type': 'application/json' }, executionTimeMs: 12 }, '201', responses);
    expect(mockFn('testResult', 'create')).not.toHaveBeenCalled();

    mockFn('testResult', 'findFirst').mockResolvedValueOnce(null);
    mockFn('testResult', 'create').mockResolvedValue({});
    mockFn('testRun', 'update').mockResolvedValue({});

    await collector.processResult(
      job,
      { status: 201, data: { id: 1 }, headers: { 'content-type': 'application/json' }, executionTimeMs: 15 },
      '201',
      responses,
      { assertions: [{ expression: 'body.id == 1' }] },
    );
    expect(mockFn('testResult', 'create')).toHaveBeenCalled();
    expect(redisClient.saveContext).toHaveBeenCalledTimes(2);
    expect(recordResultAndAdvance).toHaveBeenCalledWith(job, 'PASSED');

    mockFn('testResult', 'findFirst').mockResolvedValueOnce(null);
    const largeText = 'x'.repeat(2500);
    await collector.processResult(
      job,
      { status: 400, data: { error: 'bad' }, headers: {}, executionTimeMs: 10 },
      '400',
      responses,
      {
        datasetId: 'ds-1',
        iterations: [
          {
            index: 0,
            row: { id: 1 },
            request: { payload: { a: 1 } },
            response: { status: 201, data: largeText, headers: { 'content-type': 'application/json' }, executionTimeMs: 10 },
            evaluation: { passed: true, validationErrors: [], assertionResults: [] },
          },
          {
            index: 1,
            row: { id: 2 },
            request: { payload: { a: 2 } },
            response: { status: 500, data: { fail: true }, headers: { 'content-type': 'application/json' }, executionTimeMs: 20 },
            evaluation: { passed: false, validationErrors: ['Unexpected 500'], assertionResults: [] },
          },
        ],
      },
    );
    expect(recordResultAndAdvance).toHaveBeenLastCalledWith(job, TestResultStatus.FAILED);
  });
});

describe('SpecVersionService & RiskAnalyzerService', () => {
  beforeEach(() => jest.clearAllMocks());

  it('records, backfills, lists and diffs spec versions', async () => {
    const svc = new SpecVersionService();
    const doc = { info: { title: 'API', version: '1.0' }, endpoints: [{ method: 'get', path: '/items', parameters: [], responses: [{ statusCode: '200' }] }] };
    mockFn('specVersion', 'findFirst').mockResolvedValueOnce(null);
    mockFn('specVersion', 'create').mockResolvedValue({});
    await svc.record('p1', { openapiVersion: '3.0.3', normalized: doc, createdBy: 'u1' });
    expect(mockFn('specVersion', 'create')).toHaveBeenCalled();

    mockFn('specVersion', 'count').mockResolvedValueOnce(0);
    mockFn('openAPISpec', 'findFirst').mockResolvedValueOnce({ version: '3.0.3', normalizedContent: doc, createdAt: new Date() });
    mockFn('specVersion', 'findMany').mockResolvedValueOnce([
      { id: 'v2', projectId: 'p1', openapiVersion: '3.0.3', apiVersion: '1.1', title: 'API', endpointCount: 1, contentHash: 'h2', createdBy: 'u1', createdAt: new Date() },
      { id: 'v1', projectId: 'p1', openapiVersion: '3.0.3', apiVersion: '1.0', title: 'API', endpointCount: 1, contentHash: 'h1', createdBy: 'u1', createdAt: new Date() },
    ]);
    mockFn('openAPISpec', 'count').mockResolvedValueOnce(1);
    const versions = await svc.list('p1');
    expect(versions).toHaveLength(2);
    expect(versions[0].isCurrent).toBe(true);

    mockFn('specVersion', 'count').mockResolvedValue(2);
    mockFn('specVersion', 'findMany')
      .mockResolvedValueOnce([
        { id: 'v2', projectId: 'p1', openapiVersion: '3.0.3', apiVersion: '1.1', title: 'API', endpointCount: 1, contentHash: 'h2', createdBy: 'u1', createdAt: new Date() },
        { id: 'v1', projectId: 'p1', openapiVersion: '3.0.3', apiVersion: '1.0', title: 'API', endpointCount: 1, contentHash: 'h1', createdBy: 'u1', createdAt: new Date() },
      ])
      .mockResolvedValueOnce([
        { id: 'v1', normalizedContent: doc },
        { id: 'v2', normalizedContent: { ...doc, endpoints: [] } },
      ]);
    mockFn('openAPISpec', 'count').mockResolvedValue(1);
    const diff = await svc.diff('p1', 'v1', 'v2');
    expect(diff.summary.removedEndpoints).toBe(1);

    mockFn('specVersion', 'findMany').mockResolvedValueOnce([
      { id: 'v2', projectId: 'p1', openapiVersion: '3.0.3', apiVersion: '1.1', title: 'API', endpointCount: 1, contentHash: 'h2', createdBy: 'u1', createdAt: new Date() },
      { id: 'v1', projectId: 'p1', openapiVersion: '3.0.3', apiVersion: '1.0', title: 'API', endpointCount: 1, contentHash: 'h1', createdBy: 'u1', createdAt: new Date() },
    ]);
    await expect(svc.diff('p1', 'v1', 'missing')).rejects.toThrow(/Không tìm thấy phiên bản/);
  });

  it('scores high risk endpoints with DELETE, unprotected auth, PII and nested objects', () => {
    const analyzer = new RiskAnalyzerService();
    const result = analyzer.analyzeRiskWithDetails({
      path: '/users/{id}',
      method: 'delete',
      parameters: [{ name: 'email', in: 'query', required: true, schema: { type: 'string' } }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: { a: { type: 'object', properties: { b: { type: 'object', properties: { c: { type: 'string' } } } } } },
            },
          },
        },
      },
      responses: [{ statusCode: '200', content: { 'application/json': { schema: { type: 'array', items: { type: 'string' } } } } }],
    }, false);
    expect(result.level).toBe('HIGH');
    expect(result.score).toBe(100);
  });
});
