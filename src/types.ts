export const BASELINE_FORMAT = 'design-diff-baseline';
export const BASELINE_FORMAT_VERSION = 1;

export type RiskLevel = 'critical' | 'high' | 'medium' | 'low';

export interface PinSnapshot {
	number: string;
	name: string;
}

export interface ComponentSnapshot {
	primitiveId: string;
	designator: string;
	subPartName?: string;
	name: string;
	componentName: string;
	symbolName: string;
	footprintName: string;
	manufacturerId: string;
	supplierId: string;
	properties: Record<string, string>;
	pins: Array<PinSnapshot>;
}

export interface NetSnapshot {
	name: string;
	pages: Array<string>;
}

export interface NetLabelSnapshot {
	primitiveId: string;
	parentPrimitiveId: string;
	key: string;
	value: string;
	x: number | null;
	y: number | null;
}

export interface NetLabelCaptureSnapshot {
	source: 'attribute' | 'text' | 'wire' | 'document-source' | 'none';
	attributeCandidates: number;
	attributeMatches: number;
	textCandidates: number;
	textMatches: number;
	wireMatches: number;
}

export interface NetLabelSourceCaptureSnapshot {
	status: 'ok' | 'failed';
	sourceLength: number;
	json: boolean;
	matches: Array<{
		net: string;
		context: string;
	}>;
	detail?: string;
}

export interface NetMarkerSnapshot {
	primitiveId: string;
	kind: 'net-flag' | 'net-port' | 'off-page-connector';
	net: string;
	x: number;
	y: number;
}

export interface PinNetSnapshot {
	designator: string;
	pinNumber: string;
	net: string;
}

export interface PinNetCaptureSnapshot {
	source: 'JLCEDA' | 'Protel2' | 'none';
	status: 'ok' | 'failed';
	detail: string;
}

export interface SchematicSnapshot {
	components: Array<ComponentSnapshot>;
	nets: Array<NetSnapshot>;
	netLabels?: Array<NetLabelSnapshot>;
	netLabelCapture?: NetLabelCaptureSnapshot;
	netLabelSourceCapture?: NetLabelSourceCaptureSnapshot;
	netMarkers?: Array<NetMarkerSnapshot>;
	pinNets?: Array<PinNetSnapshot>;
	pinNetCapture?: PinNetCaptureSnapshot;
}

export interface BaselineFile {
	format: typeof BASELINE_FORMAT;
	formatVersion: typeof BASELINE_FORMAT_VERSION;
	createdAt: string;
	label: string;
	schematic: SchematicSnapshot;
}

export type ChangeKind = 'component-added' | 'component-deleted' | 'component-changed' | 'net-added' | 'net-deleted' | 'net-marker-added' | 'net-marker-deleted' | 'pin-net-changed';

export interface FieldChange {
	field: string;
	before: string;
	after: string;
}

export interface DiffChange {
	id: string;
	kind: ChangeKind;
	risk: RiskLevel;
	title: string;
	detail: string;
	designator?: string;
	primitiveId?: string;
	fields?: Array<FieldChange>;
}

export interface DiffResult {
	baselineLabel: string;
	baselineCreatedAt: string;
	comparedAt: string;
	changes: Array<DiffChange>;
	warnings: Array<string>;
}
