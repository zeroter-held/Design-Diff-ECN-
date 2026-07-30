import * as extensionConfig from '../extension.json';

import { diffBaseline } from './diff';
import { createEcnCsv, createEcnHtml } from './report';
import { collectBaseline, parseBaseline } from './snapshot';

const BASELINE_EXTENSION = '.ediff.json';

function safeFilePart(value: string): string {
	const cleaned = value.trim().replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, '-');
	return cleaned || 'baseline';
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function askForLabel(): Promise<string | undefined> {
	return new Promise((resolve) => {
		eda.sys_Dialog.showInputDialog(
			'请输入本次设计里程碑名称，例如 V1.0-首次投板。',
			'基线只会保存到你选择的本地文件，不会上传设计数据。',
			'导出原理图基线',
			'text',
			'',
			{ maxlength: 80, placeholder: 'V1.0-首次投板' },
			(value: unknown) => resolve(typeof value === 'string' ? value : undefined),
		);
	});
}

async function saveText(text: string, fileName: string, type: string): Promise<void> {
	await eda.sys_FileSystem.saveFile(new Blob([text], { type }), fileName);
}

export function activate(): void {}

export async function exportSchematicBaseline(): Promise<void> {
	const label = await askForLabel();
	if (label === undefined) {
		return;
	}
	try {
		const baseline = await collectBaseline(label);
		await saveText(JSON.stringify(baseline, undefined, 2), `design-diff-${safeFilePart(baseline.label)}${BASELINE_EXTENSION}`, 'application/json;charset=utf-8');
		const pinNetCount = baseline.schematic.pinNets?.length ?? 0;
		const capture = baseline.schematic.pinNetCapture;
		const captureText = capture?.status === 'ok'
			? `${pinNetCount} 个（${capture.source}）`
			: `${pinNetCount} 个（采集失败：${capture?.detail ?? '未知原因'}）`;
		eda.sys_Dialog.showInformationMessage(`已导出“${baseline.label}”。\n元件：${baseline.schematic.components.length} 个\n网络：${baseline.schematic.nets.length} 个\n网络标识/端口：${baseline.schematic.netMarkers?.length ?? 0} 个\n引脚网络：${captureText}`, 'Design Diff');
	}
	catch (error) {
		eda.sys_Dialog.showInformationMessage(`导出失败：${describeError(error)}`, 'Design Diff');
	}
}

export async function compareSchematicBaseline(): Promise<void> {
	try {
		const selected = await eda.sys_FileSystem.openReadFileDialog(BASELINE_EXTENSION, false);
		if (!selected) {
			return;
		}
		const baseline = parseBaseline(await selected.text());
		const current = await collectBaseline('当前原理图');
		const result = diffBaseline(baseline, current);
		const stamp = new Date().toISOString().slice(0, 10);
		await saveText(createEcnHtml(result), `ecn-${safeFilePart(baseline.label)}-to-current-${stamp}.html`, 'text/html;charset=utf-8');
		await saveText(createEcnCsv(result), `ecn-${safeFilePart(baseline.label)}-to-current-${stamp}.csv`, 'text/csv;charset=utf-8');
		const critical = result.changes.filter(change => change.risk === 'critical').length;
		const high = result.changes.filter(change => change.risk === 'high').length;
		eda.sys_Dialog.showInformationMessage(`已生成 HTML 与 CSV 两份 ECN 报告。\n共 ${result.changes.length} 项差异，其中严重 ${critical} 项、高风险 ${high} 项。\n请在弹出的保存位置确认文件名。`, 'Design Diff');
	}
	catch (error) {
		eda.sys_Dialog.showInformationMessage(`比较失败：${describeError(error)}`, 'Design Diff');
	}
}

export function aboutDesignDiff(): void {
	eda.sys_Dialog.showInformationMessage(
		`Design Diff ${extensionConfig.version}\n\n本地对比原理图基线与当前设计，输出元件、属性、引脚定义与网络增删差异。\n\n首版不包含 PCB 几何差异；位号重命名需要人工确认。`,
		'Design Diff',
	);
}
