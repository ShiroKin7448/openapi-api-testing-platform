import http from 'http';
import crypto from 'crypto';
import { AddressInfo } from 'net';
import jwt from 'jsonwebtoken';
import prisma from '../utils/prisma';
import { WorkspaceRole } from '@shared/types';

jest.mock('../services/queue-adapter.service', () => ({
  QueueAdapterService: jest.fn().mockImplementation(() => ({ enqueueBatch: jest.fn().mockResolvedValue(undefined) })),
}));

jest.mock('../services/orchestrator.service', () => ({
  OrchestratorService: jest.fn().mockImplementation(() => ({
    startRun: jest.fn().mockResolvedValue([{ id: 'j1', testRunId: 'r1', testCaseId: 'tc1', endpointId: 'ep1', levelIndex: 0, status: 'PENDING', payload: {} }]),
    prepareLevelJobs: jest.fn().mockResolvedValue([]),
  })),
}));

jest.mock('../services/notification.service', () => {
  const actual = jest.requireActual('../services/notification.service');
  return {
    ...actual,
    notificationService: { sendTest: jest.fn().mockResolvedValue({ ok: true }) },
  };
});

jest.mock('../utils/prisma', () => ({
  __esModule: true,
  default: {
    workspaceMember: { findUnique: jest.fn() },
    project: { findUnique: jest.fn() },
    projectApiToken: { create: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    notificationChannel: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    testDataset: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    specVersion: { findMany: jest.fn(), findFirst: jest.fn(), count: jest.fn(), create: jest.fn() },
    openAPISpec: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    environment: { findFirst: jest.fn() },
    testCase: { findMany: jest.fn(), count: jest.fn() },
    testRun: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), updateMany: jest.fn(), count: jest.fn(), findFirst: jest.fn(), deleteMany: jest.fn(), groupBy: jest.fn() },
    testResult: { findMany: jest.fn(), count: jest.fn() },
    testRunEvent: { create: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    testSchedule: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    auditLog: { create: jest.fn() },
  },
}));

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const mockFn = (model: string, name: string): jest.Mock => db[model][name];

const secret = crypto.randomBytes(32).toString('hex');
const projectId = '11111111-1111-4111-8111-111111111111';
const otherProjectId = '22222222-2222-4222-8222-222222222222';
const userId = '33333333-3333-4333-8333-333333333333';
const workspaceId = '44444444-4444-4444-8444-444444444444';
const envId = '55555555-5555-4555-8555-555555555555';
const runAId = '66666666-6666-4666-8666-666666666661';
const runBId = '66666666-6666-4666-8666-666666666662';
const datasetId = '77777777-7777-4777-8777-777777777777';
const channelId = '88888888-8888-4888-8888-888888888888';
const tokenId = '99999999-9999-4999-8999-999999999999';
const scheduleId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const verAId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const verBId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';

let server: http.Server;
let baseUrl: string;
let userToken: string;

async function req(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${baseUrl}${path}`, init);
}

beforeAll(async () => {
  process.env.JWT_SECRET = secret;
  process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
  userToken = jwt.sign({ id: userId, email: 'owner@example.test' }, secret, { expiresIn: '1h' });
  const { default: app } = await import('../app');
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

beforeEach(() => {
  jest.clearAllMocks();
  mockFn('project', 'findUnique').mockResolvedValue({ id: projectId, workspaceId });
  mockFn('workspaceMember', 'findUnique').mockResolvedValue({ role: WorkspaceRole.OWNER, status: 'ACTIVE' });
  mockFn('auditLog', 'create').mockResolvedValue({});
});

describe('v2 REST APIs: CI, Reports, Tokens, Notifications, Datasets, Schedules, Versions & Maintenance', () => {
  it('enforces requireApiToken and executes CI trigger/status/export flows', async () => {
    const missing = await req(`/api/ci/projects/${projectId}/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(missing.status).toBe(401);

    mockFn('projectApiToken', 'findUnique').mockResolvedValueOnce(null);
    const invalid = await req(`/api/ci/projects/${projectId}/runs`, {
      method: 'POST',
      headers: { Authorization: 'Bearer pat_invalid', 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(invalid.status).toBe(401);

    mockFn('projectApiToken', 'findUnique').mockResolvedValue({ id: tokenId, projectId, createdBy: userId, revokedAt: null });
    mockFn('projectApiToken', 'update').mockResolvedValue({});
    const mismatch = await req(`/api/ci/projects/${otherProjectId}/runs`, {
      method: 'POST',
      headers: { Authorization: 'Bearer pat_valid', 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(mismatch.status).toBe(403);

    mockFn('environment', 'findFirst').mockResolvedValue({ id: envId });
    mockFn('testRun', 'updateMany').mockResolvedValue({ count: 0 });
    mockFn('openAPISpec', 'findFirst').mockResolvedValue({ id: 'spec-1', endpoints: [{ id: 'ep1', path: '/users', method: 'GET', operationId: 'getUsers' }] });
    mockFn('testCase', 'findMany').mockResolvedValue([{ id: 'tc1', endpointId: 'ep1', name: 'Valid', type: 'VALID', enabled: true, requestBody: null, pathParams: null, queryParams: null, headers: null, expectedResponse: { statusCode: '200' } }]);
    mockFn('testRun', 'create').mockResolvedValue({ id: runAId, projectId, environmentId: envId, status: 'CREATED', totalTests: 1, currentLevel: 0, startTime: null, endTime: null, createdAt: new Date(), updatedAt: new Date(), executionPlan: null, failureReason: null });
    mockFn('testRun', 'update').mockResolvedValue({ id: runAId, status: 'RUNNING' });
    mockFn('testRun', 'findUnique').mockResolvedValue({ id: runAId, projectId, status: 'COMPLETED' });
    mockFn('testRunEvent', 'create').mockResolvedValue({ sequence: 1n, name: 'run.started', createdAt: new Date() });

    const triggered = await req(`/api/ci/projects/${projectId}/runs`, {
      method: 'POST',
      headers: { Authorization: 'Bearer pat_valid', 'Content-Type': 'application/json' },
      body: JSON.stringify({ environmentId: envId }),
    });
    expect(triggered.status).toBe(201);

    mockFn('testRun', 'findUnique').mockResolvedValue({
      id: runAId,
      projectId,
      status: 'COMPLETED',
      triggerType: 'CI',
      createdAt: new Date(),
      startTime: new Date(),
      endTime: new Date(),
      durationMs: 25,
      failureReason: null,
      totalTests: 1,
      project: { id: projectId, name: 'Demo', workspaceId },
      environment: { id: envId, name: 'Dev', variables: { BASE_URL: 'https://api.example.com' } },
      testResults: [{
        id: 'res1', testCaseId: 'tc1', status: 'PASSED', executionTimeMs: 25, levelIndex: 0,
        actualResponse: { status: 200, body: { ok: true }, validationErrors: [], assertionResults: [] },
        testCase: { id: 'tc1', name: 'Valid', type: 'VALID', expectedResponse: { statusCode: '200' }, endpoint: { method: 'GET', path: '/users' } },
      }],
    });

    const statusRes = await req(`/api/ci/test-runs/${runAId}`, { headers: { Authorization: 'Bearer pat_valid' } });
    expect(statusRes.status).toBe(200);
    expect((await statusRes.json() as { data: { passed: boolean } }).data.passed).toBe(true);

    const junitRes = await req(`/api/ci/test-runs/${runAId}/export?format=junit`, { headers: { Authorization: 'Bearer pat_valid' } });
    expect(junitRes.status).toBe(200);
    expect(await junitRes.text()).toContain('<testsuites');

    const htmlRes = await req(`/api/test-runs/${runAId}/export?format=html&inline=true`, { headers: { Authorization: `Bearer ${userToken}` } });
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toContain('<!doctype html>');
  });

  it('compares runs and rejects same-run comparison', async () => {
    const authHeaders = { Authorization: `Bearer ${userToken}` };
    const sameRes = await req(`/api/projects/${projectId}/test-runs/compare?base=${runAId}&head=${runAId}`, { headers: authHeaders });
    expect(sameRes.status).toBe(400);

    mockFn('testRun', 'findMany').mockResolvedValue([{ id: runAId, projectId }, { id: runBId, projectId }]);
    const runTemplate = (id: string, ms: number) => ({
      id, projectId, status: 'COMPLETED', triggerType: 'MANUAL', createdAt: new Date(), startTime: new Date(), endTime: new Date(), durationMs: ms, failureReason: null, totalTests: 1,
      project: { id: projectId, name: 'Demo' }, environment: { id: envId, name: 'Dev', variables: { BASE_URL: 'https://api.example.com' } },
      testResults: [{ id: `res-${id}`, testCaseId: 'tc1', status: 'PASSED', executionTimeMs: ms, levelIndex: 0, actualResponse: { status: 200 }, testCase: { id: 'tc1', name: 'Valid', type: 'VALID', expectedResponse: { statusCode: '200' }, endpoint: { method: 'GET', path: '/users' } } }],
    });
    mockFn('testRun', 'findUnique').mockResolvedValueOnce(runTemplate(runAId, 100)).mockResolvedValueOnce(runTemplate(runBId, 150));

    const cmpRes = await req(`/api/projects/${projectId}/test-runs/compare?base=${runAId}&head=${runBId}`, { headers: authHeaders });
    expect(cmpRes.status).toBe(200);
  });

  it('handles tokens, notification channels, datasets, schedules, spec versions and maintenance routes', async () => {
    const headers = { Authorization: `Bearer ${userToken}`, 'Content-Type': 'application/json' };

    // Tokens
    mockFn('projectApiToken', 'create').mockResolvedValue({ id: tokenId, projectId, name: 'CI', tokenPrefix: 'pat_1234', createdBy: userId, createdAt: new Date(), lastUsedAt: null, revokedAt: null });
    mockFn('projectApiToken', 'findMany').mockResolvedValue([{ id: tokenId, projectId, name: 'CI', tokenPrefix: 'pat_1234', createdBy: userId, createdAt: new Date(), lastUsedAt: null, revokedAt: null }]);
    mockFn('projectApiToken', 'findFirst').mockResolvedValue({ id: tokenId, projectId, revokedAt: null });
    mockFn('projectApiToken', 'update').mockResolvedValue({});
    expect((await req(`/api/projects/${projectId}/api-tokens`, { method: 'POST', headers, body: JSON.stringify({ name: 'CI' }) })).status).toBe(201);
    expect((await req(`/api/projects/${projectId}/api-tokens`, { headers })).status).toBe(200);
    expect((await req(`/api/projects/${projectId}/api-tokens/${tokenId}`, { method: 'DELETE', headers })).status).toBe(204);

    // Notification channels
    mockFn('notificationChannel', 'findMany').mockResolvedValue([]);
    mockFn('notificationChannel', 'create').mockResolvedValue({ id: channelId, projectId, type: 'DISCORD', name: 'Alerts', targetHint: 'discord.com/...', events: ['ALL_RUNS'], enabled: true, lastStatus: null, lastError: null, lastSentAt: null, createdAt: new Date() });
    mockFn('notificationChannel', 'findFirst').mockResolvedValue({ id: channelId, projectId });
    mockFn('notificationChannel', 'update').mockResolvedValue({ id: channelId, projectId, type: 'DISCORD', name: 'Alerts 2', targetHint: 'discord.com/...', events: ['ALL_RUNS'], enabled: true, lastStatus: null, lastError: null, lastSentAt: null, createdAt: new Date() });
    mockFn('notificationChannel', 'delete').mockResolvedValue({});

    expect((await req(`/api/projects/${projectId}/notification-channels`, { headers })).status).toBe(200);
    expect((await req(`/api/projects/${projectId}/notification-channels`, {
      method: 'POST', headers, body: JSON.stringify({ type: 'DISCORD', name: 'Alerts', webhookUrl: 'https://discord.com/api/webhooks/1/abc', events: ['ALL_RUNS'] }),
    })).status).toBe(201);
    expect((await req(`/api/projects/${projectId}/notification-channels/${channelId}`, { method: 'PATCH', headers, body: JSON.stringify({ name: 'Alerts 2' }) })).status).toBe(200);
    expect((await req(`/api/projects/${projectId}/notification-channels/${channelId}/test`, { method: 'POST', headers })).status).toBe(200);
    expect((await req(`/api/projects/${projectId}/notification-channels/${channelId}`, { method: 'DELETE', headers })).status).toBe(204);

    // Datasets
    const dsRow = { id: datasetId, projectId, name: 'Users', format: 'csv', columns: ['email'], rows: [{ email: 'a@x.com' }], rowCount: 1, createdBy: userId, createdAt: new Date(), updatedAt: new Date(), _count: { testCases: 0 } };
    mockFn('testDataset', 'findMany').mockResolvedValue([dsRow]);
    mockFn('testDataset', 'create').mockResolvedValue(dsRow);
    mockFn('testDataset', 'findUnique').mockResolvedValue(dsRow);
    mockFn('testDataset', 'delete').mockResolvedValue(dsRow);
    expect((await req(`/api/projects/${projectId}/datasets`, { headers })).status).toBe(200);
    expect((await req(`/api/projects/${projectId}/datasets`, { method: 'POST', headers, body: JSON.stringify({ name: 'Users', format: 'csv', content: 'email\na@x.com' }) })).status).toBe(201);
    expect((await req(`/api/datasets/${datasetId}`, { headers })).status).toBe(200);
    expect((await req(`/api/datasets/${datasetId}`, { method: 'DELETE', headers })).status).toBe(200);

    // Schedules
    const schRow = { id: scheduleId, projectId, name: 'Nightly', environmentId: envId, testCaseIds: null, interval: 'DAILY', cron: '0 8 * * *', enabled: true, createdBy: userId, lastRunAt: null, nextRunAt: new Date(), lastRunId: null, lastError: null, createdAt: new Date(), updatedAt: new Date(), environment: { name: 'Dev' } };
    mockFn('environment', 'findFirst').mockResolvedValue({ id: envId });
    mockFn('testSchedule', 'create').mockResolvedValue(schRow);
    mockFn('testSchedule', 'findMany').mockResolvedValue([schRow]);
    mockFn('testSchedule', 'findUnique').mockResolvedValue(schRow);
    mockFn('testSchedule', 'update').mockResolvedValue(schRow);
    mockFn('testSchedule', 'delete').mockResolvedValue(schRow);
    expect((await req(`/api/projects/${projectId}/schedules`, { method: 'POST', headers, body: JSON.stringify({ environmentId: envId, interval: 'DAILY', time: '08:00' }) })).status).toBe(201);
    expect((await req(`/api/projects/${projectId}/schedules`, { headers })).status).toBe(200);
    expect((await req(`/api/schedules/${scheduleId}`, { method: 'PATCH', headers, body: JSON.stringify({ enabled: false }) })).status).toBe(200);
    expect((await req(`/api/schedules/${scheduleId}`, { method: 'DELETE', headers })).status).toBe(200);

    // Spec versions & Maintenance
    const doc = { info: { title: 'Shop', version: '1.0' }, endpoints: [] };
    mockFn('specVersion', 'count').mockResolvedValue(2);
    mockFn('openAPISpec', 'count').mockResolvedValue(1);
    mockFn('specVersion', 'findMany').mockResolvedValue([
      { id: verBId, projectId, openapiVersion: '3.0.3', apiVersion: '1.1', title: 'Shop', endpointCount: 0, contentHash: 'b', createdBy: userId, createdAt: new Date(), normalizedContent: doc },
      { id: verAId, projectId, openapiVersion: '3.0.3', apiVersion: '1.0', title: 'Shop', endpointCount: 0, contentHash: 'a', createdBy: userId, createdAt: new Date(), normalizedContent: doc },
    ]);
    expect((await req(`/api/projects/${projectId}/spec-versions`, { headers })).status).toBe(200);
    expect((await req(`/api/projects/${projectId}/spec-versions/diff?base=${verAId}&head=${verBId}`, { headers })).status).toBe(200);

    mockFn('testRun', 'count').mockResolvedValue(0);
    mockFn('testResult', 'count').mockResolvedValue(0);
    mockFn('testRunEvent', 'count').mockResolvedValue(0);
    mockFn('testRun', 'findFirst').mockResolvedValue(null);
    mockFn('testRun', 'findMany').mockResolvedValue([]);
    mockFn('testRun', 'groupBy').mockResolvedValue([]);
    mockFn('testSchedule', 'findMany').mockResolvedValue([]);
    expect((await req(`/api/projects/${projectId}/maintenance`, { headers })).status).toBe(200);
    expect((await req(`/api/projects/${projectId}/maintenance/cleanup`, { method: 'POST', headers })).status).toBe(200);
  });
});
