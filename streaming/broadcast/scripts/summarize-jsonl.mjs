#!/usr/bin/env node
/**
 * Turns a broadcast JSONL log into an acceptance summary.
 *
 *   node scripts/summarize-jsonl.mjs broadcast.jsonl
 *   node scripts/summarize-jsonl.mjs broadcast.jsonl --json
 */
import { readFileSync } from 'node:fs';
import { summarize, formatReportMarkdown } from '../src/report.js';

const file = process.argv[2];
if (!file || file.startsWith('--')) {
  console.error('Usage: node scripts/summarize-jsonl.mjs <broadcast.jsonl> [--json]');
  process.exit(2);
}

const records = readFileSync(file, 'utf8')
  .split('\n')
  .filter((line) => line.trim())
  .map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      return null;
    }
  })
  .filter(Boolean);

const report = summarize(records);
if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
else console.log(formatReportMarkdown(report));
process.exitCode = report.failed ? 2 : 0;
