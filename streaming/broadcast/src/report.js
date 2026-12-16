/**
 * Summarises a broadcast JSONL log (type=sample / supervisor-event / live-event) into the
 * evidence a long-run acceptance needs: availability, restart history, degradation streaks and
 * the platform-side health that the Live API returned.
 */
export function summarize(records) {
  const samples = records.filter((record) => record?.type === 'sample');
  const events = records.filter((record) => record?.type === 'supervisor-event');
  const live = records.filter((record) => record?.type === 'live-event');

  const statusCounts = { ok: 0, degraded: 0, 'not-pushing': 0, other: 0 };
  const reasonCounts = {};
  let longestDegradedStreak = 0;
  let currentStreak = 0;

  for (const sample of samples) {
    const status = sample?.verdict?.status;
    if (status === 'ok') {
      statusCounts.ok += 1;
      currentStreak = 0;
    } else if (status === 'degraded') {
      statusCounts.degraded += 1;
      currentStreak += 1;
      longestDegradedStreak = Math.max(longestDegradedStreak, currentStreak);
    } else if (status === 'not-pushing') {
      statusCounts['not-pushing'] += 1;
      currentStreak += 1;
      longestDegradedStreak = Math.max(longestDegradedStreak, currentStreak);
    } else {
      statusCounts.other += 1;
    }
    for (const reason of sample?.verdict?.reasons ?? []) {
      reasonCounts[reason] = (reasonCounts[reason] ?? 0) + 1;
    }
  }

  // Count every named event, not only supervisor events: live events carry broadcast-completed,
  // health, deleted, etc. Names do not collide between the two producers.
  const eventCounts = {};
  for (const record of records) {
    const name = record?.event;
    if (!name) continue;
    eventCounts[name] = (eventCounts[name] ?? 0) + 1;
  }

  const timestamps = records.map((record) => record?.at).filter(Boolean).map((at) => Date.parse(at)).filter(Number.isFinite);
  const startedAt = timestamps.length > 0 ? new Date(Math.min(...timestamps)).toISOString() : null;
  const endedAt = timestamps.length > 0 ? new Date(Math.max(...timestamps)).toISOString() : null;

  // Prefer platform health observed while data was flowing: the post-stop read can be noData just
  // because the push already ended. Keep the per-state counts so a noData gap is still visible.
  const healthEvents = live.filter((event) => event?.event === 'health');
  const during = healthEvents.filter((event) => event.phase === 'during' && event.health);
  const healthStates = {};
  for (const event of healthEvents) {
    if (event?.health) healthStates[event.health] = (healthStates[event.health] ?? 0) + 1;
  }
  const healthEvent = [...during].reverse().find((event) => event.health === 'good' || event.health === 'ok')
    ?? [...during].reverse()[0]
    ?? [...healthEvents].reverse().find((event) => event?.health);
  const created = live.find((event) => event?.event === 'broadcast-created');

  const total = samples.length;
  const availability = total > 0 ? statusCounts.ok / total : 0;
  const failed = (eventCounts['given-up'] ?? 0) > 0 || statusCounts['not-pushing'] > 0;

  return {
    startedAt,
    endedAt,
    durationMs: startedAt && endedAt ? Date.parse(endedAt) - Date.parse(startedAt) : null,
    samples: { total, ...statusCounts },
    reasons: reasonCounts,
    events: eventCounts,
    live: {
      broadcastId: created?.broadcastId ?? healthEvent?.broadcastId ?? null,
      streamId: created?.streamId ?? healthEvent?.streamId ?? null,
      health: healthEvent?.health ?? null,
      healthStates,
      completed: (eventCounts['broadcast-completed'] ?? 0) > 0,
      deleted: (eventCounts['broadcast-deleted'] ?? 0) > 0,
    },
    longestDegradedStreak,
    availability,
    restarts: eventCounts['restart-scheduled'] ?? 0,
    failed,
  };
}

export function formatReportMarkdown(report) {
  const pct = (value) => `${(value * 100).toFixed(2)}%`;
  const lines = [];
  lines.push('| 指标 | 值 |');
  lines.push('|---|---|');
  lines.push(`| 时间范围 | ${report.startedAt ?? '-'} → ${report.endedAt ?? '-'} |`);
  lines.push(`| 时长 | ${report.durationMs === null ? '-' : (report.durationMs / 1000).toFixed(1) + ' s'} |`);
  lines.push(`| 采样数 | ${report.samples.total} |`);
  lines.push(`| ok | ${report.samples.ok} (${pct(report.availability)}) |`);
  lines.push(`| degraded | ${report.samples.degraded} |`);
  lines.push(`| not-pushing | ${report.samples['not-pushing']} |`);
  lines.push(`| 最长连续劣化 | ${report.longestDegradedStreak} 次采样 |`);
  lines.push(`| 重启次数 | ${report.restarts} |`);
  const states = Object.entries(report.live.healthStates ?? {}).map(([k, v]) => `${k}=${v}`).join(', ');
  lines.push(`| 平台健康 | ${report.live.health ?? '未获取'}${states ? `（采样：${states}）` : ''} |`);
  lines.push(`| broadcast | ${report.live.broadcastId ?? '-'}${report.live.deleted ? '（已删除）' : ''} |`);
  lines.push(`| 结论 | ${report.failed ? '失败' : (report.availability >= 0.99 ? '通过（≥99% 采样健康）' : '需复核')} |`);
  if (Object.keys(report.reasons).length > 0) {
    lines.push('');
    lines.push(`劣化原因：${Object.entries(report.reasons).map(([reason, count]) => `${reason}×${count}`).join('、')}`);
  }
  return lines.join('\n');
}
