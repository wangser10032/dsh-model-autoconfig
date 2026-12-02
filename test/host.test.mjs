import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPAT_GATES, capsFromSchema, fallbackCaps, trimProfile, trimProviders } from '../src/host.mjs';
import { HOST_APIS, THINKING_FORMATS } from '../src/levels.mjs';

test('COMPAT_GATES 与宿主 0.2.2 offer 字段集一致', () => {
  assert.equal(COMPAT_GATES['openai-completions'].length, 19);
  assert.ok(COMPAT_GATES['openai-completions'].includes('thinkingTokenBudgetField'));
  assert.ok(COMPAT_GATES['openai-completions'].includes('vllmPriority'));
  assert.deepEqual(COMPAT_GATES['openai-responses'], [
    'supportsDeveloperRole', 'supportsMaxOutputTokens', 'supportsStrictMode', 'supportsLongCacheRetention',
  ]);
  assert.ok(COMPAT_GATES['anthropic-messages'].includes('forceAdaptiveThinking'));
  assert.equal(COMPAT_GATES['anthropic-messages'].length, 7);
});

test('trimProfile schema 模式下仍按协议门控丢掉跨协议 compat 字段，并保留宿主新字段', () => {
  const caps = {
    ...fallbackCaps(),
    source: 'schema',
    compatFields: [
      'thinkingFormat', 'thinkingTokenBudgetField', 'vllmPriority',
      'supportsStrictMode', 'supportsMaxOutputTokens', 'forceAdaptiveThinking',
      'futureHostField',
    ],
  };
  const oc = trimProfile({
    api: 'openai-completions',
    compat: {
      thinkingFormat: 'openai',
      thinkingTokenBudgetField: 'thinking_budget',
      vllmPriority: 1,
      forceAdaptiveThinking: true,
      futureHostField: true,
      bogusField: true,
    },
  }, caps);
  assert.equal(oc.compat.thinkingFormat, 'openai');
  assert.equal(oc.compat.thinkingTokenBudgetField, 'thinking_budget');
  assert.equal(oc.compat.vllmPriority, 1);
  assert.equal(oc.compat.futureHostField, true, '宿主新加的未收录字段在 schema 模式下自动放行');
  assert.equal(oc.compat.forceAdaptiveThinking, undefined, 'anthropic 专属字段不能混入 openai-completions');
  assert.equal(oc.compat.bogusField, undefined);

  const resp = trimProfile({
    api: 'openai-responses',
    compat: { supportsMaxOutputTokens: true, thinkingFormat: 'openai' },
  }, caps);
  assert.equal(resp.compat.supportsMaxOutputTokens, true);
  assert.equal(resp.compat.thinkingFormat, undefined, 'completions 专属字段不能混入 openai-responses');
});

test('trimProfile 按协议丢掉不该出现的 compat 字段', () => {
  const caps = fallbackCaps();
  const oc = trimProfile({
    api: 'openai-completions',
    models: [{ id: 'm', compat: { thinkingFormat: 'openai', forceAdaptiveThinking: true } }],
  }, caps);
  assert.equal(oc.models[0].compat.thinkingFormat, 'openai');
  assert.equal(oc.models[0].compat.forceAdaptiveThinking, undefined);

  const am = trimProfile({
    api: 'anthropic-messages',
    models: [{ id: 'm', compat: { thinkingFormat: 'openai', forceAdaptiveThinking: true } }],
  }, caps);
  assert.equal(am.models[0].compat.thinkingFormat, undefined);
  assert.equal(am.models[0].compat.forceAdaptiveThinking, true);
});

test('trimProfile 按宿主 schema 丢掉未知 thinkingFormat / input', () => {
  const caps = {
    ...fallbackCaps(),
    thinkingFormats: ['openai', 'deepseek'],
    modelFields: ['id', 'name', 'contextWindow', 'maxTokens', 'reasoningEfforts', 'compat'],
    compatFields: ['thinkingFormat', 'supportsReasoningEffort'],
    source: 'schema',
  };
  const r = trimProfile({
    api: 'openai-completions',
    models: [{
      id: 'm',
      input: ['text', 'image'],
      reasoningEfforts: { high: 'high' },
      compat: { thinkingFormat: 'baseten', supportsStore: false, supportsReasoningEffort: true },
    }],
  }, caps);
  assert.equal(r.models[0].input, undefined, '0.0.1-rc.1 没有 input 字段');
  assert.equal(r.models[0].compat.thinkingFormat, undefined, 'baseten 不在旧枚举');
  assert.equal(r.models[0].compat.supportsStore, undefined);
  assert.equal(r.models[0].compat.supportsReasoningEffort, true);
});

test('capsFromSchema 从 Config.toJSON 抽出枚举', async () => {
  const { createRequire } = await import('node:module');
  const { pathToFileURL } = await import('node:url');
  const { join } = await import('node:path');
  const { homedir } = await import('node:os');
  const roots = [
    join(homedir(), '.dsh', 'profiles', 'web', 'package.json'),
    process.env.APPDATA && join(process.env.APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
    join(homedir(), 'AppData', 'Roaming', 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
  ].filter(Boolean);
  let resolved;
  for (const r of roots) {
    try { resolved = createRequire(r).resolve('@deepseek-ai/dsh-llm-pi-ai'); break; } catch { /* next */ }
  }
  const { Config } = await import(resolved ? pathToFileURL(resolved).href : '@deepseek-ai/dsh-llm-pi-ai');
  const caps = capsFromSchema(Config.toJSON());
  assert.deepEqual(caps.apis, [...HOST_APIS]);
  assert.deepEqual(caps.thinkingFormats, [...THINKING_FORMATS]);
  assert.ok(caps.compatFields.includes('thinkingFormat'));
  assert.ok(caps.modelFields.includes('input'));
});

test('trimProviders 非法 api 收敛到 openai-completions', () => {
  const r = trimProviders({
    g: { api: 'google-generative-ai', models: [{ id: 'm' }] },
  }, fallbackCaps());
  assert.equal(r.g.api, 'openai-completions');
});
