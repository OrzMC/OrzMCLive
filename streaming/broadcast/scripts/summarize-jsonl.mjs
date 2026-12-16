#!/usr/bin/env node
/**
 * Turns broadcast JSONL logs into an acceptance summary.
 *
 *   node scripts/summarize-jsonl.mjs broadcast.jsonl
 *   node scripts/summarize-jsonl.mjs broadcast.jsonl --json
 *   node scripts/summarize-jsonl.mjs --merge <l4-state.json> [segment1.jsonl segment2.jsonl ...] [--json]
 *
 * --merge prints the L4 long-run summary from the cross-run state file (ADR-0010) together with
 * one report per segment JSONL; downtime between segments is reflected in the state's availability.
 */
import { readFileSync } from 'node:fs';
import { summarize, formatReportMarkdown } from '../src/report.js';
import { summarizeL4, validateL4State } from '../../host/src/l4-state.js';

function readRecords(file) {
  return readFileSync(file, 'utf8')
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
}

function formatL4Markdown(l4, reports) {
  const lines = [];
  const pct = (value) => `${(value * 100).toFixed(2)}%`;
  const hours = (ms) => `${(ms / 3_600_000).toFixed(2)} h`;
  lines.push('# L4 长稳汇总');
  lines.push('');
  lines.push('| 指标 | 值 |');
  lines.push('|---|---|');
  lines.push(`| runId | ${l4.runId} |`);
  lines.push(`| 计划时长 | ${l4.plannedHours} h |`);
  lines.push(`| 开始时间 | ${l4.startedAt} |`);
  lines.push(`| 已运行（自开始） | ${hours(l4.elapsedMs)} |`);
  lines.push(`| 累计在线 | ${hours(l4.cumulativeUpMs)} |`);
  lines.push(`| 可用性 | ${pct(l4.availability)} |`);
  lines.push(`| 重启预算 | ${l4.segmentBudget.used} / ${l4.segmentBudget.limit} |`);
  lines.push(`| 结论 | ${l4.verdict}${l4.budgetExceeded ? '（重启预算耗尽）' : ''} |`);
  lines.push(`| 未闭合分段 | ${l4.unclosedSegment ?? '无'} |`);
  lines.push(`| 观察故障数 | ${l4.observedFaults.length} |`);
  lines.push('');
  lines.push('## 分段');
  lines.push('');
  lines.push('| # | 开始 | 结束 | 结束原因 | 采样 | ok | 劣化 | 平台健康 | broadcastId |');
  lines.push('|---|---|---|---|---:|---:|---:|---|---|');
  for (const segment of l4.segments) {
    lines.push(`| ${segment.index} | ${segment.startedAt} | ${segment.endedAt ?? '（进行中）'} | ${segment.endReason ?? '-'} | ${segment.samples} | ${segment.okSamples} | ${segment.degraded} | ${segment.platformHealth ?? '-'} | ${segment.broadcastId ?? '-'} |`);
  }
  if (l4.observedFaults.length > 0) {
    lines.push('');
    lines.push('### 观察到的故障');
    for (const fault of l4.observedFaults) lines.push(`- ${fault.at} ${fault.kind}: ${fault.detail ?? ''}`);
  }
  for (const { file, report } of reports) {
    lines.push('');
    lines.push(`## 分段 JSONL：${file}`);
    lines.push('');
    lines.push(formatReportMarkdown(report));
  }
  return lines.join('\n');
}

const args = process.argv.slice(2);
const json = args.includes('--json');

if (args[0] === '--merge') {
  const stateFile = args[1];
  if (!stateFile || stateFile.startsWith('--')) {
    console.error('Usage: node scripts/summarize-jsonl.mjs --merge <l4-state.json> [segment1.jsonl ...] [--json]');
    process.exit(2);
  }
  let state;
  try {
    state = JSON.parse(readFileSync(stateFile, 'utf8'));
  } catch (error) {
    console.error(`Cannot read L4 state file ${stateFile}: ${error.message}`);
    process.exit(2);
  }
  const problems = validateL4State(state);
  if (problems.length > 0) {
    console.error(`Invalid L4 state file: ${problems.join('; ')}`);
    process.exit(2);
  }
  const l4 = summarizeL4(state);
  const reports = args.slice(2).filter((arg) => !arg.startsWith('--')).map((file) => ({
    file,
    report: summarize(readRecords(file)),
  }));
  if (json) {
    console.log(JSON.stringify({ l4, reports }, null, 2));
  } else {
    console.log(formatL4Markdown(l4, reports));
  }
  const failed = l4.budgetExceeded || reports.some(({ report }) => report.failed);
  process.exitCode = failed ? 2 : 0;
} else {
  const file = args[0];
  if (!file || file.startsWith('--')) {
    console.error('Usage: node scripts/summarize-jsonl.mjs <broadcast.jsonl> [--json]');
    console.error('       node scripts/summarize-jsonl.mjs --merge <l4-state.json> [segment1.jsonl ...] [--json]');
    process.exit(2);
  }
  const report = summarize(readRecords(file));
  if (json) console.log(JSON.stringify(report, null, 2));
  else console.log(formatReportMarkdown(report));
  process.exitCode = report.failed ? 2 : 0;
}
