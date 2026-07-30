import type {
	BaselineFile,
	ComponentSnapshot,
	DiffChange,
	DiffResult,
	FieldChange,
	NetMarkerSnapshot,
	PinNetSnapshot,
	RiskLevel,
} from './types';

const CRITICAL_NET_WORDS = ['GND', 'VCC', 'VDD', 'VBUS', 'VIN', 'RESET', 'NRST', 'EN', 'PG', 'CLK', 'USB', 'DP', 'DM', 'CANH', 'CANL', 'SCL', 'SDA', 'SWDIO', 'SWCLK'];

function riskWeight(risk: RiskLevel): number {
	return { critical: 0, high: 1, medium: 2, low: 3 }[risk];
}

function isCriticalNet(name: string): boolean {
	const upper = name.toUpperCase();
	return CRITICAL_NET_WORDS.some(word => upper.includes(word));
}

function isConnector(component: ComponentSnapshot): boolean {
	return /^(?:J|CN|P)\d+/i.test(component.designator)
		|| /connector|header|usb|can|rs.?485|uart/i.test(`${component.name} ${component.componentName} ${component.symbolName}`);
}

function isMainIcn(component: ComponentSnapshot): boolean {
	return /^(?:U|IC)\d+/i.test(component.designator);
}

function classifyComponent(kind: DiffChange['kind'], component: ComponentSnapshot, fields: Array<FieldChange> = []): RiskLevel {
	if (kind === 'component-deleted' && (isConnector(component) || isMainIcn(component))) {
		return 'critical';
	}
	if (kind === 'component-deleted' || fields.some(field => field.field === '封装' || field.field === '引脚定义')) {
		return 'high';
	}
	if (isConnector(component) && fields.length > 0) {
		return 'high';
	}
	if (kind === 'component-changed') {
		return 'medium';
	}
	return 'low';
}

function stringifyProperties(properties: Record<string, string>): string {
	return Object.entries(properties).map(([key, value]) => `${key}=${value}`).join('; ');
}

function stringifyPins(component: ComponentSnapshot): string {
	return component.pins.map(pin => `${pin.number}:${pin.name}`).join(', ');
}

function componentKey(component: ComponentSnapshot): string {
	return `${component.designator}\u0000${component.subPartName ?? ''}`;
}

function componentLabel(component: ComponentSnapshot): string {
	return component.subPartName ? `${component.designator}-${component.subPartName}` : component.designator;
}

function netMarkerText(marker: NetMarkerSnapshot): string {
	const kindLabels: Record<NetMarkerSnapshot['kind'], string> = {
		'net-flag': '网络标识',
		'net-port': '网络端口',
		'off-page-connector': '跨页连接标识',
	};
	return `${kindLabels[marker.kind]} ${marker.net}`;
}

function pinNetKey(pinNet: PinNetSnapshot): string {
	return `${pinNet.designator}\u0000${pinNet.pinNumber}`;
}

function getFieldChanges(before: ComponentSnapshot, after: ComponentSnapshot): Array<FieldChange> {
	const candidates: Array<[string, string, string]> = [
		['器件名称', before.name || before.componentName, after.name || after.componentName],
		['符号', before.symbolName, after.symbolName],
		['封装', before.footprintName, after.footprintName],
		['制造商编号', before.manufacturerId, after.manufacturerId],
		['供应商编号', before.supplierId, after.supplierId],
		['自定义属性', stringifyProperties(before.properties), stringifyProperties(after.properties)],
		['引脚定义', stringifyPins(before), stringifyPins(after)],
	];
	return candidates
		.filter(([, beforeValue, afterValue]) => beforeValue !== afterValue)
		.map(([field, beforeValue, afterValue]) => ({ field, before: beforeValue || '（空）', after: afterValue || '（空）' }));
}

function componentMap(components: Array<ComponentSnapshot>, warnings: Array<string>, versionName: string): Map<string, ComponentSnapshot> {
	const map = new Map<string, ComponentSnapshot>();
	for (const component of components) {
		const key = componentKey(component);
		if (map.has(key)) {
			warnings.push(`${versionName}存在重复器件标识 ${componentLabel(component)}，该器件的差异结果需要人工确认。`);
		}
		map.set(key, component);
	}
	return map;
}

function titleFor(kind: DiffChange['kind'], designator: string): string {
	const titles: Record<DiffChange['kind'], string> = {
		'component-added': `新增元件 ${designator}`,
		'component-deleted': `删除元件 ${designator}`,
		'component-changed': `修改元件 ${designator}`,
		'net-added': `新增网络 ${designator}`,
		'net-deleted': `删除网络 ${designator}`,
		'net-marker-added': `新增${designator}`,
		'net-marker-deleted': `删除${designator}`,
		'pin-net-changed': `修改引脚网络 ${designator}`,
	};
	return titles[kind];
}

export function diffBaseline(baseline: BaselineFile, current: BaselineFile): DiffResult {
	const warnings: Array<string> = [
		'元件以位号匹配；若位号被重新编号，会显示为删除与新增，需人工确认。',
	];
	if (baseline.schematic.pinNets === undefined || current.schematic.pinNets === undefined) {
		warnings.push('所选基线由旧版本生成，不包含引脚网络快照；请使用当前版本重新导出基线。');
	}
	else if (baseline.schematic.pinNets.length === 0 || current.schematic.pinNets.length === 0) {
		warnings.push('至少一个版本没有可比较的引脚网络快照，本报告不包含引脚换网结论。');
		if (baseline.schematic.pinNetCapture?.status === 'failed') {
			warnings.push(`基线引脚网络采集失败：${baseline.schematic.pinNetCapture.detail}`);
		}
		if (current.schematic.pinNetCapture?.status === 'failed') {
			warnings.push(`当前版本引脚网络采集失败：${current.schematic.pinNetCapture.detail}`);
		}
	}
	else {
		warnings.push('引脚网络映射来自 EDA 导出的嘉立创原生网表（不可用时回退 Protel2）；风险等级用于确定复核优先级，不代替人工确认。');
	}
	const changes: Array<DiffChange> = [];
	const beforeComponents = componentMap(baseline.schematic.components, warnings, '基线');
	const afterComponents = componentMap(current.schematic.components, warnings, '当前版本');

	for (const [key, before] of beforeComponents) {
		const after = afterComponents.get(key);
		const label = componentLabel(before);
		if (!after) {
			changes.push({
				id: `component-deleted:${key}`,
				kind: 'component-deleted',
				risk: classifyComponent('component-deleted', before),
				title: titleFor('component-deleted', label),
				detail: `${before.name || before.componentName || '未命名器件'} 已不在当前原理图中。`,
				designator: label,
			});
			continue;
		}
		const fields = getFieldChanges(before, after);
		if (fields.length > 0) {
			changes.push({
				id: `component-changed:${key}`,
				kind: 'component-changed',
				risk: classifyComponent('component-changed', after, fields),
				title: titleFor('component-changed', componentLabel(after)),
				detail: `检测到 ${fields.map(field => field.field).join('、')} 变化。`,
				designator: componentLabel(after),
				primitiveId: after.primitiveId,
				fields,
			});
		}
	}

	for (const [key, after] of afterComponents) {
		if (!beforeComponents.has(key)) {
			changes.push({
				id: `component-added:${key}`,
				kind: 'component-added',
				risk: classifyComponent('component-added', after),
				title: titleFor('component-added', componentLabel(after)),
				detail: `${after.name || after.componentName || '未命名器件'} 已加入当前原理图。`,
				designator: componentLabel(after),
				primitiveId: after.primitiveId,
			});
		}
	}

	const beforeNets = new Set(baseline.schematic.nets.map(net => net.name));
	const afterNets = new Set(current.schematic.nets.map(net => net.name));
	const beforeMarkers = new Map((baseline.schematic.netMarkers ?? []).map(marker => [marker.primitiveId, marker]));
	const afterMarkers = new Map((current.schematic.netMarkers ?? []).map(marker => [marker.primitiveId, marker]));
	const beforePinNets = new Map((baseline.schematic.pinNets ?? []).map(pinNet => [pinNetKey(pinNet), pinNet]));
	const afterPinNets = new Map((current.schematic.pinNets ?? []).map(pinNet => [pinNetKey(pinNet), pinNet]));
	for (const net of beforeNets) {
		if (!afterNets.has(net)) {
			changes.push({
				id: `net-deleted:${net}`,
				kind: 'net-deleted',
				risk: isCriticalNet(net) ? 'critical' : 'low',
				title: titleFor('net-deleted', net),
				detail: isCriticalNet(net) ? '关键网络已删除，请确认供电、复位、时钟或接口定义。' : '该网络已不在当前原理图中。',
			});
		}
	}
	for (const net of afterNets) {
		if (!beforeNets.has(net)) {
			changes.push({
				id: `net-added:${net}`,
				kind: 'net-added',
				risk: isCriticalNet(net) ? 'high' : 'low',
				title: titleFor('net-added', net),
				detail: isCriticalNet(net) ? '新增关键网络，请确认其来源、去向与命名。' : '该网络为当前版本新增。',
			});
		}
	}
	for (const [primitiveId, marker] of beforeMarkers) {
		if (!afterMarkers.has(primitiveId)) {
			const markerText = netMarkerText(marker);
			changes.push({
				id: `net-marker-deleted:${primitiveId}`,
				kind: 'net-marker-deleted',
				risk: 'medium',
				title: titleFor('net-marker-deleted', markerText),
				detail: `已删除 ${markerText}；该结果只表示标识图元变化，是否影响实际连接需结合网络差异确认。`,
			});
		}
	}
	for (const [primitiveId, marker] of afterMarkers) {
		if (!beforeMarkers.has(primitiveId)) {
			const markerText = netMarkerText(marker);
			changes.push({
				id: `net-marker-added:${primitiveId}`,
				kind: 'net-marker-added',
				risk: 'medium',
				title: titleFor('net-marker-added', markerText),
				detail: `已新增 ${markerText}；该结果只表示标识图元变化，是否影响实际连接需结合网络差异确认。`,
			});
		}
	}
	const commonDesignators = new Set(
		baseline.schematic.components
			.map(component => component.designator)
			.filter(designator => current.schematic.components.some(component => component.designator === designator)),
	);
	const pinKeys = new Set([...beforePinNets.keys(), ...afterPinNets.keys()]);
	for (const key of pinKeys) {
		const before = beforePinNets.get(key);
		const after = afterPinNets.get(key);
		const pinNet = before ?? after;
		if (!pinNet || !commonDesignators.has(pinNet.designator) || before?.net === after?.net) {
			continue;
		}
		const beforeNet = before?.net ?? '未连接';
		const afterNet = after?.net ?? '未连接';
		changes.push({
			id: `pin-net-changed:${key}`,
			kind: 'pin-net-changed',
			risk: isCriticalNet(beforeNet) || isCriticalNet(afterNet) ? 'high' : 'medium',
			title: titleFor('pin-net-changed', `${pinNet.designator}-${pinNet.pinNumber}`),
			detail: `${beforeNet} → ${afterNet}`,
			designator: pinNet.designator,
			fields: [{ field: `引脚 ${pinNet.pinNumber} 网络`, before: beforeNet, after: afterNet }],
		});
	}

	changes.sort((left, right) => riskWeight(left.risk) - riskWeight(right.risk) || left.title.localeCompare(right.title));
	return {
		baselineLabel: baseline.label,
		baselineCreatedAt: baseline.createdAt,
		comparedAt: current.createdAt,
		changes,
		warnings: [...new Set(warnings)],
	};
}
