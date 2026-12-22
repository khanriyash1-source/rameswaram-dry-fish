export type UnknownRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function asNumber(value: unknown): number | undefined {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(numeric) ? numeric : undefined;
}

export function firestoreValueToJs(value: unknown): unknown {
  if (!isRecord(value)) return value;
  if (typeof value.stringValue === 'string') return value.stringValue;
  if (typeof value.integerValue === 'string' || typeof value.integerValue === 'number') return Number(value.integerValue);
  if (typeof value.doubleValue === 'string' || typeof value.doubleValue === 'number') return Number(value.doubleValue);
  if (typeof value.booleanValue === 'boolean') return value.booleanValue;
  if (isRecord(value.arrayValue)) {
    const values = value.arrayValue.values;
    return Array.isArray(values) ? values.map(firestoreValueToJs) : [];
  }
  if (isRecord(value.mapValue)) {
    const fields = isRecord(value.mapValue.fields) ? value.mapValue.fields : {};
    return Object.fromEntries(
      Object.entries(fields).map(([key, entry]) => [key, firestoreValueToJs(entry)])
    );
  }
  if ('nullValue' in value) return null;
  return value;
}

export async function fetchAdminProductDocuments(): Promise<UnknownRecord[]> {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!apiKey || !projectId) throw new Error('Missing Firebase environment configuration');
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/admin_products?pageSize=100&key=${apiKey}`;
  const response = await fetch(url, { next: { revalidate: 3600 } });
  if (!response.ok) throw new Error(`Firestore REST request failed: ${response.status}`);
  const json: unknown = await response.json();
  const documents = isRecord(json) && Array.isArray(json.documents) ? json.documents : [];
  return documents.filter(isRecord).map((document) => {
    const name = asString(document.name) ?? '';
    const id = name.split('/').pop() || name;
    const fields = isRecord(document.fields) ? document.fields : {};
    const plain: UnknownRecord = { id };
    for (const [key, value] of Object.entries(fields)) plain[key] = firestoreValueToJs(value);
    if (plain.id && plain.id !== id) plain.docId = plain.id;
    plain.id = id;
    return plain;
  });
}
