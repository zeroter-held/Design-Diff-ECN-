import type { BaselineFile, ComponentSnapshot, NetLabelCaptureSnapshot, NetLabelSnapshot, NetLabelSourceCaptureSnapshot, NetMarkerSnapshot, NetSnapshot, PinNetCaptureSnapshot, PinNetSnapshot, PinSnapshot } from './types';
import { BASELINE_FORMAT, BASELINE_FORMAT_VERSION } from './types';

function text(value: string | undefined | null): string {
	return value?.trim() ?? '';
}

function normalizeProperties(properties: Record<string, string | number | boolean> | undefined): Record<string, string> {
	return Object.fromEntries(
		Object.entries(properties ?? {})
			.map(([key, value]) => [key.trim(), String(value).trim()] as const)
			.filter(([key]) => key.length > 0)
			.sort(([left], [right]) => left.localeCompare(right)),
	);
}

async function collectComponent(component: ISCH_PrimitiveComponent): Promise<ComponentSnapshot | undefined> {
	const designator = text(component.getState_Designator());
	if (!designator) {
		return undefined;
	}

	const componentInfo = component.getState_Component();
	const symbolInfo = component.getState_Symbol();
	const footprintInfo = component.getState_Footprint();
	const pins = (await readPins(component))
		.map<PinSnapshot>(pin => ({ number: text(pin.getState_PinNumber()), name: text(pin.getState_PinName()) }))
		.sort((left, right) => `${left.number}\u0000${left.name}`.localeCompare(`${right.number}\u0000${right.name}`));

	return {
		primitiveId: component.getState_PrimitiveId(),
		designator,
		subPartName: text(component.getState_SubPartName()) || undefined,
		name: text(component.getState_Name()),
		componentName: text(componentInfo?.name),
		symbolName: text(symbolInfo?.name),
		footprintName: text(footprintInfo?.name),
		manufacturerId: text(component.getState_ManufacturerId()),
		supplierId: text(component.getState_SupplierId()),
		properties: normalizeProperties(component.getState_OtherProperty()),
		pins,
	};
}

function settleWithTimeout<T>(promise: Promise<T>, fallback: T, timeoutMs: number): Promise<T> {
	return new Promise((resolve) => {
		let settled = false;
		const timer = setTimeout(() => {
			settled = true;
			resolve(fallback);
		}, timeoutMs);
		promise.then((value) => {
			if (!settled) {
				settled = true;
				clearTimeout(timer);
				resolve(value);
			}
		}).catch(() => {
			if (!settled) {
				settled = true;
				clearTimeout(timer);
				resolve(fallback);
			}
		});
	});
}

function rejectAfterTimeout<T>(promise: Promise<T>, timeoutMs: number, description: string): Promise<T> {
	return new Promise((resolve, reject) => {
		let settled = false;
		const timer = setTimeout(() => {
			settled = true;
			reject(new Error(`${description}超过 ${Math.round(timeoutMs / 1000)} 秒`));
		}, timeoutMs);
		promise.then((value) => {
			if (!settled) {
				settled = true;
				clearTimeout(timer);
				resolve(value);
			}
		}).catch((error: unknown) => {
			if (!settled) {
				settled = true;
				clearTimeout(timer);
				reject(error);
			}
		});
	});
}

async function readPins(component: ISCH_PrimitiveComponent): Promise<Array<ISCH_PrimitiveComponentPin>> {
	return settleWithTimeout(component.getAllPins().then(pins => pins ?? []), [], 3000);
}

async function collectNets(): Promise<Array<NetSnapshot>> {
	const pageNets = await eda.sch_Net.getCurrentProjectAllNets();
	const netPages = new Map<string, Set<string>>();
	const addNet = (nameValue: string, pageNameValue?: string): void => {
		const name = text(nameValue);
		if (!name) {
			return;
		}
		const pages = netPages.get(name) ?? new Set<string>();
		const pageName = text(pageNameValue);
		if (pageName) {
			pages.add(pageName);
		}
		netPages.set(name, pages);
	};

	for (const page of pageNets) {
		for (const net of page.nets) {
			addNet(net.net, page.schematicName);
			for (const wire of net.wires) {
				addNet(net.net, wire.pageName);
			}
		}
	}
	if (netPages.size === 0) {
		const currentPageNets = await eda.sch_Net.getAllNets();
		for (const net of currentPageNets) {
			addNet(net.net);
			for (const wire of net.wires) {
				addNet(net.net, wire.pageName);
			}
		}
	}
	if (netPages.size === 0) {
		const wires = await eda.sch_PrimitiveWire.getAll();
		for (const wire of wires) {
			addNet(wire.getState_Net());
		}
	}

	return [...netPages.entries()]
		.map(([name, pages]) => ({ name, pages: [...pages].sort((left, right) => left.localeCompare(right)) }))
		.sort((left, right) => left.name.localeCompare(right.name));
}

interface NetLabelAttributeState {
	primitiveId: string;
	parentPrimitiveId: string;
	key: string;
	value: string;
	keyVisible: boolean | null;
	valueVisible: boolean | null;
	x: number | null;
	y: number | null;
}

interface NetLabelTextState {
	primitiveId: string;
	content: string;
	x: number;
	y: number;
}

interface NetLabelCollection {
	labels: Array<NetLabelSnapshot>;
	capture: NetLabelCaptureSnapshot;
}

export function classifyNetLabelAttributes(
	attributes: Array<NetLabelAttributeState>,
	componentIds: Set<string>,
	netNames: Set<string>,
): Array<NetLabelSnapshot> {
	return attributes
		.map((attribute): NetLabelSnapshot | undefined => {
			if (componentIds.has(attribute.parentPrimitiveId)
				|| (attribute.keyVisible === false && attribute.valueVisible === false)
				|| attribute.x === null
				|| attribute.y === null) {
				return undefined;
			}
			const key = text(attribute.key);
			const value = text(attribute.value);
			const net = netNames.has(value) ? value : netNames.has(key) ? key : '';
			if (!net) {
				return undefined;
			}
			return {
				primitiveId: attribute.primitiveId,
				parentPrimitiveId: attribute.parentPrimitiveId,
				key: 'net',
				value: net,
				x: attribute.x,
				y: attribute.y,
			};
		})
		.filter((label): label is NetLabelSnapshot => label !== undefined)
		.sort((left, right) => `${left.value}\u0000${left.primitiveId}`.localeCompare(`${right.value}\u0000${right.primitiveId}`));
}

export function classifyNetLabelTexts(
	texts: Array<NetLabelTextState>,
	netNames: Set<string>,
	markerNames: Set<string>,
): Array<NetLabelSnapshot> {
	return texts
		.map((item): NetLabelSnapshot | undefined => {
			const net = text(item.content);
			if (!netNames.has(net) || markerNames.has(net)) {
				return undefined;
			}
			return {
				primitiveId: item.primitiveId,
				parentPrimitiveId: '',
				key: 'net',
				value: net,
				x: item.x,
				y: item.y,
			};
		})
		.filter((label): label is NetLabelSnapshot => label !== undefined)
		.sort((left, right) => `${left.value}\u0000${left.primitiveId}`.localeCompare(`${right.value}\u0000${right.primitiveId}`));
}

async function _collectNetLabels(
	components: Array<ISCH_PrimitiveComponent>,
	nets: Array<NetSnapshot>,
	markers: Array<NetMarkerSnapshot>,
): Promise<NetLabelCollection> {
	const componentIds = new Set(components.map(component => component.getState_PrimitiveId()));
	const netNames = new Set(nets.map(net => net.name));
	const attributes = await eda.sch_PrimitiveAttribute.getAll();
	const attributeLabels = classifyNetLabelAttributes(
		attributes.map(attribute => ({
			primitiveId: attribute.getState_PrimitiveId(),
			parentPrimitiveId: attribute.getState_ParentPrimitiveId(),
			key: attribute.getState_Key(),
			value: attribute.getState_Value(),
			keyVisible: attribute.getState_KeyVisible(),
			valueVisible: attribute.getState_ValueVisible(),
			x: attribute.getState_X(),
			y: attribute.getState_Y(),
		})),
		componentIds,
		netNames,
	);
	const texts = await eda.sch_PrimitiveText.getAll();
	const textLabels = classifyNetLabelTexts(
		texts.map(item => ({
			primitiveId: item.getState_PrimitiveId(),
			content: item.getState_Content(),
			x: item.getState_X(),
			y: item.getState_Y(),
		})),
		netNames,
		new Set(markers.map(marker => marker.net)),
	);
	const currentPageNets = await eda.sch_Net.getAllNets();
	const wireLabels = currentPageNets
		.flatMap(net => net.wires.map((wire): NetLabelSnapshot | undefined => {
			const localName = text(wire.name);
			const globalName = text(wire.globalNetName);
			if (!localName || localName.startsWith('$') || (globalName && localName === globalName) || !netNames.has(localName)) {
				return undefined;
			}
			return {
				primitiveId: `wire-label:${wire.id}:${localName}`,
				parentPrimitiveId: wire.id,
				key: 'net',
				value: localName,
				x: null,
				y: null,
			};
		}))
		.filter((label): label is NetLabelSnapshot => label !== undefined)
		.sort((left, right) => `${left.value}\u0000${left.primitiveId}`.localeCompare(`${right.value}\u0000${right.primitiveId}`));
	const captureBase = {
		attributeCandidates: attributes.length,
		attributeMatches: attributeLabels.length,
		textCandidates: texts.length,
		textMatches: textLabels.length,
		wireMatches: wireLabels.length,
	};
	if (attributeLabels.length > 0) {
		return { labels: attributeLabels, capture: { source: 'attribute', ...captureBase } };
	}
	if (textLabels.length > 0) {
		return { labels: textLabels, capture: { source: 'text', ...captureBase } };
	}
	if (wireLabels.length > 0) {
		return { labels: wireLabels, capture: { source: 'wire', ...captureBase } };
	}
	return { labels: [], capture: { source: 'none', ...captureBase } };
}

export function sourceContexts(source: string, netNames: Array<string>): NetLabelSourceCaptureSnapshot['matches'] {
	const matches: NetLabelSourceCaptureSnapshot['matches'] = [];
	for (const net of netNames) {
		let fromIndex = 0;
		for (let occurrence = 0; occurrence < 3; occurrence += 1) {
			const index = source.indexOf(net, fromIndex);
			if (index < 0) {
				break;
			}
			const start = Math.max(0, index - 140);
			const end = Math.min(source.length, index + net.length + 140);
			matches.push({
				net,
				context: source.slice(start, end).replace(/[\r\n\t]+/g, ' '),
			});
			fromIndex = index + net.length;
		}
	}
	return matches;
}

function numberOrNull(value: unknown): number | null {
	const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
	return Number.isFinite(parsed) ? parsed : null;
}

export function parseNetLabelsFromDocumentSource(
	source: string,
	netNames: Set<string>,
	componentIds: Set<string>,
): Array<NetLabelSnapshot> {
	const labels: Array<NetLabelSnapshot> = [];
	const fallbackKeys = new Map<string, number>();
	const records = source.matchAll(/\{[^{}\r\n]*"key"\s*:\s*"NET"[^{}\r\n]*\}/g);
	for (const match of records) {
		let record: JsonRecord;
		try {
			const parsed: unknown = JSON.parse(match[0]);
			const parsedRecord = asRecord(parsed);
			if (!parsedRecord) {
				continue;
			}
			record = parsedRecord;
		}
		catch {
			continue;
		}
		const net = jsonText(record.value);
		const parentPrimitiveId = jsonText(record.parentId);
		if (jsonText(record.type).toUpperCase() !== 'ATTR'
			|| jsonText(record.key).toUpperCase() !== 'NET'
			|| !netNames.has(net)
			|| componentIds.has(parentPrimitiveId)
			|| record.valueVisible === false) {
			continue;
		}
		const x = numberOrNull(record.x);
		const y = numberOrNull(record.y);
		const explicitId = jsonText(record.id)
			|| jsonText(record.primitiveId)
			|| jsonText(record.gId)
			|| jsonText(record.ticket);
		const fallbackKey = `${parentPrimitiveId}\u0000${net}\u0000${x ?? ''}\u0000${y ?? ''}`;
		const duplicateIndex = fallbackKeys.get(fallbackKey) ?? 0;
		fallbackKeys.set(fallbackKey, duplicateIndex + 1);
		labels.push({
			primitiveId: explicitId || `source-label:${fallbackKey}:${duplicateIndex}`,
			parentPrimitiveId,
			key: 'net',
			value: net,
			x,
			y,
		});
	}
	return labels.sort((left, right) => `${left.value}\u0000${left.primitiveId}`.localeCompare(`${right.value}\u0000${right.primitiveId}`));
}

interface NetLabelSourceCollection {
	labels: Array<NetLabelSnapshot>;
	capture: NetLabelSourceCaptureSnapshot;
}

async function _collectNetLabelSource(
	components: Array<ISCH_PrimitiveComponent>,
	nets: Array<NetSnapshot>,
	markers: Array<NetMarkerSnapshot>,
): Promise<NetLabelSourceCollection> {
	try {
		const source = await rejectAfterTimeout(eda.sys_FileManager.getDocumentSource(), 8000, '文档源码读取');
		if (!source) {
			throw new Error('EDA 未返回当前文档源码');
		}
		let json = false;
		try {
			JSON.parse(source);
			json = true;
		}
		catch {
			// The source format is version-dependent and may not be JSON.
		}
		const markerNames = new Set(markers.map(marker => marker.net));
		const candidateNames = nets
			.map(net => net.name)
			.filter(name => !name.startsWith('$') && !markerNames.has(name));
		return {
			labels: parseNetLabelsFromDocumentSource(
				source,
				new Set(nets.map(net => net.name)),
				new Set(components.map(component => component.getState_PrimitiveId())),
			),
			capture: {
				status: 'ok',
				sourceLength: source.length,
				json,
				matches: sourceContexts(source, candidateNames).slice(0, 45),
			},
		};
	}
	catch (error) {
		return {
			labels: [],
			capture: {
				status: 'failed',
				sourceLength: 0,
				json: false,
				matches: [],
				detail: errorText(error),
			},
		};
	}
}

function collectNetMarkers(components: Array<ISCH_PrimitiveComponent>): Array<NetMarkerSnapshot> {
	const markerKind: Partial<Record<ESCH_PrimitiveComponentType, NetMarkerSnapshot['kind']>> = {
		[ESCH_PrimitiveComponentType.NET_FLAG]: 'net-flag',
		[ESCH_PrimitiveComponentType.NET_PORT]: 'net-port',
		[ESCH_PrimitiveComponentType.OFF_PAGE_CONNECTOR]: 'off-page-connector',
	};

	return components
		.map((component): NetMarkerSnapshot | undefined => {
			const kind = markerKind[component.getState_ComponentType()];
			const net = text(component.getState_Net());
			if (!kind || !net) {
				return undefined;
			}
			return {
				primitiveId: component.getState_PrimitiveId(),
				kind,
				net,
				x: component.getState_X(),
				y: component.getState_Y(),
			};
		})
		.filter((marker): marker is NetMarkerSnapshot => marker !== undefined)
		.sort((left, right) => `${left.kind}\u0000${left.net}\u0000${left.primitiveId}`.localeCompare(`${right.kind}\u0000${right.net}\u0000${right.primitiveId}`));
}

function unquote(value: string): string {
	return value.replace(/^\uFEFF/, '').trim().replace(/^["']|["']$/g, '').trim();
}

export function parseProtelNetlist(netlist: string): Array<PinNetSnapshot> {
	const pinNets = new Map<string, PinNetSnapshot>();
	for (const block of netlist.matchAll(/\(([\s\S]*?)\)/g)) {
		const lines = block[1]
			.split(/\r?\n/)
			.map(unquote)
			.filter(line => line.length > 0);
		if (lines.length < 2) {
			continue;
		}
		const net = lines[0];
		for (const line of lines.slice(1)) {
			const match = line.match(/^([A-Z]\w*)[-.:](\w+)$/i);
			if (!match) {
				continue;
			}
			const [, designator, pinNumber] = match;
			pinNets.set(`${designator}\u0000${pinNumber}`, { designator, pinNumber, net });
		}
	}
	return [...pinNets.values()].sort((left, right) => `${left.designator}\u0000${left.pinNumber}`.localeCompare(`${right.designator}\u0000${right.pinNumber}`));
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
	return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as JsonRecord : undefined;
}

function jsonText(value: unknown): string {
	return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

/** Parse the official EasyEDA Pro/JLCEDA .enet JSON format. */
export function parseJlcedaNetlist(netlist: string): Array<PinNetSnapshot> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(netlist.replace(/^\uFEFF/, ''));
	}
	catch (error) {
		throw new Error(`嘉立创网表不是有效 JSON：${error instanceof Error ? error.message : String(error)}`);
	}
	const components = asRecord(asRecord(parsed)?.components);
	if (!components) {
		throw new Error('嘉立创网表缺少 components 对象');
	}

	const pinNets = new Map<string, PinNetSnapshot>();
	for (const componentValue of Object.values(components)) {
		const component = asRecord(componentValue);
		const designator = jsonText(asRecord(component?.props)?.Designator);
		const pinInfoMap = asRecord(component?.pinInfoMap);
		if (!designator || !pinInfoMap) {
			continue;
		}
		for (const [pinKey, pinValue] of Object.entries(pinInfoMap)) {
			const pin = asRecord(pinValue);
			const pinNumber = jsonText(pin?.number) || jsonText(asRecord(pin?.props)?.['Pin Number']) || pinKey.trim();
			const net = jsonText(pin?.net);
			if (!pinNumber || !net) {
				continue;
			}
			pinNets.set(`${designator}\u0000${pinNumber}`, { designator, pinNumber, net });
		}
	}
	return [...pinNets.values()].sort((left, right) => `${left.designator}\u0000${left.pinNumber}`.localeCompare(`${right.designator}\u0000${right.pinNumber}`));
}

interface PinNetCollection {
	pinNets: Array<PinNetSnapshot>;
	capture: PinNetCaptureSnapshot;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function readNetlist(type: ESYS_NetlistType): Promise<string> {
	const file = await rejectAfterTimeout(
		eda.sch_ManufactureData.getNetlistFile('design-diff', type),
		20000,
		'网表导出',
	);
	if (!file) {
		throw new Error('EDA 未返回网表文件');
	}
	return rejectAfterTimeout(file.text(), 10000, '网表读取');
}

async function collectPinNets(): Promise<PinNetCollection> {
	const failures: Array<string> = [];
	try {
		const pinNets = parseJlcedaNetlist(await readNetlist(ESYS_NetlistType.JLCEDA_PRO));
		return {
			pinNets,
			capture: {
				source: 'JLCEDA',
				status: 'ok',
				detail: pinNets.length > 0 ? '已解析嘉立创 EDA 原生网表' : '网表解析成功，但没有已连接的器件引脚',
			},
		};
	}
	catch (error) {
		failures.push(`JLCEDA：${errorText(error)}`);
	}

	try {
		const pinNets = parseProtelNetlist(await readNetlist(ESYS_NetlistType.PROTEL2));
		if (pinNets.length === 0) {
			throw new Error('网表中未识别到“位号-引脚号”记录');
		}
		return {
			pinNets,
			capture: { source: 'Protel2', status: 'ok', detail: '嘉立创原生网表不可用，已使用 Protel2 网表回退' },
		};
	}
	catch (error) {
		failures.push(`Protel2：${errorText(error)}`);
	}

	return {
		pinNets: [],
		capture: { source: 'none', status: 'failed', detail: failures.join('；') },
	};
}

export async function collectBaseline(label: string): Promise<BaselineFile> {
	const allComponents = await eda.sch_PrimitiveComponent.getAll(undefined, true);
	const components: Array<ComponentSnapshot> = [];
	for (const component of allComponents) {
		const snapshot = await collectComponent(component);
		if (snapshot) {
			components.push(snapshot);
		}
	}
	components.sort((left, right) => left.designator.localeCompare(right.designator));
	const pinNetCollection = await collectPinNets();
	const nets = await collectNets();
	const netMarkers = collectNetMarkers(allComponents);

	return {
		format: BASELINE_FORMAT,
		formatVersion: BASELINE_FORMAT_VERSION,
		createdAt: new Date().toISOString(),
		label: label.trim() || '未命名基线',
		schematic: {
			components,
			nets,
			netMarkers,
			pinNets: pinNetCollection.pinNets,
			pinNetCapture: pinNetCollection.capture,
		},
	};
}

export function parseBaseline(json: string): BaselineFile {
	const candidate: unknown = JSON.parse(json);
	if (!isBaseline(candidate)) {
		throw new Error('文件不是 Design Diff 基线，或格式版本不受支持。');
	}
	return candidate;
}

function isBaseline(value: unknown): value is BaselineFile {
	if (typeof value !== 'object' || value === null) {
		return false;
	}
	const candidate = value as Partial<BaselineFile>;
	return candidate.format === BASELINE_FORMAT
		&& candidate.formatVersion === BASELINE_FORMAT_VERSION
		&& typeof candidate.label === 'string'
		&& typeof candidate.createdAt === 'string'
		&& Array.isArray(candidate.schematic?.components)
		&& Array.isArray(candidate.schematic?.nets);
}
