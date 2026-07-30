import type { DiffChange, DiffResult, RiskLevel } from './types';

const RISK_LABEL: Record<RiskLevel, string> = {
	critical: '严重',
	high: '高',
	medium: '中',
	low: '低',
};

function escapeHtml(value: string): string {
	return value.replace(/[&<>'"]/g, (character) => {
		if (character === '&') {
			return '&amp;';
		}
		if (character === '<') {
			return '&lt;';
		}
		if (character === '>') {
			return '&gt;';
		}
		if (character === '\'') {
			return '&#39;';
		}
		return '&quot;';
	});
}

function escapeCsv(value: string): string {
	return `"${value.replaceAll('"', '""')}"`;
}

function countByRisk(result: DiffResult, risk: RiskLevel): number {
	return result.changes.filter(change => change.risk === risk).length;
}

function changeFields(change: DiffChange): string {
	if (!change.fields?.length) {
		return '';
	}
	return `<ul>${change.fields.map(field => `<li><strong>${escapeHtml(field.field)}</strong>：${escapeHtml(field.before)} → ${escapeHtml(field.after)}</li>`).join('')}</ul>`;
}

export function createEcnCsv(result: DiffResult): string {
	const rows = [
		['风险', '类型', '标题', '说明', '位号', '字段变化'],
		...result.changes.map(change => [
			RISK_LABEL[change.risk],
			change.kind,
			change.title,
			change.detail,
			change.designator ?? '',
			(change.fields ?? []).map(field => `${field.field}: ${field.before} -> ${field.after}`).join(' | '),
		]),
	];
	return `\uFEFF${rows.map(row => row.map(escapeCsv).join(',')).join('\r\n')}`;
}

export function createEcnHtml(result: DiffResult): string {
	const rows = result.changes.map(change => `
		<tr class="risk-${change.risk}">
			<td>${RISK_LABEL[change.risk]}</td>
			<td>${escapeHtml(change.title)}</td>
			<td>${escapeHtml(change.detail)}${changeFields(change)}</td>
		</tr>`).join('');
	const warnings = result.warnings.map(warning => `<li>${escapeHtml(warning)}</li>`).join('');
	return `<!doctype html>
<html lang="zh-Hans">
<head>
<meta charset="utf-8">
<title>Design Diff ECN 报告</title>
<style>
body { font-family: "Microsoft YaHei", Arial, sans-serif; color: #1f2937; margin: 32px; line-height: 1.55; }
h1 { margin-bottom: 4px; } .meta { color: #64748b; } .summary { display: flex; gap: 10px; flex-wrap: wrap; margin: 22px 0; }
.pill { padding: 6px 11px; border-radius: 999px; background: #f1f5f9; font-weight: 600; }
table { border-collapse: collapse; width: 100%; } th, td { padding: 10px; border: 1px solid #cbd5e1; text-align: left; vertical-align: top; } th { background: #e2e8f0; }
.risk-critical td:first-child { color: #b91c1c; font-weight: 700; } .risk-high td:first-child { color: #c2410c; font-weight: 700; }
.risk-medium td:first-child { color: #a16207; font-weight: 700; } .risk-low td:first-child { color: #0369a1; font-weight: 700; }
ul { margin: 6px 0 0; padding-left: 18px; } .notes { background: #f8fafc; border-left: 4px solid #64748b; padding: 10px 16px; }
</style>
</head>
<body>
<h1>Design Diff ECN 报告</h1>
<p class="meta">基线：${escapeHtml(result.baselineLabel)} ｜ 基线创建：${escapeHtml(result.baselineCreatedAt)} ｜ 比较时间：${escapeHtml(result.comparedAt)}</p>
<section class="summary">
<span class="pill">共 ${result.changes.length} 项变更</span><span class="pill">严重 ${countByRisk(result, 'critical')}</span><span class="pill">高 ${countByRisk(result, 'high')}</span><span class="pill">中 ${countByRisk(result, 'medium')}</span><span class="pill">低 ${countByRisk(result, 'low')}</span>
</section>
<table><thead><tr><th>风险</th><th>变更</th><th>说明</th></tr></thead><tbody>${rows || '<tr><td colspan="3">未检测到差异。</td></tr>'}</tbody></table>
<h2>使用说明与限制</h2><div class="notes"><ul>${warnings}</ul></div>
</body>
</html>`;
}
