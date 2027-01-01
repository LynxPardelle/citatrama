import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stageForBranch,validateEnvironments} from './check-config.mjs';
const baseline=JSON.parse(await readFile(new URL('../infra/environments.json',import.meta.url),'utf8'));
test('only environment branches map to deployment stages',()=>{
 assert.equal(stageForBranch('main'),'production');assert.equal(stageForBranch('testing'),'testing');assert.equal(stageForBranch('development'),'development');
 for(const ref of ['feature/example','production','refs/tags/testing',''])assert.throws(()=>stageForBranch(ref));
 assert.equal(validateEnvironments(baseline),baseline);
});
test('a wrong lane or a shared stack is rejected',()=>{
 const wrong=structuredClone(baseline);wrong.production.branch='development';assert.throws(()=>validateEnvironments(wrong));
 const shared=structuredClone(baseline);shared.testing.stackName=shared.development.stackName;assert.throws(()=>validateEnvironments(shared));
 const alias=structuredClone(baseline);alias.testing.host=alias.production.host;assert.throws(()=>validateEnvironments(alias));
});

test('source stack pauses SQS polling in development only', async () => {
  const parent = await readFile(new URL('../infra/template.yaml', import.meta.url), 'utf8');
  const sources = await readFile(new URL('../infra/sources.yaml', import.meta.url), 'utf8');
  assert.match(parent, /Location: sources\.yaml\s+Parameters:\s+Stage: !Ref Stage\b/);
  assert.match(sources, /IsDevelopment: !Equals \[!Ref Stage, development\]/);
  assert.match(sources, /Type: SQS\s+Properties:\s+Enabled: !If \[IsDevelopment, false, true\]\s+Queue: !GetAtt IngestionQueue\.Arn/);
  for (const file of ['template.yaml', 'sources.yaml', 'edge.yaml', 'query.yaml']) {
    const source = await readFile(new URL('../infra/' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /AWS::(?:CloudWatch::(?:Alarm|CompositeAlarm|Dashboard)|Logs::MetricFilter|WAFv2::WebACL)\b/, file);
  }
});
