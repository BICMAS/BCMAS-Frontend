// Records BCMS's /api/ai/v1 answers while BCMS's own tests run, for tests/test_bcms_contract.py.
//
// In the BCMS repo, with a config that adds this file to setupFiles after tests/setup.js:
//   CAPTURE_FILE=/tmp/answers.jsonl npx vitest run --config <that config> \
//     tests/ai.test.js tests/developmentPlans.test.js tests/talentAssessments.test.js
// then keep { path, body } per line (path without /api/ai/v1) in bcms_ai_answers.jsonl.
import express from 'express';
import fs from 'node:fs';

const out = process.env.CAPTURE_FILE;
const json = express.response.json;
express.response.json = function (body) {
  const url = this.req?.originalUrl ?? '';
  if (out && url.startsWith('/api/ai/v1') && this.statusCode < 300) {
    fs.appendFileSync(out, JSON.stringify({ method: this.req.method, url, body }) + '\n');
  }
  return json.call(this, body);
};
